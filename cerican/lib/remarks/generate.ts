// lib/remarks/generate.ts
// Main deterministic remark generation flow

import { classifyStudent } from './classify'
import { fetchTemplatesForPattern } from './templates'
import { pickVariant } from './variants'
import { renderTemplates, validateRenderedRemark } from './placeholders'
import type { StudentProfileForRemark, GenerateResult } from './types'
import { createServerClient } from '@/lib/supabase/server'

export async function generateRemark(
  profile: StudentProfileForRemark,
  remarkType: 'headteacher' | 'class_teacher',
  termId: string,
  options?: { primaryVariantIndex?: number; secondaryVariantIndex?: number }
): Promise<GenerateResult> {
  // Minimal profile validation
  if (!profile || !profile.id) {
    return { status: 'MANUAL_REVIEW_REQUIRED', reason: 'Incomplete profile' }
  }

  const supabase = createServerClient()

  // Fetch student's scores for the term
  const { data: scores, error: scoresErr } = await supabase
    .from('scores')
    .select('total_score')
    .eq('student_id', profile.id)
    .eq('term_id', termId)

  if (scoresErr) {
    return { status: 'MANUAL_REVIEW_REQUIRED', reason: 'Failed to fetch scores: ' + scoresErr.message }
  }

  const validTotalScores = (scores || []).filter((s: any) => s.total_score !== null && Number.isFinite(Number(s.total_score)))
  if (validTotalScores.length === 0) {
    return { status: 'MANUAL_REVIEW_REQUIRED', reason: 'No complete scores for term' }
  }

  const averageScore = validTotalScores.reduce((acc: number, s: any) => acc + Number(s.total_score), 0) / validTotalScores.length

  // Build classification input
  const classificationInput = {
    averageScore: Math.round(averageScore * 100) / 100,
    verbal_average: null,
    numerical_average: null,
    practical_average: null,
    theory_average: null,
    classwork_average: null,
    exam_average: null,
    attendance_pct: profile.attendance_pct ?? null,
    position_this_term: profile.cur_pos ?? null,
    position_last_term: profile.prev_pos ?? null,
    total_students: profile.total_students ?? 1,
    gender: profile.gender,
    division: profile.division ?? ''
  }

  try {
    const classifications = classifyStudent(classificationInput as any, {
      verbal_numerical_diff: 15,
      practical_theory_diff: 15,
      classwork_exam_diff: 15,
      consistent_spread: 10,
      inconsistent_spread: 30,
      low_attendance_pct: 80,
      excellent_attendance_pct: 95,
      trend_position_change: 3,
    })

    const primaryKey = classifications.primary_pattern
    const secondaryKey = classifications.secondary_pattern

    // Pick primary template deterministically
    const primaryTemplates = await fetchTemplatesForPattern(primaryKey, 'primary', remarkType, profile.gender, profile.division ?? null)
    if (!primaryTemplates || primaryTemplates.length === 0) {
      return { status: 'MANUAL_REVIEW_REQUIRED', reason: `No ${remarkType} templates for primary pattern ${primaryKey}` }
    }

    const primaryPick = await pickVariant(primaryKey, 'primary', remarkType, profile.gender, profile.division ?? null, profile.id, options?.primaryVariantIndex)
    if (!primaryPick.success) return { status: 'MANUAL_REVIEW_REQUIRED', reason: primaryPick.error }

    let templatesToRender = [
      {
        id: primaryPick.template_id,
        variant_text: primaryPick.variant_text,
        variant_index: primaryPick.variant_index,
        template_version: primaryPick.template_version,
        max_chars: primaryTemplates[0]?.max_chars ?? 200
      }
    ]

    if (secondaryKey) {
      const secondaryTemplates = await fetchTemplatesForPattern(secondaryKey, 'secondary', remarkType, profile.gender, profile.division ?? null)
      if (secondaryTemplates && secondaryTemplates.length > 0) {
        const secondaryPick = await pickVariant(secondaryKey, 'secondary', remarkType, profile.gender, profile.division ?? null, profile.id, options?.secondaryVariantIndex)
        if (secondaryPick.success) {
          templatesToRender.push({
            id: secondaryPick.template_id,
            variant_text: secondaryPick.variant_text,
            variant_index: secondaryPick.variant_index,
            template_version: secondaryPick.template_version,
            max_chars: secondaryTemplates[0]?.max_chars ?? 200
          })
        }
      }
    }

    const { text, max_chars } = renderTemplates(templatesToRender as any, profile)
    const final = validateRenderedRemark(text, max_chars)

    return {
      status: 'GENERATED',
      remark: final,
      primaryKey,
      secondaryKey,
      primaryTemplateId: templatesToRender[0]?.id ?? null,
      secondaryTemplateId: templatesToRender[1]?.id ?? null
    }
  } catch (err: any) {
    return { status: 'MANUAL_REVIEW_REQUIRED', reason: err?.message ?? String(err) }
  }
}
