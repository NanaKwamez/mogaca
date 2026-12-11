"use server"

import { createServerClient } from "@/lib/supabase/server"
import { computeGrade, GES_STANDARD_BANDS } from "@/lib/scoring/grades"
import { recomputeSubjectPositions } from "@/lib/scoring/positions"
import { calculateFinalGrade, getClassAssessmentWeights, RAW_MAX_SCORES, resolveAssessmentWeights, validateWeights, AssessmentWeights, DEFAULT_WEIGHTS } from "@/lib/scoring/weighted"
import { getUserRoleAndProfile } from "@/lib/auth/role"
import { roundScore } from "@/lib/scoring/format"
import { generateRemarksForClassTerm } from "@/lib/remarks/batch"
import { getPendingSubjectSubmissions } from "@/lib/scoring/scoresheet-completion"
import { z } from "zod"

// Score save schema — raw scores entered by teachers
const scoreSaveSchema = z.object({
  student_id: z.string().uuid(),
  subject_id: z.string().uuid(),
  term_id: z.string().uuid(),
  class_id: z.string().uuid(),
  classwork_score: z.number().min(0).max(RAW_MAX_SCORES.classwork).transform(roundScore).nullable().optional(),
  homework_score: z.number().min(0).max(RAW_MAX_SCORES.homework).transform(roundScore).nullable().optional(),
  classtest_score: z.number().min(0).max(RAW_MAX_SCORES.classtest).transform(roundScore).nullable().optional(),
  exam_score: z.number().min(0).max(RAW_MAX_SCORES.exam).transform(roundScore).nullable().optional(),
  class_score: z.number().min(0).transform(roundScore).nullable().optional(),
})

const scoresheetWeightSchema = z.object({
  termId: z.string().uuid(),
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  hwWeight: z.number(),
  cwWeight: z.number(),
  ctWeight: z.number(),
  examWeight: z.number(),
})

export type ScoreSaveResult =
  | { success: true; total_score: number | null; grade: string | null; class_score: number | null; exam_score: number | null }
  | { success: false; error: string }

export async function saveScore(formData: unknown): Promise<ScoreSaveResult> {
  const parsed = scoreSaveSchema.safeParse(formData)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }
  const { student_id, subject_id, term_id, class_id, classwork_score, homework_score, classtest_score, exam_score } = parsed.data

  const supabase = createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { success: false, error: "Unauthenticated" }

  // Verify submission is not locked
  const { data: submission } = await supabase
    .from("scoresheet_submissions")
    .select("status")
    .eq("subject_id", subject_id)
    .eq("class_id", class_id)
    .eq("term_id", term_id)
    .maybeSingle()

  if (submission?.status === "LOCKED") {
    return { success: false, error: "Scoresheet is locked by administration and cannot be edited." }
  }

  // Fetch weights configuration from scoresheet_config (or default)
  const { data: config } = await supabase
    .from("scoresheet_config")
    .select("columns, hw_weight, cw_weight, ct_weight, exam_weight")
    .eq("term_id", term_id)
    .is("class_id", null)
    .maybeSingle()

  const weights: AssessmentWeights = resolveAssessmentWeights(
    config,
    getClassAssessmentWeights(config, class_id)
  )

  // Calculate normalized weighted scores
  const calc = calculateFinalGrade(
    {
      homework_score: homework_score ?? null,
      classwork_score: classwork_score ?? null,
      classtest_score: classtest_score ?? null,
      exam_score: exam_score ?? null,
    },
    weights
  )

  let grade: string | null = null

  if (calc.totalScore !== null) {
    // Fetch active grading schema or fall back to standard GES
    const { data: ctx } = await supabase.from("school_current_context").select("school_id").limit(1).single()
    const schoolId = ctx?.school_id ?? "6caa6780-29ba-4e94-93b4-5a450fc7ccbc"
    
    const { data: schema } = await supabase
      .from("grading_schemas")
      .select("bands")
      .eq("school_id", schoolId)
      .eq("is_active", true)
      .maybeSingle()

    const bands = schema?.bands || GES_STANDARD_BANDS
    const result = computeGrade(calc.totalScore, bands)
    if (result.success) {
      grade = result.grade
    }
  }

  // Encode component raw & weighted breakdown in subject_remark JSON
  const scoreMetaData = JSON.stringify({
    cw: calc.raw.classwork,
    hw: calc.raw.homework,
    ct: calc.raw.classtest,
    rawExam: calc.raw.exam,
    cw_w: calc.weighted.classwork,
    hw_w: calc.weighted.homework,
    ct_w: calc.weighted.classtest,
    exam_w: calc.weighted.exam,
    weights,
  })

  // Upsert score row
  const { error: upsertErr } = await supabase
    .from("scores")
    .upsert({
      student_id,
      subject_id,
      term_id,
      class_score: calc.classScore,
      exam_score: calc.examScore,
      total_score: calc.totalScore,
      grade,
      subject_remark: scoreMetaData,
      entered_by: session.user.id,
      updated_by: session.user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "student_id,subject_id,term_id" })

  if (upsertErr) return { success: false, error: "Failed to save score: " + upsertErr.message }

  return {
    success: true,
    total_score: calc.totalScore,
    grade,
    class_score: calc.classScore,
    exam_score: calc.examScore,
  }
}

