export interface ScoresheetSubmissionStatus {
  subject_id: string
  status: string
}

export function getPendingSubjectSubmissions(
  subjectIds: string[],
  submissions: ScoresheetSubmissionStatus[]
): string[] {
  const submittedSubjectIds = new Set(
    submissions
      .filter(submission => submission.status === "SUBMITTED" || submission.status === "LOCKED")
      .map(submission => submission.subject_id)
  )

  return subjectIds.filter(subjectId => !submittedSubjectIds.has(subjectId))
}
