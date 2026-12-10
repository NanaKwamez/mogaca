export interface ExistingStudentReport {
  student_id: string | null
  term_id: string | null
}

export interface StudentReportSeed {
  student_id: string
  term_id: string
  class_id: string
  status: "DRAFT"
}

export function buildMissingStudentReportSeeds(
  studentIds: string[],
  existingReports: ExistingStudentReport[],
  classId: string,
  termId: string
): StudentReportSeed[] {
  const existingStudentIds = new Set(
    existingReports
      .filter(report => report.term_id === termId && report.student_id)
      .map(report => report.student_id)
  )

  return studentIds
    .filter(studentId => !existingStudentIds.has(studentId))
    .map(student_id => ({
      student_id,
      term_id: termId,
      class_id: classId,
      status: "DRAFT",
    }))
}
