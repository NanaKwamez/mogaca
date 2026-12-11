import type { AttendanceSummary } from "./service"

export interface ReportAttendanceOverride {
  student_id: string
  days_present: number
}

export function applyReportAttendanceOverride(
  summary: AttendanceSummary,
  override: ReportAttendanceOverride,
  configuredTotalDays: number
): AttendanceSummary {
  const total_days = configuredTotalDays > 0
    ? Math.max(configuredTotalDays, override.days_present)
    : 0
  const { error: sourceError, ...summaryWithoutError } = summary

  return {
    ...summaryWithoutError,
    days_present: override.days_present,
    recorded_days_present: summary.recorded_days_present ?? summary.days_present,
    total_days,
    pct: total_days > 0
      ? Math.round((override.days_present / total_days) * 1000) / 10
      : null,
    is_report_override: true,
    ...(total_days > 0 || !sourceError ? {} : { error: sourceError }),
  }
}
