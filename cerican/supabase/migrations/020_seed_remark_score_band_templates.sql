-- Ensure every score band has a primary remark for both report roles.
-- These templates describe score evidence only and avoid unsupported behavior claims.
WITH templates (
  pattern_key,
  remark_type,
  variant_index,
  variant_text
) AS (
  VALUES
    ('HIGH_ACHIEVER', 'headteacher', 1, '{{name}}''s recorded scores are excellent overall this term. This is a strong academic result.'),
    ('HIGH_ACHIEVER', 'headteacher', 2, '{{name}} has achieved a very high overall score this term. Keep building on this academic strength.'),
    ('HIGH_ACHIEVER', 'class_teacher', 1, '{{name}}''s scores are excellent overall this term. Continue setting challenging academic goals.'),
    ('HIGH_ACHIEVER', 'class_teacher', 2, '{{name}} has achieved a very high overall score. Further academic challenges can extend this achievement.'),
    ('ABOVE_AVERAGE', 'headteacher', 1, '{{name}}''s scores are above average overall this term. Continued academic focus can extend this progress.'),
    ('ABOVE_AVERAGE', 'headteacher', 2, '{{name}} has achieved above-average scores overall. Further practice can help strengthen these results.'),
    ('ABOVE_AVERAGE', 'class_teacher', 1, '{{name}}''s scores are above average overall. Keep building on this academic progress.'),
    ('ABOVE_AVERAGE', 'class_teacher', 2, 'Further practice can help {{name}} extend these above-average results.'),
    ('AVERAGE', 'headteacher', 1, '{{name}}''s scores are satisfactory overall this term. Focused practice can support stronger achievement.'),
    ('AVERAGE', 'headteacher', 2, 'The recorded scores show satisfactory overall performance for {{name}}. Continued practice can strengthen results.'),
    ('AVERAGE', 'class_teacher', 1, '{{name}}''s scores show satisfactory overall performance. Focused practice can help improve results.'),
    ('AVERAGE', 'class_teacher', 2, 'Continued practice can help {{name}} build on this satisfactory overall result.'),
    ('BELOW_AVERAGE', 'headteacher', 1, '{{name}}''s scores are below the satisfactory range this term. Targeted support in lower-scoring subjects could help.'),
    ('BELOW_AVERAGE', 'headteacher', 2, 'Focused practice in subjects with lower scores can help {{name}} improve next term.'),
    ('BELOW_AVERAGE', 'class_teacher', 1, 'More focused practice in subjects with lower scores could help {{name}} improve next term.'),
    ('BELOW_AVERAGE', 'class_teacher', 2, 'Targeted academic support can help {{name}} strengthen the areas reflected in lower scores.'),
    ('STRUGGLING', 'headteacher', 1, 'Current scores show that {{name}} would benefit from additional academic support and focused practice.'),
    ('STRUGGLING', 'headteacher', 2, 'A structured plan for extra practice can help {{name}} address the low scores recorded this term.'),
    ('STRUGGLING', 'class_teacher', 1, '{{name}} would benefit from a structured plan for extra academic practice in the coming term.'),
    ('STRUGGLING', 'class_teacher', 2, 'Additional support and focused practice can help {{name}} improve the scores recorded this term.')
)
INSERT INTO public.remark_templates (
  pattern_key,
  clause_slot,
  remark_type,
  gender,
  tone,
  division,
  variant_index,
  variant_text,
  max_chars,
  is_active,
  template_version
)
SELECT
  templates.pattern_key,
  'primary',
  templates.remark_type,
  'Any',
  'professional_warm',
  NULL,
  templates.variant_index,
  templates.variant_text,
  200,
  true,
  1
FROM templates
WHERE NOT EXISTS (
  SELECT 1
  FROM public.remark_templates existing
  WHERE existing.pattern_key = templates.pattern_key
    AND existing.clause_slot = 'primary'
    AND existing.remark_type = templates.remark_type
    AND existing.gender = 'Any'
    AND existing.tone = 'professional_warm'
    AND existing.division IS NULL
    AND existing.variant_index = templates.variant_index
    AND existing.template_version = 1
);
