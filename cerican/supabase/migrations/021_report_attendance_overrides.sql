-- Mogaca-only report-card attendance corrections.
-- The shared attendance and feeding tables are intentionally unchanged.
BEGIN;

CREATE TABLE IF NOT EXISTS public.report_attendance_overrides (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  student_id   UUID NOT NULL REFERENCES public.students(id) ON DELETE CASCADE,
  class_id     UUID NOT NULL REFERENCES public.classes(id) ON DELETE CASCADE,
  term_id      UUID NOT NULL REFERENCES public.terms(id) ON DELETE CASCADE,
  days_present INTEGER NOT NULL CHECK (days_present >= 0),
  updated_by   UUID,
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (student_id, term_id)
);

CREATE INDEX IF NOT EXISTS report_attendance_overrides_class_term_idx
  ON public.report_attendance_overrides (class_id, term_id);

ALTER TABLE public.report_attendance_overrides ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON TABLE public.report_attendance_overrides
  TO authenticated;

DROP POLICY IF EXISTS report_attendance_overrides_read ON public.report_attendance_overrides;
CREATE POLICY report_attendance_overrides_read
  ON public.report_attendance_overrides
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.classes c
      JOIN public.staff s ON s.id = c.class_teacher_id
      WHERE c.id = report_attendance_overrides.class_id
        AND (s.user_id = auth.uid() OR lower(s.email) = lower(auth.jwt() ->> 'email'))
    )
    OR EXISTS (
      SELECT 1
      FROM public.staff s
      WHERE (s.user_id = auth.uid() OR lower(s.email) = lower(auth.jwt() ->> 'email'))
        AND lower(btrim(s.staff_type)) IN (
          'admin', 'head teacher', 'headteacher', 'administrator',
          'proprietress', 'accountant', 'bursar'
        )
    )
    OR EXISTS (
      SELECT 1
      FROM public.user_profiles up
      WHERE up.id = auth.uid()
        AND lower(btrim(up.role)) IN (
          'admin', 'head teacher', 'headteacher', 'administrator',
          'proprietress', 'headmaster', 'accountant', 'bursar'
        )
    )
  );

DROP POLICY IF EXISTS report_attendance_overrides_teacher_manage ON public.report_attendance_overrides;
CREATE POLICY report_attendance_overrides_teacher_manage
  ON public.report_attendance_overrides
  FOR ALL
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.classes c
      JOIN public.staff s ON s.id = c.class_teacher_id
      WHERE c.id = report_attendance_overrides.class_id
        AND (s.user_id = auth.uid() OR lower(s.email) = lower(auth.jwt() ->> 'email'))
    )
    AND EXISTS (
      SELECT 1
      FROM public.students st
      WHERE st.id = report_attendance_overrides.student_id
        AND st.class_id = report_attendance_overrides.class_id
    )
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.classes c
      JOIN public.staff s ON s.id = c.class_teacher_id
      WHERE c.id = report_attendance_overrides.class_id
        AND (s.user_id = auth.uid() OR lower(s.email) = lower(auth.jwt() ->> 'email'))
    )
    AND EXISTS (
      SELECT 1
      FROM public.students st
      WHERE st.id = report_attendance_overrides.student_id
        AND st.class_id = report_attendance_overrides.class_id
    )
  );

COMMIT;
