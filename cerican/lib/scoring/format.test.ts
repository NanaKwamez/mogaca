import assert from "node:assert/strict"
import test from "node:test"
import { formatScore, roundScore } from "./format.js"

test("formats scores with no more than two decimal places", () => {
  assert.equal(formatScore(87.1267), "87.13")
  assert.equal(formatScore(87.1), "87.1")
  assert.equal(formatScore(87), "87")
})

test("rounds score inputs to two decimal places", () => {
  assert.equal(roundScore(12.345), 12.35)
})

