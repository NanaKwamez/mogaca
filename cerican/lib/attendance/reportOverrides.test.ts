import assert from "node:assert/strict"
import test from "node:test"
import { applyReportAttendanceOverride } from "./reportOverrides.js"

test("uses a report-only correction while preserving the recorded attendance count", () => {
  const recorded = {
    days_present: 18,
    total_days: 20,
    pct: 90,
  }

  const reportSummary = applyReportAttendanceOverride(
    recorded,
    { student_id: "student-1", days_present: 19 },
    20
  )

  assert.equal(reportSummary.days_present, 19)
  assert.equal(reportSummary.recorded_days_present, 18)
  assert.equal(reportSummary.total_days, 20)
  assert.equal(reportSummary.pct, 95)
  assert.equal(reportSummary.is_report_override, true)
  assert.equal(recorded.days_present, 18)
})

test("does not invent a school-day denominator when none is configured", () => {
  const reportSummary = applyReportAttendanceOverride(
    { days_present: 0, total_days: 0, pct: null },
    { student_id: "student-1", days_present: 16 },
    0
  )

  assert.equal(reportSummary.days_present, 16)
  assert.equal(reportSummary.total_days, 0)
  assert.equal(reportSummary.pct, null)
})

test("keeps report attendance within a denominator that is at least the override", () => {
  const reportSummary = applyReportAttendanceOverride(
    { days_present: 10, total_days: 15, pct: 66.7 },
    { student_id: "student-1", days_present: 17 },
    15
  )

  assert.equal(reportSummary.total_days, 17)
  assert.equal(reportSummary.pct, 100)
})
