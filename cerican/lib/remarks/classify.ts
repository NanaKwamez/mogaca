// lib/remarks/classify.ts
// DETERMINISTIC pattern classifier — NO LLM calls at runtime.
// All business rules are explicitly defined. Never use string matching for classification in UI.

export interface StudentClassificationInput {
  // Score vectors
  averageScore: number
  verbal_average: number | null     // VERBAL subject group
  numerical_average: number | null  // NUMERICAL subject group
  practical_average: number | null  // PRACTICAL subject group
  theory_average: number | null     // THEORY subject group
  classwork_average: number | null
  exam_average: number | null

  // Attendance and trend
  attendance_pct: number | null
  position_this_term: number | null
  position_last_term: number | null
  total_students: number

  // Context
  gender: "Male" | "Female" | "Other"
  division: string
}

export interface Thresholds {
  verbal_numerical_diff: number     // default 15
  practical_theory_diff: number     // default 15
  classwork_exam_diff: number       // default 15
  consistent_spread: number         // default 10
  inconsistent_spread: number       // default 30
  low_attendance_pct: number        // default 80
  excellent_attendance_pct: number  // default 95
  trend_position_change: number     // default 3
}

export interface PatternResult {
  primary_pattern: string
  secondary_pattern: string | null
  all_patterns: string[]
}

// Compute score performance tier
export function scoreTier(score: number): string {
  if (score >= 80) return "HIGH_ACHIEVER"
  if (score >= 70) return "ABOVE_AVERAGE"
  if (score >= 50) return "AVERAGE"
  if (score >= 40) return "BELOW_AVERAGE"
  return "STRUGGLING"
}

export function classifyStudent(
  input: StudentClassificationInput,
  thresholds: Thresholds
): PatternResult {
  const patterns: string[] = []
  const tier = scoreTier(input.averageScore)

  patterns.push(tier)

  // Attendance
  if (input.attendance_pct !== null) {
    if (input.attendance_pct < thresholds.low_attendance_pct) {
      patterns.push("LOW_ATTENDANCE")
    } else if (input.attendance_pct >= thresholds.excellent_attendance_pct) {
      patterns.push("EXCELLENT_ATTENDANCE")
    }
  }

  // Only rank history supports a trend; score level alone does not.
  if (input.position_this_term !== null && input.position_last_term !== null) {
    const change = input.position_last_term - input.position_this_term // positive = improved
    if (change >= thresholds.trend_position_change) {
      patterns.push("IMPROVING")
    }
  }

  const primary = patterns[0]
  const secondary = patterns[1] ?? null

  return { primary_pattern: primary, secondary_pattern: secondary, all_patterns: patterns }
}
