import { redirect } from "next/navigation"
import { createServerClient } from "@/lib/supabase/server"
import { getUserRoleAndProfile } from "@/lib/auth/role"
import { ScoreEntryList } from "@/components/teacher/ScoreEntryList"
import { resolveAssessmentWeights } from "@/lib/scoring/weighted"
import { getClassStudents } from "@/lib/students"

export default async function TeacherScoreEntryPage({
  params,
}: {
  params: { subjectId: string; classId: string }
}) {
  const supabase = createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) redirect("/login")

  const { staff, role } = await getUserRoleAndProfile(session.user.id, session.user.email)
  if (role !== "TEACHER" || !staff) redirect("/login?error=unauthorized")

  const { data: ctx } = await supabase
    .from("school_current_context")
    .select("academic_year_id, term_id, terms(id, term_number, academic_years(label))")
    .limit(1)
    .single()

  if (!ctx) {
    return (
      <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-800">
        School context not yet configured.
      </div>
    )
  }

  const { data: classRow } = await supabase
    .from("classes")
    .select("id, name, sort_order, class_teacher_id")
    .eq("id", params.classId)
    .maybeSingle()

  const { data: subjectRow } = await supabase
    .from("subjects")
    .select("id, name, code")
    .eq("id", params.subjectId)
    .maybeSingle()

  // 1. Check direct subject assignment
  const { data: assignment } = await supabase
    .from("subject_teacher_assignments")
    .select("id")
    .eq("teacher_id", staff.id)
    .eq("subject_id", params.subjectId)
    .maybeSingle()

  // 2. Check Class 3 and below Class Teacher permission rule
  const isClassTeacherLowerSchool = 
    Boolean(classRow && classRow.sort_order <= 7 && classRow.class_teacher_id === staff.id)

  const isAuthorized = Boolean(assignment || isClassTeacherLowerSchool || ['ADMIN','HEADMASTER','PROPRIETRESS'].includes(role.toUpperCase()))

  if (!isAuthorized) {
    return (
      <div className="max-w-3xl mx-auto py-12 text-center bg-white border border-border rounded-lg p-8">
        <h2 className="text-xl font-bold text-red-600 mb-2">Scoresheet Access Restricted</h2>
        <p className="text-sm text-text-muted">
          You are only assigned to access subjects you teach or classes you oversee.
        </p>
      </div>
    )
  }

  const { data: config } = await supabase
    .from("scoresheet_config")
    .select("columns, hw_weight, cw_weight, ct_weight, exam_weight")
    .eq("term_id", ctx.term_id)
    .is("class_id", null)
    .maybeSingle()

  const { data: classWeights, error: classWeightsError } = await supabase
    .from("scoresheet_class_weights")
    .select("hw_weight, cw_weight, ct_weight, exam_weight")
    .eq("class_id", params.classId)
    .eq("term_id", ctx.term_id)
    .maybeSingle()

  const weightConfigWarning = classWeightsError
    ? classWeightsError.code === "PGRST205" || classWeightsError.code === "42P01"
      ? "Class-specific weights are unavailable until migration 020 is applied. Existing weights and defaults are still in use."
      : "Class-specific weights could not be loaded. Existing weights and defaults are still in use."
    : undefined

  const weights = resolveAssessmentWeights(config, classWeights ? {
    hwWeight: Number(classWeights.hw_weight),
    cwWeight: Number(classWeights.cw_weight),
    ctWeight: Number(classWeights.ct_weight),
    examWeight: Number(classWeights.exam_weight),
  } : null)

  const students = await getClassStudents(supabase, params.classId)
  const studentIds = students.map((s) => s.id)

  const { data: scoreRows } = await supabase
    .from("scores")
    .select("student_id, class_score, exam_score, total_score, grade, position, subject_remark")
    .eq("subject_id", params.subjectId)
    .eq("term_id", ctx.term_id)
    .in("student_id", studentIds)

  const scoreByStudent = new Map<string, any>()
  for (const sc of scoreRows ?? []) {
    let cw: number | null = null
    let hw: number | null = null
    let ct: number | null = null
    let rawEx: number | null = sc.exam_score ?? null
    if (sc.subject_remark) {
      try {
        const meta = JSON.parse(sc.subject_remark)
        cw = meta.cw ?? null
        hw = meta.hw ?? null
        ct = meta.ct ?? null
        if (meta.rawExam !== undefined && meta.rawExam !== null) {
          rawEx = meta.rawExam
        }
      } catch (e) {
        // legacy format fallback
      }
    }
    scoreByStudent.set((sc as any).student_id, {
      ...sc,
      classwork_score: cw,
      homework_score: hw,
      classtest_score: ct,
      raw_exam_score: rawEx,
    })
  }

  const { data: submission } = await supabase
    .from("scoresheet_submissions")
    .select("status")
    .eq("subject_id", params.subjectId)
    .eq("class_id", params.classId)
    .eq("term_id", ctx.term_id)
    .maybeSingle()

  const termLabel =
    (ctx as any).terms?.academic_years?.label || "Current Year" +
      " · Term " +
      ((ctx as any).terms?.term_number ?? "?")

  const studentsWithScores = students.map((s) => {
    const sc = scoreByStudent.get(s.id)
    return {
      ...s,
      scores: sc
        ? {
            classwork_score: sc.classwork_score,
            homework_score: sc.homework_score,
            classtest_score: sc.classtest_score,
            exam_score: sc.raw_exam_score ?? sc.exam_score,
            total_score: sc.total_score,
            grade: sc.grade,
            position: sc.position,
          }
        : undefined,
    }
  })

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <header>
        <h1 className="text-2xl font-bold">Enter Scores</h1>
        <p className="text-sm text-text-muted mt-1">
          Raw scores are normalized and weighted automatically. Edits are saved on blur.
        </p>
      </header>

      <ScoreEntryList
        students={studentsWithScores}
        subjectId={params.subjectId}
        classId={params.classId}
        termId={ctx.term_id}
        hwWeight={weights.hwWeight}
        cwWeight={weights.cwWeight}
        ctWeight={weights.ctWeight}
        examWeight={weights.examWeight}
        weightConfigWarning={weightConfigWarning}
        submissionStatus={submission?.status ?? "DRAFT"}
        subjectName={subjectRow?.name ?? "—"}
        className={classRow?.name ?? "—"}
        termName={termLabel}
      />
    </div>
  )
}
