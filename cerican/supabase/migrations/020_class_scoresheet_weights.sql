CREATE TABLE IF NOT EXISTS public.scoresheet_class_weights (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id UUID NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  class_id UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  term_id UUID NOT NULL REFERENCES public.terms(id) ON DELETE CASCADE,
  hw_weight NUMERIC(5,2) NOT NULL,
  cw_weight NUMERIC(5,2) NOT NULL,
  ct_weight NUMERIC(5,2) NOT NULL,
  exam_weight NUMERIC(5,2) NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (class_id, term_id),
  CHECK (hw_weight BETWEEN 0 AND 100),
  CHECK (cw_weight BETWEEN 0 AND 100),
  CHECK (ct_weight BETWEEN 0 AND 100),
  CHECK (exam_weight BETWEEN 0 AND 100),
  CHECK (hw_weight + cw_weight + ct_weight + exam_weight = 100)
);

ALTER TABLE public.scoresheet_class_weights ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scoresheet_class_weights_authenticated" ON public.scoresheet_class_weights;
CREATE POLICY "scoresheet_class_weights_authenticated" ON public.scoresheet_class_weights
  FOR ALL USING (auth.role() = 'authenticated')
  WITH CHECK (auth.role() = 'authenticated');

GRANT SELECT, INSERT, UPDATE, DELETE ON public.scoresheet_class_weights TO authenticated;
