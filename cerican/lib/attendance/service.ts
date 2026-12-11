import { createServerClient } from '@/lib/supabase/server'
import { applyReportAttendanceOverride, type ReportAttendanceOverride } from './reportOverrides'

export interface AttendanceSummary {
  days_present: number
  total_days: number
  pct: number | null
  recorded_days_present?: number
  is_report_override?: boolean
  error?: string
}

export function getSectionFromClass(className?: string | null, sortOrder?: number | null): 'preschool' | 'primary' | 'jhs' {
  if (sortOrder != null) {
    if (sortOrder <= 4) return 'preschool'
    if (sortOrder <= 10) return 'primary'
    return 'jhs'
  }
  const c = (className || '').toUpperCase()
  if (c.includes('NURSERY') || c.includes('KG') || c.includes('KINDERGARTEN')) return 'preschool'
  if (c.includes('JHS') || c.includes('BASIC 7') || c.includes('BASIC 8') || c.includes('BASIC 9') || c.includes('FORM')) return 'jhs'
  return 'primary'
}

export async function getAttendanceSummary(
  studentId: string,
  termId: string,
  classId?: string | null
): Promise<AttendanceSummary> {
  const supabase = createServerClient()

  // 1. Fetch present days count from attendance table for this term
  let attQuery = supabase
    .from('attendance')
    .select('status')
    .eq('student_id', studentId)
    .ilike('status', 'present')

  if (termId) {
    attQuery = attQuery.eq('term_id', termId)
  }

  const { data: presentRows } = await attQuery

  // 2. Fetch from feeding_daily_log as fallback
  const { data: feedingLogRows } = await supabase
    .from('feeding_daily_log')
    .select('status')
    .eq('student_id', studentId)
    .neq('status', 'absent')

  const manualCount = presentRows?.length ?? 0
  const feedingCount = feedingLogRows?.length ?? 0
  const days_present = Math.max(manualCount, feedingCount)

  // 3. Dynamically fetch total school days set by admin for this section/term
  let total_days = 0

  // Check section from class if provided
  let section: 'preschool' | 'primary' | 'jhs' = 'primary'
  if (classId) {
    const { data: cRow } = await supabase
      .from('classes')
      .select('name, sort_order')
      .eq('id', classId)
      .maybeSingle()
    if (cRow) {
      section = getSectionFromClass(cRow.name, cRow.sort_order)
    }
  }

  // Check school_calendar for section
  const { data: calData } = await supabase
    .from('school_calendar')
    .select('total_school_days')
    .eq('term_id', termId)
    .eq('section', section)
    .maybeSingle()

  if (calData?.total_school_days && calData.total_school_days > 0) {
    total_days = calData.total_school_days
  } else {
    // Check terms table
    const { data: termData } = await supabase
      .from('terms')
      .select('total_school_days')
      .eq('id', termId)
      .maybeSingle()

    if (termData?.total_school_days && termData.total_school_days > 0) {
      total_days = termData.total_school_days
    } else {
      // Dynamic fallback: count distinct days recorded in attendance
      const { data: recordedDays } = await supabase
        .from('attendance')
        .select('date')
        .eq('term_id', termId)

      const uniqueDates = new Set((recordedDays ?? []).map(r => r.date)).size
      total_days = uniqueDates > 0 ? uniqueDates : 0
    }
  }

  // If student was present more days than total_days, adjust total_days dynamically
  if (days_present > total_days) {
    total_days = days_present
  }

  const pct = total_days > 0 ? Math.round((days_present / total_days) * 1000) / 10 : 0

  return { days_present, total_days, pct }
}

