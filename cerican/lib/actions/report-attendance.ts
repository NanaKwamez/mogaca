"use server"

import { revalidatePath } from "next/cache"
import { z } from "zod"
import { getUserRoleAndProfile } from "@/lib/auth/role"
import { createServerClient } from "@/lib/supabase/server"

const overrideInputSchema = z.object({
  studentId: z.string().uuid(),
  classId: z.string().uuid(),
  termId: z.string().uuid(),
  daysPresent: z.number().int().min(0).max(400),
})

const resetInputSchema = overrideInputSchema.omit({ daysPresent: true })

type ActionResult = { success: true } | { success: false; error: string }

function attendanceOverrideError(message: string, code?: string): string {
  if (code === "42P01" || message.toLowerCase().includes("report_attendance_overrides")) {
    return "Report-only attendance adjustments are not set up yet. Apply Supabase migration 021_report_attendance_overrides.sql."
  }
  return message
}

async function authorizeTeacherClass(classId: string, termId: string) {
  const supabase = createServerClient()
  const { data: { user }, error: authError } = await supabase.auth.getUser()
  if (authError || !user) return { ok: false as const, error: "Please sign in again to edit report attendance." }

  const { staff, role } = await getUserRoleAndProfile(user.id, user.email)
  if (role !== "TEACHER" || !staff) {
    return { ok: false as const, error: "Only the assigned class teacher can edit report attendance." }
  }

  const { data: classRow, error: classError } = await supabase
    .from("classes")
    .select("id, class_teacher_id")
    .eq("id", classId)
    .maybeSingle()
  if (classError) return { ok: false as const, error: `Could not verify class access: ${classError.message}` }
  if (!classRow || classRow.class_teacher_id !== staff.id) {
    return { ok: false as const, error: "You can only adjust report attendance for your assigned class." }
  }

  const { data: context, error: contextError } = await supabase
    .from("school_current_context")
    .select("term_id")
    .limit(1)
    .maybeSingle()
  if (contextError) return { ok: false as const, error: `Could not verify the current term: ${contextError.message}` }
  if (!context || context.term_id !== termId) {
    return { ok: false as const, error: "You can only adjust report attendance for the current term." }
  }

  return { ok: true as const, supabase, user }
}

export async function saveReportAttendanceOverride(input: unknown): Promise<ActionResult> {
  const parsed = overrideInputSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid attendance value." }

  const { studentId, classId, termId, daysPresent } = parsed.data
  const access = await authorizeTeacherClass(classId, termId)
  if (!access.ok) return { success: false, error: access.error }

  const { data: student, error: studentError } = await access.supabase
    .from("students")
    .select("id")
    .eq("id", studentId)
    .eq("class_id", classId)
    .eq("is_active", true)
    .maybeSingle()
  if (studentError) return { success: false, error: `Could not verify student class: ${studentError.message}` }
  if (!student) return { success: false, error: "This student is not active in your assigned class." }

  const { data: existing, error: existingError } = await access.supabase
    .from("report_attendance_overrides")
    .select("class_id")
    .eq("student_id", studentId)
    .eq("term_id", termId)
    .maybeSingle()
  if (existingError) {
    return { success: false, error: attendanceOverrideError(existingError.message, existingError.code) }
  }
  if (existing && existing.class_id !== classId) {
    return { success: false, error: "A report attendance adjustment already exists for this student and term in another class." }
  }

  const { error: saveError } = await access.supabase
    .from("report_attendance_overrides")
    .upsert({
      student_id: studentId,
      class_id: classId,
      term_id: termId,
      days_present: daysPresent,
      updated_by: access.user.id,
      updated_at: new Date().toISOString(),
    }, { onConflict: "student_id,term_id" })
  if (saveError) {
    return { success: false, error: attendanceOverrideError(saveError.message, saveError.code) }
  }

  revalidatePath("/teacher/my-class")
  revalidatePath("/admin/academic/reports/print")
  return { success: true }
}

export async function resetReportAttendanceOverride(input: unknown): Promise<ActionResult> {
  const parsed = resetInputSchema.safeParse(input)
  if (!parsed.success) return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid student or class." }

  const { studentId, classId, termId } = parsed.data
  const access = await authorizeTeacherClass(classId, termId)
  if (!access.ok) return { success: false, error: access.error }

  const { error: deleteError } = await access.supabase
    .from("report_attendance_overrides")
    .delete()
    .eq("student_id", studentId)
    .eq("class_id", classId)
    .eq("term_id", termId)
  if (deleteError) {
    return { success: false, error: attendanceOverrideError(deleteError.message, deleteError.code) }
  }

  revalidatePath("/teacher/my-class")
  revalidatePath("/admin/academic/reports/print")
  return { success: true }
}
