import { createServerClient } from '@/lib/supabase/server'

export interface AttendanceSummary {
  days_present: number
  total_days: number
  pct: number | null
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

  // 3. Query attendance records for this term. Feeding records and fees are not attendance evidence.
  const { data: attendanceRows, error: attendanceError } = await supabase
    .from('attendance')
    .select('student_id, status, date')
    .in('student_id', studentIds)
    .eq('term_id', termId)
  if (attendanceError) {
    console.error('Could not load student attendance:', attendanceError.message)
    for (const sid of studentIds) {
      result.set(sid, {
        days_present: 0,
        total_days: 0,
        pct: null,
        error: 'Attendance records could not be loaded.',
      })
    }
    return result
  }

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

  // 4. Assemble attendance summaries. Recorded dates alone cannot establish the school-day denominator.
  for (const sid of studentIds) {
    const days_present = presentDates.get(sid)?.size ?? 0
    const hasRecords = (recordedDates.get(sid)?.size ?? 0) > 0
    const effectiveTotal = hasRecords && total_days > 0 ? Math.max(total_days, days_present) : 0
    const pct = hasRecords && effectiveTotal > 0
      ? Math.round((days_present / effectiveTotal) * 1000) / 10
      : null

    result.set(sid, {
      days_present,
      total_days: effectiveTotal,
      pct,
      ...(attendanceDataError ? { error: attendanceDataError } : {}),
    })
  }

  return result
}
