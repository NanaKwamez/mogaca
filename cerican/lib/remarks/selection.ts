import { createHash } from "crypto"
import type { RemarkTemplateRecord } from "./types"

export interface RemarkScoreInput {
  subject_name: string
  total_score: number | null
}

export interface ScorePatternRule {
  subject: string
  pattern_key: string
  priority: number
  min_score: number
  max_score: number
}

export interface AttendancePatternRule {
  pattern_key: string
  priority: number
  min_attendance_pct: number
  max_attendance_pct: number
}

export interface SelectedRemarkPatterns {
  primaryKey: string | null
  secondaryKey: string | null
}

const SCORE_TIER_PATTERNS = new Set([
  "HIGH_ACHIEVER",
  "ABOVE_AVERAGE",
  "AVERAGE",
  "BELOW_AVERAGE",
  "STRUGGLING",
])

const SUBJECT_PATTERN_SUFFIXES: Record<string, string[]> = {
  maths: ["MATHS"],
  english: ["ENGLISH"],
  science: ["SCIENCE"],
  computing: ["COMPUTING"],
  creative_art: ["CREATIVE_ART"],
  twi: ["TWI"],
  rme: ["RME"],
  social: ["SOCIAL", "OWOP"],
  career_tech: ["CAREER_TECH"],
  history: ["HISTORY"],
  literacy: ["LITERACY"],
  numeracy: ["NUMERACY"],
  phonetics: ["PHONETICS"],
  storytelling: ["STORYTELLING"],
  singing_dancing: ["SINGING_DANCING"],
  creativity: ["CREATIVITY"],
  painting: ["PAINTING"],
  sound: ["SOUND"],
  colouring: ["COLOURING"],
  phoenix: ["PHOENIX"],
}

function subjectNameToKey(name: string): string {
  const normalized = name.toLowerCase().trim()
  if (normalized.includes("mathemat") || normalized === "maths" || normalized === "math") return "maths"
  if (normalized.includes("english")) return "english"
  if (normalized.includes("science")) return "science"
  if (normalized.includes("computing") || normalized.includes("ict")) return "computing"
  if (normalized.includes("creative art") || normalized === "c. art" || normalized === "c art") return "creative_art"
  if (normalized.includes("religious") || normalized === "rme" || normalized === "r.m.e") return "rme"
  if (normalized.includes("history")) return "history"
  if (normalized.includes("twi") || normalized.includes("ghanaian language")) return "twi"
  if (normalized.includes("social") || normalized.includes("owop") || normalized.includes("our world")) return "social"
  if (normalized.includes("career") || normalized.includes("tech")) return "career_tech"
  if (normalized.includes("literacy")) return "literacy"
  if (normalized.includes("numeracy")) return "numeracy"
  if (normalized.includes("phonetics")) return "phonetics"
  if (normalized.includes("storytelling") || normalized.includes("picture reading")) return "storytelling"
  if (normalized.includes("singing") || normalized.includes("dancing")) return "singing_dancing"
  if (normalized.includes("painting")) return "painting"
  if (normalized.includes("sound")) return "sound"
  if (normalized.includes("colour") || normalized.includes("color")) return "colouring"
  if (normalized.includes("phoenix")) return "phoenix"
  if (normalized.includes("creativity")) return "creativity"
  return normalized.replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "")
}

function isSupportedScorePattern(patternKey: string, subject: string): boolean {
  if (SCORE_TIER_PATTERNS.has(patternKey)) return true

  const match = /^(STRONG|WEAK)_IN_(.+)$/.exec(patternKey)
  if (!match) return false
  return (SUBJECT_PATTERN_SUFFIXES[subjectNameToKey(subject)] ?? []).includes(match[2])
}

function overallScorePattern(scores: RemarkScoreInput[]): string | null {
  const valid = scores
    .map(score => score.total_score)
    .filter((score): score is number => score !== null && Number.isFinite(Number(score)))
    .map(Number)
  if (valid.length === 0) return null

  const average = valid.reduce((sum, score) => sum + score, 0) / valid.length
  if (average >= 80) return "HIGH_ACHIEVER"
  if (average >= 70) return "ABOVE_AVERAGE"
  if (average >= 50) return "AVERAGE"
  if (average >= 40) return "BELOW_AVERAGE"
  return "STRUGGLING"
}

