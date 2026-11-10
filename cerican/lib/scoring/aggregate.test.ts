import assert from "node:assert/strict"
import test from "node:test"
import { calculateAggregate } from "./aggregate"

const baseCore = [
  { subject_name: "English Language", total_score: 80, grade: "A1" },
  { subject_name: "Mathematics", total_score: 70, grade: "B2" },
  { subject_name: "Integrated Science", total_score: 60, grade: "B3" },
  { subject_name: "Social Studies", total_score: 50, grade: "C4" },
]

test("calculates all four core subjects plus the best two electives", () => {
  const result = calculateAggregate([
    ...baseCore,
    { subject_name: "Computing", total_score: 80, grade: "A1" },
    { subject_name: "Career Technology", total_score: 70, grade: "B2" },
  ], "Basic 8")
  assert.equal(result.aggregate, 13)
  assert.equal(result.countedSubjects.length, 6)
})

test("returns null when only Computing is present", () => {
  assert.equal(calculateAggregate([{ subject_name: "Computing", total_score: 80, grade: "A1" }], "Basic 8").aggregate, null)
})

test("returns null when only one elective is present", () => {
  assert.equal(calculateAggregate([...baseCore, { subject_name: "Computing", total_score: 80, grade: "A1" }], "Basic 8").aggregate, null)
})

test("picks the best two from five electives", () => {
  const result = calculateAggregate([
    ...baseCore,
    { subject_name: "Computing", total_score: 80, grade: "A1" },
    { subject_name: "Career Technology", total_score: 70, grade: "B2" },
    { subject_name: "Creative Arts & Design", total_score: 60, grade: "B3" },
    { subject_name: "Religious & Moral Education", total_score: 50, grade: "C4" },
    { subject_name: "Ghanaian Language (Twi)", total_score: 40, grade: "C5" },
  ], "JHS 9")
  assert.deepEqual(result.countedSubjects, [
    "English Language",
    "Mathematics",
    "Integrated Science",
    "Social Studies",
    "Computing",
    "Career Technology",
  ])
  assert.equal(result.aggregate, 13)
})

test("breaks equal grade ties by higher total score", () => {
  const result = calculateAggregate([
    ...baseCore,
    { subject_name: "Computing", total_score: 60, grade: "B3" },
    { subject_name: "Career Technology", total_score: 70, grade: "B3" },
    { subject_name: "Creative Arts & Design", total_score: 50, grade: "C4" },
  ], "Basic 7")
  assert.deepEqual(result.countedSubjects.slice(-2), ["Career Technology", "Computing"])
  assert.equal(result.aggregate, 16)
})

test("does not count a missing subject as grade 9", () => {
  const result = calculateAggregate([
    ...baseCore.slice(0, 3),
    { subject_name: "Computing", total_score: 80, grade: "A1" },
    { subject_name: "Career Technology", total_score: 70, grade: "B2" },
  ], "Basic 8")
  assert.equal(result.aggregate, null)
})
