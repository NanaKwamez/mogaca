import assert from "node:assert/strict"
import test from "node:test"
import { buildMissingStudentReportSeeds } from "./reportSeeds.js"

test("creates draft seeds only for students without an existing report for the term", () => {
  assert.deepEqual(
    buildMissingStudentReportSeeds(
      ["student-1", "student-2"],
      [{ student_id: "student-1", term_id: "term-1" }],
      "class-1",
      "term-1"
    ),
    [{
      student_id: "student-2",
      term_id: "term-1",
      class_id: "class-1",
      status: "DRAFT",
    }]
  )
})

test("does not treat a report from another term as existing", () => {
  assert.deepEqual(
    buildMissingStudentReportSeeds(
      ["student-1"],
      [{ student_id: "student-1", term_id: "term-previous" }],
      "class-1",
      "term-1"
    ),
    [{
      student_id: "student-1",
      term_id: "term-1",
      class_id: "class-1",
      status: "DRAFT",
    }]
  )
})

test("ignores malformed reports without a student or term id", () => {
  assert.equal(
    buildMissingStudentReportSeeds(
      ["student-1"],
      [{ student_id: null, term_id: "term-1" }],
      "class-1",
      "term-1"
    ).length,
    1
  )
})
