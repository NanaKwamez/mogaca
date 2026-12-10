// lib/remarks/batch.ts
// Batch generation runner for deterministic remarks

import { createServerClient } from '@/lib/supabase/server'
import { generateRemark } from './generate'
import { buildMissingStudentReportSeeds } from './reportSeeds'

export interface BatchSummary {
  total: number
  generated: number
  skipped_already_generated_or_approved: number
  manual_review_required: number
  message?: string
  errors: { student_report_id: string; error: string }[]
}

export async function generateRemarksForClassTerm(classId: string, termId: string, generatedBy?: string): Promise<BatchSummary> {
  const supabase = createServerClient()
  const summary: BatchSummary = { total: 0, generated: 0, skipped_already_generated_or_approved: 0, manual_review_required: 0, errors: [] }

  const { data: students, error: studentsError } = await supabase
    .from('students')
    .select('id')
    .eq('class_id', classId)
    .eq('is_active', true)
  if (studentsError) throw new Error(`Could not load active students for this class: ${studentsError.message}`)

  const studentIds = (students ?? []).map(student => student.id)
  summary.total = studentIds.length
  if (studentIds.length === 0) {
    summary.message = "No active students are enrolled in this class."
    return summary
  }

  // Create only missing draft report anchors; never overwrite existing reports.
  const { data: existingReports, error: fetchErr } = await supabase
    .from('student_reports')
    .select('id, student_id, term_id, class_id, status')
    .eq('term_id', termId)
    .in('student_id', studentIds)

  if (fetchErr) throw new Error(`Could not load existing student report records: ${fetchErr.message}`)
  const missingReports = buildMissingStudentReportSeeds(
    studentIds,
    existingReports ?? [],
    classId,
    termId
  )

  if (missingReports.length > 0) {
    const { error: seedError } = await supabase
      .from('student_reports')
      .upsert(missingReports, {
        onConflict: 'student_id,term_id',
        ignoreDuplicates: true,
      })
    if (seedError) throw new Error(`Could not create draft report records: ${seedError.message}`)
    summary.message = `Created ${missingReports.length} missing draft report record(s). Existing report records were left unchanged.`
  }

  const { data: reports, error: reportsError } = await supabase
    .from('student_reports')
    .select('id, student_id, term_id, class_id, status, overall_position, out_of, attendance_days_present, total_school_days')
    .eq('term_id', termId)
    .in('student_id', studentIds)
  if (reportsError) throw new Error(`Could not load report records for remark generation: ${reportsError.message}`)

  const reportByStudent = new Map((reports ?? []).map(report => [report.student_id, report]))
  const reportsToProcess = []
  for (const studentId of studentIds) {
    const report = reportByStudent.get(studentId)
    if (!report) {
      summary.errors.push({
        student_report_id: studentId,
        error: "No report record is visible for this student and term. Check student_reports permissions.",
      })
    } else if (report.class_id !== classId) {
      summary.errors.push({
        student_report_id: report.id,
        error: "An existing report for this student and term belongs to another class; it was not changed.",
      })
    } else if (report.status === 'PUBLISHED' || report.status === 'SUPERSEDED') {
      summary.skipped_already_generated_or_approved += 1
    } else {
      reportsToProcess.push(report)
    }
  }

  for (const r of reportsToProcess) {
    try {
      // For idempotency: check existing generation log for this report and remark types
      const { data: existingLogs, error: logsErr } = await supabase
        .from('remark_generation_log')
        .select('*')
        .eq('student_report_id', r.id)
      if (logsErr) throw new Error(`Could not load existing remarks: ${logsErr.message}`)

      // If there is any APPROVED remark for either type, skip generation for that type
      const hasApproved = existingLogs && existingLogs.some((l: any) => l.status === 'APPROVED')
      if (hasApproved) {
        summary.skipped_already_generated_or_approved += 1
        continue
      }

      // Load student record to build a richer profile for rendering
      const { data: student, error: studentErr } = await supabase
        .from('students')
        .select('first_name, gender')
        .eq('id', r.student_id)
        .single()
      if (studentErr || !student) throw new Error(`Could not load student profile${studentErr ? `: ${studentErr.message}` : "."}`)

      // Build a minimal profile expected by generateRemark
      const profile = {
        id: r.student_id,
        first_name: student?.first_name ?? '',
        gender: (student?.gender as any) ?? 'Other',
        division: null,
        prev_pos: null,
        cur_pos: r.overall_position ?? null,
        total_students: r.out_of ?? null,
        attendance_pct: r.total_school_days ? ((r.attendance_days_present || 0) / r.total_school_days) * 100 : null,
      }

      // Attempt generation for headteacher and class_teacher depending on settings; default both
      const types: ('headteacher' | 'class_teacher')[] = ['headteacher', 'class_teacher']

      for (const t of types) {
        // Skip if an APPROVED entry exists for this report+type
        const hasApprovedForType = existingLogs && existingLogs.some((l: any) => l.remark_type === t && l.status === 'APPROVED')
        if (hasApprovedForType) continue

        // Skip if a GENERATED SYSTEM_GENERATED entry already exists (idempotent)
        const hasGeneratedForType = existingLogs && existingLogs.some((l: any) => l.remark_type === t && l.status === 'GENERATED' && l.source === 'SYSTEM_GENERATED')
        if (hasGeneratedForType) {
          summary.skipped_already_generated_or_approved += 1
          continue
        }

        const result = await generateRemark(profile as any, t, termId)
        if (result.status === 'GENERATED') {
          if (!result.primaryKey || !result.remark) {
            summary.manual_review_required += 1
            summary.errors.push({
              student_report_id: r.id,
              error: "No supported pattern and rendered remark were produced; nothing was saved.",
            })
            continue
          }
          // Insert into remark_generation_log
          const { error: insErr } = await supabase.from('remark_generation_log').insert([
            {
              student_report_id: r.id,
              remark_type: t,
              primary_pattern_key: result.primaryKey,
              secondary_pattern_key: result.secondaryKey,
              primary_template_id: result.primaryTemplateId,
              secondary_template_id: result.secondaryTemplateId,
              primary_variant_index: null,
              secondary_variant_index: null,
              template_version_snapshot: null,
              generated_text: result.remark,
              final_text: null,
              status: 'GENERATED',
              source: 'SYSTEM_GENERATED',
              was_edited: false,
              generated_by: generatedBy,
            },
          ])

          if (insErr) {
            summary.errors.push({ student_report_id: r.id, error: insErr.message })
          } else {
            summary.generated += 1
          }
        } else if (result.status === 'MANUAL_REVIEW_REQUIRED') {
          summary.manual_review_required += 1
          summary.errors.push({
            student_report_id: r.id,
            error: `${result.reason ?? "Manual review required"} No generated text was saved.`,
          })
        }
      }
    } catch (err: any) {
      summary.errors.push({ student_report_id: r.id, error: err.message ?? String(err) })
    }
  }

  return summary
}