export async function getBulkAttendanceSummaries(
  studentIds: string[],
  termId: string,
  classId?: string | null,
  className?: string | null
): Promise<Map<string, AttendanceSummary>> {
  const supabase = createServerClient()
  const result = new Map<string, AttendanceSummary>()

  if (studentIds.length === 0) {
    return result
  }

  // 1. Determine Section
  let section: 'preschool' | 'primary' | 'jhs' = getSectionFromClass(className)
  if (classId && !className) {
    const { data: cRow, error } = await supabase
      .from('classes')
      .select('name, sort_order')
      .eq('id', classId)
      .maybeSingle()
    if (error) throw new Error(`Could not load class for attendance summary: ${error.message}`)
    if (cRow) {
      section = getSectionFromClass(cRow.name, cRow.sort_order)
    }
  }

  // 2. Dynamically fetch total_school_days configured by admin for this section & term
  let total_days = 0
  let attendanceDataError: string | undefined

  const { data: calData, error: calendarError } = await supabase
    .from('school_calendar')
    .select('total_school_days')
    .eq('term_id', termId)
    .eq('section', section)
    .maybeSingle()
  if (calendarError) {
    console.error('Could not load attendance calendar:', calendarError.message)
    attendanceDataError = 'Attendance calendar could not be loaded.'
  }

  if (!calendarError && calData?.total_school_days && calData.total_school_days > 0) {
    total_days = calData.total_school_days
  } else {
    // Check terms table
    const { data: termData, error: termError } = await supabase
      .from('terms')
      .select('total_school_days')
      .eq('id', termId)
      .maybeSingle()
    if (termError) {
      console.error('Could not load term attendance days:', termError.message)
      attendanceDataError = 'Attendance day totals could not be loaded.'
    }

    if (!termError && termData?.total_school_days && termData.total_school_days > 0) {
      total_days = termData.total_school_days
      attendanceDataError = undefined
    }
  }

  // 3. Query report-only adjustments separately; the shared attendance sources remain read-only.
  const { data: overrideRows, error: overridesError } = await supabase
    .from('report_attendance_overrides')
    .select('student_id, days_present')
    .in('student_id', studentIds)
    .eq('term_id', termId)

  const overridesByStudent = new Map<string, ReportAttendanceOverride>()
  if (overridesError) {
    console.error('Could not load report attendance overrides:', overridesError.message)
  } else {
    for (const row of overrideRows ?? []) {
      overridesByStudent.set(row.student_id, row)
    }
  }

  // 4. Query attendance records for this term. Feeding records and fees are not attendance evidence.
  const { data: attendanceRows, error: attendanceError } = await supabase
    .from('attendance')
    .select('student_id, status, date')
    .in('student_id', studentIds)
    .eq('term_id', termId)
  const sourceSummaries = new Map<string, AttendanceSummary>()
  if (attendanceError) {
    console.error('Could not load student attendance:', attendanceError.message)
    for (const sid of studentIds) {
      sourceSummaries.set(sid, {
        days_present: 0,
        total_days: 0,
        pct: null,
        error: 'Attendance records could not be loaded.',
      })
    }
  } else {
    const presentDates = new Map<string, Set<string>>()
    const recordedDates = new Map<string, Set<string>>()
    for (const row of attendanceRows ?? []) {
      const sid = row.student_id
      const date = row.date
      if (!recordedDates.has(sid)) recordedDates.set(sid, new Set())
      recordedDates.get(sid)!.add(date)
      if (row.status?.toLowerCase() === 'present') {
        if (!presentDates.has(sid)) presentDates.set(sid, new Set())
        presentDates.get(sid)!.add(date)
      }
    }

    // 5. Assemble source attendance; recorded dates alone cannot establish the denominator.
    for (const sid of studentIds) {
      const days_present = presentDates.get(sid)?.size ?? 0
      const hasRecords = (recordedDates.get(sid)?.size ?? 0) > 0
      const effectiveTotal = hasRecords && total_days > 0 ? Math.max(total_days, days_present) : 0
      const pct = hasRecords && effectiveTotal > 0
        ? Math.round((days_present / effectiveTotal) * 1000) / 10
        : null

      sourceSummaries.set(sid, {
        days_present,
        recorded_days_present: days_present,
        total_days: effectiveTotal,
        pct,
        ...(attendanceDataError ? { error: attendanceDataError } : {}),
      })
    }
  }

  for (const sid of studentIds) {
    const summary = sourceSummaries.get(sid) ?? { days_present: 0, total_days: 0, pct: null }
    const override = overridesByStudent.get(sid)
    result.set(sid, override
      ? applyReportAttendanceOverride(summary, override, total_days)
      : {
          ...summary,
          ...(overridesError
            ? { error: 'Report-only attendance adjustments could not be loaded. Apply Supabase migration 021_report_attendance_overrides.sql.' }
            : {}),
        })
  }

  return result
}
