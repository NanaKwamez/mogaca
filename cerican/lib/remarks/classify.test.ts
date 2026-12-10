import assert from "node:assert/strict"
import test from "node:test"
import { classifyStudent, scoreTier } from "./classify.js"
import type { StudentClassificationInput, Thresholds } from "./classify.js"

const thresholds: Thresholds = {
  verbal_numerical_diff: 15,
  practical_theory_diff: 15,
  classwork_exam_diff: 15,
  consistent_spread: 10,
  inconsistent_spread: 30,
  low_attendance_pct: 80,
  excellent_attendance_pct: 95,
  trend_position_change: 3,
}

const input = (overrides: Partial<StudentClassificationInput> = {}): StudentClassificationInput => ({
  averageScore: 75,
  verbal_average: null,
  numerical_average: null,
  practical_average: null,
  theory_average: null,
  classwork_average: null,
  exam_average: null,
  attendance_pct: null,
  position_this_term: null,
  position_last_term: null,
  total_students: 20,
  gender: "Other",
  division: "",
  ...overrides,
})

test("maps report performance to keys used by the template CSV", () => {
  assert.equal(scoreTier(85), "HIGH_ACHIEVER")
  assert.equal(scoreTier(75), "ABOVE_AVERAGE")
  assert.equal(scoreTier(55), "AVERAGE")
  assert.equal(scoreTier(45), "BELOW_AVERAGE")
  assert.equal(scoreTier(35), "STRUGGLING")
})

test("adds only evidence-backed attendance and improving patterns", () => {
  assert.deepEqual(classifyStudent(input({
    attendance_pct: 60,
    position_this_term: 4,
    position_last_term: 9,
  }), thresholds), {
    primary_pattern: "ABOVE_AVERAGE",
    secondary_pattern: "LOW_ATTENDANCE",
    all_patterns: ["ABOVE_AVERAGE", "LOW_ATTENDANCE", "IMPROVING"],
  })
})

test("missing attendance and rank history do not create those patterns", () => {
  assert.deepEqual(classifyStudent(input(), thresholds), {
    primary_pattern: "ABOVE_AVERAGE",
    secondary_pattern: null,
    all_patterns: ["ABOVE_AVERAGE"],
  })
})
