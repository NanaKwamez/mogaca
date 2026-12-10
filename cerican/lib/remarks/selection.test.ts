import assert from "node:assert/strict"
import test from "node:test"
import {
  chooseRemarkTemplate,
  classNameToLevel,
  selectRemarkPatterns,
  type AttendancePatternRule,
  type ScorePatternRule,
} from "./selection.js"
import type { RemarkTemplateRecord } from "./types.js"

const template = (
  overrides: Partial<RemarkTemplateRecord> = {}
): RemarkTemplateRecord => ({
  id: "template-1",
  pattern_key: "STRONG_IN_COMPUTING",
  clause_slot: "primary",
  remark_type: "class_teacher",
  gender: "Any",
  tone: "professional_warm",
  division: null,
  variant_index: 1,
  variant_text: "{{name}} is strong in Computing.",
  template_version: 1,
  max_chars: 200,
  ...overrides,
})

test("maps primary and JHS class names to their score-rule levels", () => {
  assert.equal(classNameToLevel("Basic 5"), "primary_5")
  assert.equal(classNameToLevel("Primary 5"), "primary_5")
  assert.equal(classNameToLevel("Basic 7"), "jhs_1")
  assert.equal(classNameToLevel("Unmapped class"), null)
})

test("selects student-specific score and attendance patterns by rule priority", () => {
  const scoreRules: ScorePatternRule[] = [
    { subject: "Computing", pattern_key: "STRONG_IN_COMPUTING", priority: 2, min_score: 80, max_score: 100 },
    { subject: "English", pattern_key: "WEAK_IN_ENGLISH", priority: 1, min_score: 0, max_score: 39 },
    { subject: "Computing", pattern_key: "BEHAVIOUR_NEEDS_IMPROVEMENT", priority: 100, min_score: 0, max_score: 100 },
  ]
  const attendanceRules: AttendancePatternRule[] = [
    { pattern_key: "LOW_ATTENDANCE", priority: 3, min_attendance_pct: 0, max_attendance_pct: 65 },
    { pattern_key: "PUNCTUALITY_POOR", priority: 200, min_attendance_pct: 0, max_attendance_pct: 65 },
  ]

  assert.deepEqual(
    selectRemarkPatterns(
      [
        { subject_name: "Computing", total_score: 90 },
        { subject_name: "English Language", total_score: 30 },
      ],
      scoreRules,
      60,
      attendanceRules
    ),
    { primaryKey: "LOW_ATTENDANCE", secondaryKey: "STRONG_IN_COMPUTING" }
  )
})

test("uses a supported overall score tier when no subject rule matches", () => {
  assert.deepEqual(
    selectRemarkPatterns([{ subject_name: "Computing", total_score: 74 }], [], null, []),
    { primaryKey: "ABOVE_AVERAGE", secondaryKey: null }
  )
  assert.deepEqual(
    selectRemarkPatterns([{ subject_name: "Computing", total_score: 35 }], [], null, []),
    { primaryKey: "STRUGGLING", secondaryKey: null }
  )
})

test("missing scores and attendance produce no unsupported pattern", () => {
  assert.deepEqual(selectRemarkPatterns([], [], null, [
    { pattern_key: "LOW_ATTENDANCE", priority: 3, min_attendance_pct: 0, max_attendance_pct: 65 },
  ]), {
    primaryKey: null,
    secondaryKey: null,
  })
})

test("template lookup respects pattern, slot, remark type, and active state", () => {
  const active = template()
  assert.equal(chooseRemarkTemplate([
    template({ pattern_key: "HIGH_ACHIEVER" }),
    template({ clause_slot: "secondary" }),
    template({ remark_type: "headteacher" }),
    template({ is_active: false }),
    active,
  ], {
    patternKey: "STRONG_IN_COMPUTING",
    clauseSlot: "primary",
    remarkType: "class_teacher",
    gender: "Female",
    division: null,
    tone: "professional_warm",
    studentId: "student-1",
  }), active)
})

test("template selection is deterministic and does not fall back to unrelated generic patterns", () => {
  const variants = [
    template({ id: "a", variant_index: 1 }),
    template({ id: "b", variant_index: 2 }),
  ]
  const options = {
    patternKey: "STRONG_IN_COMPUTING",
    clauseSlot: "primary" as const,
    remarkType: "class_teacher" as const,
    gender: "Other",
    division: null,
    tone: "professional_warm",
    studentId: "student-2",
  }

  assert.equal(chooseRemarkTemplate(variants, options)?.id, chooseRemarkTemplate(variants, options)?.id)
  assert.equal(chooseRemarkTemplate(variants.map(item => ({ ...item, pattern_key: "AVERAGE" })), options), null)
})
