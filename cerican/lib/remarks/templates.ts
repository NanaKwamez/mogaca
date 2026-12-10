// lib/remarks/templates.ts
// Fetch active templates for the exact division first, then the shared templates.

import { createServerClient } from '@/lib/supabase/server'
import type { RemarkTemplateRecord } from './types'

export async function fetchTemplatesForPattern(
  patternKey: string,
  clauseSlot: 'primary' | 'secondary',
  remarkType: 'headteacher' | 'class_teacher',
  gender: string,
  division: string | null
): Promise<RemarkTemplateRecord[]> {
  const supabase = createServerClient()

  // Try exact gender + division, then gender + any division, then Any gender + division, then Any/any
  const genderOptions = gender === 'Any' ? ['Any'] : [gender, 'Any']

  for (const g of genderOptions) {
    for (const useDivision of division ? [division, null] : [null]) {
      let query = supabase
        .from('remark_templates')
        .select('*')
        .eq('pattern_key', patternKey)
        .eq('clause_slot', clauseSlot)
        .eq('remark_type', remarkType)
        .eq('is_active', true)
        .eq('gender', g)
      query = useDivision
        ? query.eq('division', useDivision)
        : query.is('division', null)

      const { data, error } = await query.order('variant_index', { ascending: true })
      if (error) throw new Error(`Could not load templates for ${patternKey}: ${error.message}`)
      if (data && data.length > 0) return data as RemarkTemplateRecord[]
    }
  }

  return []
}
