import assert from "node:assert/strict"
import test from "node:test"
import {
  DEFAULT_WEIGHTS,
  getClassAssessmentWeights,
  resolveAssessmentWeights,
  validateWeights,
} from "./weighted.js"

test("uses the current default weights when no configuration exists", () => {
  assert.deepEqual(resolveAssessmentWeights(null), DEFAULT_WEIGHTS)
})

test("a class override takes precedence over term weights", () => {
  assert.deepEqual(
    resolveAssessmentWeights(
      { hw_weight: 10, cw_weight: 10, ct_weight: 30, exam_weight: 50 },
      { hwWeight: 5, cwWeight: 15, ctWeight: 30, examWeight: 50 }
    ),
    { hwWeight: 5, cwWeight: 15, ctWeight: 30, examWeight: 50 }
  )
})

test("class overrides stay isolated from other classes", () => {
  const config = {
    columns: {
      class_weights: {
        "class-a": { hw_weight: 5, cw_weight: 15, ct_weight: 30, exam_weight: 50 },
      },
    },
  }

  assert.deepEqual(getClassAssessmentWeights(config, "class-a"), {
    hwWeight: 5,
    cwWeight: 15,
    ctWeight: 30,
    examWeight: 50,
  })
  assert.equal(getClassAssessmentWeights(config, "class-b"), null)
  assert.deepEqual(resolveAssessmentWeights(config, getClassAssessmentWeights(config, "class-b")), DEFAULT_WEIGHTS)
})

test("term weights remain the fallback when there is no class override", () => {
  assert.deepEqual(
    resolveAssessmentWeights({
      hw_weight: 15,
      cw_weight: 15,
      ct_weight: 30,
      exam_weight: 40,
    }),
    { hwWeight: 15, cwWeight: 15, ctWeight: 30, examWeight: 40 }
  )
})

test("rejects out-of-range or fractional weights even when their sum is 100", () => {
  assert.equal(validateWeights({
    hwWeight: -10,
    cwWeight: 30,
    ctWeight: 30,
    examWeight: 50,
  }).valid, false)
  assert.equal(validateWeights({
    hwWeight: 10.5,
    cwWeight: 9.5,
    ctWeight: 30,
    examWeight: 50,
  }).valid, false)
})
