import { createServerClient } from "@/lib/supabase/server"

export interface MasterSheetSubject {
  id: string
  name: string
  display_order: number | null
}

export async function loadClassMasterSheetData(
  supabase: ReturnType<typeof createServerClient>,
  classId: string,
  termId: string,
  studentIds: string[]
): Promise<{ subjects: MasterSheetSubject[]; scoresMap: Record<string, number | null> }> {
  const { data: subjects, error: subjectsError } = await supabase
    .from("subjects")
    .select("id, name, display_order")
    .eq("class_id", classId)
    .order("display_order")

  if (subjectsError) throw new Error(`Could not load class subjects: ${subjectsError.message}`)

  const scoresMap: Record<string, number | null> = {}
  const subjectIds = (subjects ?? []).map((subject: MasterSheetSubject) => subject.id)

  if (subjectIds.length > 0 && studentIds.length > 0) {
    const { data: scores, error: scoresError } = await supabase
      .from("scores")
      .select("student_id, subject_id, total_score")
      .eq("term_id", termId)
      .in("student_id", studentIds)
      .in("subject_id", subjectIds)

    if (scoresError) throw new Error(`Could not load scores for this class and term: ${scoresError.message}`)

    for (const score of scores ?? []) {
      scoresMap[`${score.student_id}::${score.subject_id}`] = score.total_score
    }
  }

  return {
    subjects: subjects ?? [],
    scoresMap,
  }
}