// Submit scoresheet → transition status and recompute positions transactionally
export type SubmitSheetResult =
  | {
      success: true
      positions_updated: number
      remarkAutomation: {
        status: "WAITING" | "COMPLETED" | "COMPLETED_WITH_ISSUES" | "FAILED"
        message: string
      }
    }
  | { success: false; error: string }

export async function submitScoresheet(
  subjectId: string,
  classId: string,
  termId: string
): Promise<SubmitSheetResult> {
  const supabase = createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { success: false, error: "Unauthenticated" }

  // Resolve staff ID for teacher_id foreign key
  let staffId: string | null = null
  const { data: staffRow } = await supabase
    .from("staff")
    .select("id")
    .or(`user_id.eq.${session.user.id},email.ilike.${session.user.email ?? ""}`)
    .maybeSingle()

  if (staffRow) {
    staffId = staffRow.id
  }

  // Upsert submission record to SUBMITTED
  const { error: statusErr } = await supabase
    .from("scoresheet_submissions")
    .upsert({
      subject_id: subjectId,
      class_id: classId,
      term_id: termId,
      teacher_id: staffId,
      status: "SUBMITTED",
      submitted_at: new Date().toISOString(),
    }, { onConflict: "subject_id,class_id,term_id" })

  if (statusErr) return { success: false, error: "Status update failed: " + statusErr.message }

  // Recompute positions at submission boundary
  const posResult = await recomputeSubjectPositions(subjectId, classId, termId)
  if (!posResult.success) return { success: false, error: posResult.error }

  // Audit
  const { data: ctx } = await supabase.from("school_current_context").select("school_id").limit(1).single()
  if (ctx) {
    await supabase.from("audit_log").insert({
      school_id: ctx.school_id,
      user_id: session.user.id,
      action: "SCORESHEET_SUBMITTED",
      table_name: "scoresheet_submissions",
      new_values: { subject_id: subjectId, class_id: classId, term_id: termId },
    })
  }

  let remarkAutomation: Extract<SubmitSheetResult, { success: true }>["remarkAutomation"]
  try {
    const { data: subjects, error: subjectsError } = await supabase
      .from("subjects")
      .select("id")
      .eq("class_id", classId)
    if (subjectsError) throw new Error(`Could not check class subject submissions: ${subjectsError.message}`)

    const subjectIds = (subjects ?? []).map((subject: { id: string }) => subject.id)
    if (subjectIds.length === 0) {
      remarkAutomation = {
        status: "FAILED",
        message: "No subjects are configured for this class, so remarks could not be generated.",
      }
    } else {
      const { data: submissions, error: submissionsError } = await supabase
        .from("scoresheet_submissions")
        .select("subject_id, status")
        .eq("class_id", classId)
        .eq("term_id", termId)
        .in("subject_id", subjectIds)
      if (submissionsError) throw new Error(`Could not check scoresheet submission status: ${submissionsError.message}`)

      const pendingCount = getPendingSubjectSubmissions(subjectIds, submissions ?? []).length

      if (pendingCount > 0) {
        remarkAutomation = {
          status: "WAITING",
          message: `Remarks will generate automatically after the remaining ${pendingCount} class subject score sheet(s) are submitted.`,
        }
      } else {
        const summary = await generateRemarksForClassTerm(classId, termId, session.user.id)
        const issueCount = summary.errors.length
        remarkAutomation = {
          status: issueCount > 0 || summary.manual_review_required > 0 ? "COMPLETED_WITH_ISSUES" : "COMPLETED",
          message: `Automatic remark generation processed ${summary.total} students and saved ${summary.generated} remarks.${summary.manual_review_required > 0 ? ` ${summary.manual_review_required} require manual review.` : ""}${issueCount > 0 ? ` ${issueCount} item(s) need attention in the admin remark report.` : ""}`,
        }
      }
    }
  } catch (error) {
    remarkAutomation = {
      status: "FAILED",
      message: `Scoresheet submitted, but automatic remark generation could not complete: ${error instanceof Error ? error.message : String(error)}`,
    }
  }

  return { success: true, positions_updated: posResult.updated, remarkAutomation }
}