export function selectRemarkPatterns(
  scores: RemarkScoreInput[],
  scoreRules: ScorePatternRule[],
  attendancePct: number | null,
  attendanceRules: AttendancePatternRule[]
): SelectedRemarkPatterns {
  const candidates = new Map<string, number>()

  for (const score of scores) {
    if (score.total_score === null || !Number.isFinite(Number(score.total_score))) continue
    const mark = Number(score.total_score)
    const subject = subjectNameToKey(score.subject_name)

    for (const rule of scoreRules) {
      if (
        subjectNameToKey(rule.subject) === subject &&
        mark >= Number(rule.min_score) &&
        mark <= Number(rule.max_score) &&
        isSupportedScorePattern(rule.pattern_key, score.subject_name)
      ) {
        candidates.set(rule.pattern_key, Math.max(candidates.get(rule.pattern_key) ?? -Infinity, Number(rule.priority) || 0))
      }
    }
  }

  if (attendancePct !== null && Number.isFinite(attendancePct)) {
    for (const rule of attendanceRules) {
      if (
        ["LOW_ATTENDANCE", "EXCELLENT_ATTENDANCE"].includes(rule.pattern_key) &&
        attendancePct >= Number(rule.min_attendance_pct) &&
        attendancePct <= Number(rule.max_attendance_pct)
      ) {
        candidates.set(rule.pattern_key, Math.max(candidates.get(rule.pattern_key) ?? -Infinity, Number(rule.priority) || 0))
      }
    }
  }

  if (candidates.size === 0) {
    const fallback = overallScorePattern(scores)
    if (fallback) candidates.set(fallback, 0)
  }

  const orderedKeys = Array.from(candidates.entries())
    .sort(([keyA, priorityA], [keyB, priorityB]) => priorityB - priorityA || keyA.localeCompare(keyB))
    .map(([key]) => key)

  return {
    primaryKey: orderedKeys[0] ?? null,
    secondaryKey: orderedKeys[1] ?? null,
  }
}

export function classNameToLevel(className: string): string | null {
  const normalized = className.trim().toUpperCase().replace(/[_-]+/g, " ").replace(/\s+/g, " ")
  const numberMatch = /(?:NURSERY|KG|KINDERGARTEN|PRIMARY|BASIC|CLASS|JHS|FORM)\s*(\d+)/.exec(normalized)
  if (!numberMatch) return null

  const number = Number(numberMatch[1])
  if (normalized.startsWith("NURSERY")) return number <= 2 ? `nursery_${number}` : null
  if (normalized.startsWith("KG") || normalized.startsWith("KINDERGARTEN")) return number <= 2 ? `kg_${number}` : null
  if (normalized.startsWith("JHS") || normalized.startsWith("FORM") || (normalized.startsWith("BASIC") && number >= 7)) {
    const level = normalized.startsWith("BASIC") ? number - 6 : number
    return level >= 1 && level <= 3 ? `jhs_${level}` : null
  }
  if (number >= 1 && number <= 6) return `primary_${number}`
  return null
}

export function chooseRemarkTemplate(
  templates: RemarkTemplateRecord[],
  options: {
    patternKey: string
    clauseSlot: "primary" | "secondary"
    remarkType: "headteacher" | "class_teacher"
    gender: string
    division: string | null
    tone: string
    studentId: string
  }
): RemarkTemplateRecord | null {
  const matching = templates.filter(template =>
    template.pattern_key === options.patternKey &&
    template.clause_slot === options.clauseSlot &&
    template.remark_type === options.remarkType &&
    template.is_active !== false
  )

  const gender = options.gender.trim().toLowerCase()
  const specificGender = gender === "female" || gender === "f"
    ? "female"
    : gender === "male" || gender === "m"
      ? "male"
      : "other"
  const genderSpecific = matching.filter(template => template.gender.toLowerCase() === specificGender)
  const genderAny = matching.filter(template => template.gender.toLowerCase() === "any")
  const genderMatches = genderSpecific.length > 0 ? genderSpecific : genderAny
  if (genderMatches.length === 0) return null

  const toneMatches = genderMatches.filter(template => template.tone === options.tone)
  const toneFallbacks = genderMatches.filter(template => template.tone === "professional_warm")
  const toneCandidates = toneMatches.length > 0 ? toneMatches : toneFallbacks
  if (toneCandidates.length === 0) return null

  const exactDivision = options.division
    ? toneCandidates.filter(template => template.division === options.division)
    : []
  const genericDivision = toneCandidates.filter(template => template.division === null)
  const candidates = exactDivision.length > 0 ? exactDivision : genericDivision
  if (candidates.length === 0) return null

  candidates.sort((a, b) => a.variant_index - b.variant_index || a.id.localeCompare(b.id))
  const digest = createHash("sha256")
    .update(`${options.studentId}:${options.patternKey}:${options.clauseSlot}:${options.remarkType}`)
    .digest()
  const selection = digest.readUIntBE(0, 6) % candidates.length
  return candidates[selection]
}
