import { createServerClient } from "@/lib/supabase/server"
import {
  chooseRemarkTemplate,
  classNameToLevel,
  selectRemarkPatterns,
  type AttendancePatternRule,
  type ScorePatternRule,
} from "./selection"
import type { RemarkTemplateRecord } from "./types"

export { classNameToLevel } from "./selection"

export interface SubjectScoreForRemark {
  subject_name: string
  total_score: number | null
  grade?: string | null
}

export interface RemarkContext {
  scoreRules: ScorePatternRule[]
  attendanceRules: AttendancePatternRule[]
  templates: RemarkTemplateRecord[]
  error: string | null
}

export interface GeneratedRemarks {
  teacherRemark: string | null
  headmasterRemark: string | null
  topScoringSubject: string | null
  conduct: null
  status: "READY" | "PENDING_REVIEW"
  reason: string | null
}

export async function loadRemarkContext(className: string): Promise<RemarkContext> {
  const supabase = createServerClient()
  const level = classNameToLevel(className)
  if (!level) {
    return {
      scoreRules: [],
      attendanceRules: [],
      templates: [],
      error: `No remark-rule level is configured for class "${className}".`,
    }
  }

  const [scores, attendance, templates] = await Promise.all([
    supabase
      .from("remark_score_rules")
      .select("subject, pattern_key, priority, min_score, max_score")
      .eq("level", level)
      .eq("is_active", true),
    supabase
      .from("remark_attendance_rules")
      .select("pattern_key, priority, min_attendance_pct, max_attendance_pct")
      .eq("is_active", true),
    supabase
      .from("remark_templates")
      .select("id, pattern_key, clause_slot, remark_type, gender, tone, division, is_active, variant_index, variant_text, template_version, max_chars")
      .eq("is_active", true),
  ])

  const queryError = scores.error ?? attendance.error ?? templates.error
  if (queryError) {
    console.error("Could not load student remark data from Supabase:", queryError.message)
    return {
      scoreRules: [],
      attendanceRules: [],
      templates: [],
      error: "Remark rules or templates could not be loaded. Manual review is required.",
    }
  }

  return {
    scoreRules: (scores.data ?? []) as ScorePatternRule[],
    attendanceRules: (attendance.data ?? []) as AttendancePatternRule[],
    templates: (templates.data ?? []) as RemarkTemplateRecord[],
    error: null,
  }
}

function renderTemplate(template: RemarkTemplateRecord, studentName: string, gender: string): string {
  const normalizedGender = gender.trim().toLowerCase()
  const pronouns = normalizedGender === "female" || normalizedGender === "f"
    ? { they: "she", them: "her", their: "her" }
    : normalizedGender === "male" || normalizedGender === "m"
      ? { they: "he", them: "him", their: "his" }
      : { they: "they", them: "them", their: "their" }

  return template.variant_text
    .replace(/{{\s*name\s*}}/gi, studentName.trim() || "The student")
    .replace(/{{\s*they\s*}}/gi, pronouns.they)
    .replace(/{{\s*them\s*}}/gi, pronouns.them)
    .replace(/{{\s*their\s*}}/gi, pronouns.their)
    .replace(/{{[^}]+}}/g, "")
    .replace(/\s+/g, " ")
    .trim()
}

export function generateScoreBasedRemarks(
  context: RemarkContext,
  studentId: string,
  studentName: string,
  gender: string,
  subjects: SubjectScoreForRemark[],
  attendancePct: number | null,
  division: string | null = null
): GeneratedRemarks {
  const scoredSubjects = subjects.filter(
    subject => subject.total_score !== null && Number.isFinite(Number(subject.total_score))
  )
  const topScoringSubject = [...scoredSubjects]
    .sort((a, b) => Number(b.total_score) - Number(a.total_score))[0]?.subject_name ?? null
  const patterns = selectRemarkPatterns(
    subjects,
    context.scoreRules,
    attendancePct,
    context.attendanceRules
  )

  if (context.error || !patterns.primaryKey) {
    return {
      teacherRemark: null,
      headmasterRemark: null,
      topScoringSubject,
      conduct: null,
      status: "PENDING_REVIEW",
      reason: context.error ?? "No score or attendance evidence is available to select a remark.",
    }
  }

  const selectText = (remarkType: "class_teacher" | "headteacher") => {
    const primary = chooseRemarkTemplate(context.templates, {
      patternKey: patterns.primaryKey!,
      clauseSlot: "primary",
      remarkType,
      gender,
      division,
      tone: "professional_warm",
      studentId,
    })
    if (!primary) return null

    const secondary = patterns.secondaryKey
      ? chooseRemarkTemplate(context.templates, {
          patternKey: patterns.secondaryKey,
          clauseSlot: "secondary",
          remarkType,
          gender,
          division,
          tone: "professional_warm",
          studentId,
        })
      : null
    const clauses = [primary, secondary].filter((template): template is RemarkTemplateRecord => template !== null)
    return clauses.map(template => renderTemplate(template, studentName, gender)).filter(Boolean).join(" ")
  }

  const teacherRemark = selectText("class_teacher")
  const headmasterRemark = selectText("headteacher")
  const status = teacherRemark && headmasterRemark ? "READY" : "PENDING_REVIEW"

  return {
    teacherRemark,
    headmasterRemark,
    topScoringSubject,
    conduct: null,
    status,
    reason: status === "READY" ? null : "A matching active remark template is unavailable. Manual review is required.",
  }
}