export async function updateScoresheetConfigWeights(params: {
  termId: string
  classId: string
  subjectId: string
  hwWeight: number
  cwWeight: number
  ctWeight: number
  examWeight: number
}) {
  const supabase = createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) return { success: false, error: "Unauthenticated" }

  const parsed = scoresheetWeightSchema.safeParse(params)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0].message }
  const { termId, classId, subjectId, hwWeight, cwWeight, ctWeight, examWeight } = parsed.data

  const validation = validateWeights({ hwWeight, cwWeight, ctWeight, examWeight })
  if (!validation.valid) {
    return { success: false, error: validation.error }
  }

  const { staff, role } = await getUserRoleAndProfile(session.user.id, session.user.email)
  const { data: classRow, error: classError } = await supabase
    .from("classes")
    .select("id, sort_order, class_teacher_id")
    .eq("id", classId)
    .maybeSingle()

  if (classError || !classRow) return { success: false, error: "Class not found" }

  let authorized = role === "ADMIN"
  if (!authorized && role === "TEACHER" && staff) {
    const { data: assignment } = await supabase
      .from("subject_teacher_assignments")
      .select("id")
      .eq("teacher_id", staff.id)
      .eq("subject_id", subjectId)
      .eq("class_id", classId)
      .maybeSingle()
    authorized = Boolean(assignment || (
      classRow.sort_order <= 7 && classRow.class_teacher_id === staff.id
    ))
  }

  if (!authorized) return { success: false, error: "You are not authorized to adjust weights for this class." }

  const { data: submission } = await supabase
    .from("scoresheet_submissions")
    .select("status")
    .eq("subject_id", subjectId)
    .eq("class_id", classId)
    .eq("term_id", termId)
    .maybeSingle()

  if (submission?.status === "LOCKED") {
    return { success: false, error: "Scoresheet is locked by administration and its weights cannot be changed." }
  }

  const { data: ctx, error: contextError } = await supabase
    .from("school_current_context")
    .select("school_id, term_id")
    .limit(1)
    .single()

  if (contextError || !ctx) return { success: false, error: "School context not found" }
  if (ctx.term_id !== termId) return { success: false, error: "Weights can only be adjusted for the current term." }

  const { data: config, error: configError } = await supabase
    .from("scoresheet_config")
    .select("id, columns, hw_weight, cw_weight, ct_weight, exam_weight")
    .eq("term_id", termId)
    .is("class_id", null)
    .maybeSingle()

  if (configError) return { success: false, error: "Failed to load score configuration: " + configError.message }

  const columns = config?.columns && typeof config.columns === "object" && !Array.isArray(config.columns)
    ? config.columns as Record<string, unknown>
    : {}
  const existingClassWeights = columns.class_weights &&
    typeof columns.class_weights === "object" &&
    !Array.isArray(columns.class_weights)
    ? columns.class_weights as Record<string, unknown>
    : {}
  const nextColumns = {
    ...columns,
    class_weights: {
      ...existingClassWeights,
      [classId]: {
        hw_weight: hwWeight,
        cw_weight: cwWeight,
        ct_weight: ctWeight,
        exam_weight: examWeight,
      },
    },
  }

  const { error } = config
    ? await supabase
        .from("scoresheet_config")
        .update({ columns: nextColumns, updated_at: new Date().toISOString() })
        .eq("id", config.id)
    : await supabase
        .from("scoresheet_config")
        .upsert({
          school_id: ctx.school_id,
          term_id: termId,
          column_count: 4,
          columns: {
            hw_weight: DEFAULT_WEIGHTS.hwWeight,
            cw_weight: DEFAULT_WEIGHTS.cwWeight,
            ct_weight: DEFAULT_WEIGHTS.ctWeight,
            exam_weight: DEFAULT_WEIGHTS.examWeight,
            homework_max: RAW_MAX_SCORES.homework,
            classwork_max: RAW_MAX_SCORES.classwork,
            classtest_max: RAW_MAX_SCORES.classtest,
            exam_max: RAW_MAX_SCORES.exam,
            ...nextColumns,
          },
          class_score_max: DEFAULT_WEIGHTS.hwWeight + DEFAULT_WEIGHTS.cwWeight + DEFAULT_WEIGHTS.ctWeight,
          exam_score_max: DEFAULT_WEIGHTS.examWeight,
          hw_weight: DEFAULT_WEIGHTS.hwWeight,
          cw_weight: DEFAULT_WEIGHTS.cwWeight,
          ct_weight: DEFAULT_WEIGHTS.ctWeight,
          exam_weight: DEFAULT_WEIGHTS.examWeight,
          updated_at: new Date().toISOString(),
        }, { onConflict: "term_id" })

  if (error) return { success: false, error: error.message }

  return { success: true }
}
