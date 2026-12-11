import assert from "node:assert/strict"
import test from "node:test"
import { getPendingSubjectSubmissions } from "./scoresheet-completion.js"

test("treats submitted and locked subject sheets as complete", () => {
  assert.deepEqual(
    getPendingSubjectSubmissions(
      ["subject-1", "subject-2", "subject-3"],
      [
        { subject_id: "subject-1", status: "SUBMITTED" },
        { subject_id: "subject-2", status: "LOCKED" },
      ]
    ),
    ["subject-3"]
  )
})

test("keeps draft and unrepresented subject sheets pending", () => {
  assert.deepEqual(
    getPendingSubjectSubmissions(
      ["subject-1", "subject-2"],
      [{ subject_id: "subject-1", status: "DRAFT" }]
    ),
    ["subject-1", "subject-2"]
  )
})
