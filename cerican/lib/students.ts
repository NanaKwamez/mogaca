export interface ClassStudent {
  id: string
  class_id?: string | null
  student_id_code: string | null
  surname: string
  first_name: string
  other_names: string | null
  full_name: string | null
  display_name: string
  gender?: string | null
  is_active?: boolean
  photo_url?: string | null
  photo_url_new?: string | null
}

interface StudentQueryOptions {
  activeOnly?: boolean
}

function splitFullName(fullName: string): { first_name: string; surname: string } {
  const trimmed = fullName.trim()
  if (!trimmed) return { first_name: "", surname: "" }

  if (trimmed.includes(",")) {
    const [surname, ...rest] = trimmed.split(",")
    return {
      first_name: rest.join(",").trim(),
      surname: surname.trim(),
    }
  }

  const spaceIndex = trimmed.indexOf(" ")
  if (spaceIndex < 0) return { first_name: trimmed, surname: "" }
  return {
    first_name: trimmed.slice(0, spaceIndex).trim(),
    surname: trimmed.slice(spaceIndex + 1).trim(),
  }
}

function normalizeStudent(row: Record<string, any>): ClassStudent {
  const rawFirstName = String(row.first_name ?? "").trim()
  const rawSurname = String(row.surname ?? "").trim()
  const fullName = String(row.full_name ?? "").trim()
  const parsedFullName = !rawFirstName && !rawSurname ? splitFullName(fullName) : null
  const firstName = rawFirstName || parsedFullName?.first_name || ""
  const surname = rawSurname || parsedFullName?.surname || ""
  const displayName = [surname, firstName].filter(Boolean).join(", ") || "Unknown student"

  if (displayName === "Unknown student" && process.env.NODE_ENV === "development") {
    console.warn(`[students] Could not resolve a name for student ${row.id}`)
  }

  return {
    id: String(row.id),
    class_id: row.class_id ?? null,
    student_id_code: row.student_id_code ?? null,
    surname,
    first_name: firstName || "Unknown student",
    other_names: row.other_names ?? null,
    full_name: fullName || null,
    display_name: displayName,
    gender: row.gender ?? null,
    is_active: row.is_active,
    photo_url: row.photo_url ?? null,
    photo_url_new: row.photo_url_new ?? null,
  }
}

export async function getClassStudents(
  supabase: any,
  classId: string,
  options: StudentQueryOptions = {}
): Promise<ClassStudent[]> {
  let query = supabase
    .from("students")
    .select("id, class_id, student_id_code, surname, first_name, other_names, full_name, gender, is_active, photo_url, photo_url_new")
    .eq("class_id", classId)

  if (options.activeOnly !== false) {
    query = query.eq("is_active", true)
  }

  const { data, error } = await query.order("surname").order("first_name").order("student_id_code")
  if (error) throw new Error(`Failed to load students for class ${classId}: ${error.message}`)

  const students: ClassStudent[] = (data ?? []).map((row: Record<string, any>) => normalizeStudent(row))
  const resolvedCount = students.filter((student) => student.display_name !== "Unknown student").length
  if (process.env.NODE_ENV === "development" && resolvedCount < students.length) {
    console.warn(
      `[students] Resolved ${resolvedCount} names for ${students.length} displayed rows in class ${classId}`
    )
  }
  return students
}
