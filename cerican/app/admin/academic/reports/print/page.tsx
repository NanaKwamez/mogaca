import { redirect } from "next/navigation"
import { createServerClient } from "@/lib/supabase/server"
import { ReportCard, StudentReportData, SubjectScoreItem } from "@/components/admin/ReportCard"
import { PrintButton } from "@/components/ui/PrintButton"
import { generateScoreBasedRemarks, loadRemarkContext } from "@/lib/remarks/scoreRemark"
import { getBulkAttendanceSummaries, getSectionFromClass } from "@/lib/attendance/service"
import { getClassStudents, type ClassStudent } from "@/lib/students"
import { calculateAggregate } from "@/lib/scoring/aggregate"
import { roundScore } from "@/lib/scoring/format"
import Link from "next/link"

function ReportLoadError({ message }: { message: string }) {
  return (
    <div className="max-w-2xl mx-auto py-12 text-center bg-white border border-red-200 rounded-lg p-8">
      <h2 className="text-xl font-bold text-red-700 mb-2">Report data could not be loaded</h2>
      <p className="text-sm text-slate-700">{message}</p>
      <Link href="/admin/academic/reports" className="inline-block mt-4 text-sm text-primary font-medium underline">
        Return to Reports
      </Link>
    </div>
  )
}

export default async function PrintReportCardsPage({
  searchParams,
}: {
  searchParams: { class_id?: string; term_id?: string; student_id?: string }
}) {
  const { class_id, term_id, student_id } = searchParams
  const supabase = createServerClient()
  const { data: { session } } = await supabase.auth.getSession()
  if (!session) redirect("/login")

  const { data: ctx, error: contextError } = await supabase
    .from("school_current_context")
    .select("term_id, terms(id, term_number, academic_years(label))")
    .limit(1)
    .maybeSingle()
  if (contextError) {
    console.error("Could not load the current school term:", contextError.message)
    return <ReportLoadError message="The current term could not be loaded. Please check the school term settings." />
  }

  const selectedTermId = term_id ?? ctx?.term_id ?? ""
  if (!class_id || !selectedTermId) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center bg-white border border-border rounded-lg p-8">
        <h2 className="text-xl font-bold text-red-600 mb-2">Class and Term Required</h2>
        <p className="text-sm text-text-muted mb-4">Please select a class and term to generate report cards.</p>
        <Link href="/admin/academic/reports" className="text-sm text-primary font-medium underline">
          ← Go back to Report Readiness
        </Link>
      </div>
    )
  }

  // ── Parallel fetches ──────────────────────────────────────────────────────
  const [
    classResult,
    termResult,
    schoolResult,
    calendarResult,
  ] = await Promise.all([
    supabase.from("classes").select("id, name, sort_order").eq("id", class_id).single(),
    supabase.from("terms").select("id, term_number, total_school_days, vacation_date, reopening_date, academic_years(label)").eq("id", selectedTermId).single(),
    supabase.from("schools").select("name, motto, email, phone, address").limit(1).maybeSingle(),
    supabase.from("school_calendar").select("*").eq("term_id", selectedTermId)
  ])
  if (classResult.error || termResult.error) {
    const error = classResult.error ?? termResult.error
    console.error("Could not load report-card class or term:", error?.message)
    return <ReportLoadError message="The selected class or term could not be loaded. Please verify the selection and try again." />
  }
  if (schoolResult.error) console.error("Could not load school profile for report cards:", schoolResult.error.message)
  if (calendarResult.error) console.error("Could not load school calendar for report cards:", calendarResult.error.message)
  const classRow = classResult.data
  const termRow = termResult.data
  const schoolRow = schoolResult.error ? null : schoolResult.data
  const calendarRows = calendarResult.error ? [] : calendarResult.data
  if (!classRow || !termRow) {
    return <ReportLoadError message="The selected class or term no longer exists. Please choose another one." />
  }

  const className = classRow.name
  const termNumber = termRow.term_number ?? 1
  const academicYearLabel = (termRow as any).academic_years?.label ?? "2025/2026"
  const termName = `${academicYearLabel} · Term ${termNumber}`

  // Match calendar section specifically to this class (preschool, primary, jhs)
  const classSection = getSectionFromClass(className, classRow.sort_order)
  const calendar = calendarRows?.find((r: any) => r.section === classSection) || calendarRows?.[0] || null

  const vacationDateVal = calendar?.vacation_date || (termRow as any).vacation_date
  const reopeningDateVal = calendar?.reopening_date || (termRow as any).reopening_date

  const vacationDateStr = vacationDateVal
    ? new Date(vacationDateVal).toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })
    : null
  const reopeningDateStr = reopeningDateVal
    ? new Date(reopeningDateVal).toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" })
    : null

  // ── All Active Students in Class (Number on Roll is ALWAYS dynamic!) ──────
  let allClassStudents: ClassStudent[]
  try {
    allClassStudents = await getClassStudents(supabase, class_id)
  } catch (error) {
    console.error("Could not load report-card students:", error)
    return <ReportLoadError message="Students for this class could not be loaded. Please try again or contact an administrator." />
  }

  if (!allClassStudents || allClassStudents.length === 0) {
    return (
      <div className="max-w-2xl mx-auto py-12 text-center bg-white border border-border rounded-lg p-8">
        <h2 className="text-xl font-bold text-amber-700 mb-2">No Active Students Found</h2>
        <p className="text-sm text-text-muted mb-4">No active students were found for {className}.</p>
        <Link href="/admin/academic/reports" className="text-sm text-primary font-medium underline">
          ← Return to Reports
        </Link>
      </div>
    )
  }

  // Number on Roll accounts for every active student in the class dynamically
  const numberOnRoll = allClassStudents.length

  // Filter for display (mass print or individual report card)
  const displayStudents = student_id
    ? allClassStudents.filter(s => s.id === student_id)
    : allClassStudents

  // ── Subjects (with is_core flag) ──────────────────────────────────────────
  const { data: subjects, error: subjectsError } = await supabase
    .from("subjects")
    .select("id, name, code, display_order, is_core")
    .eq("class_id", class_id)
    .order("display_order")
  if (subjectsError) {
    console.error("Could not load report-card subjects:", subjectsError.message)
    return <ReportLoadError message="Subjects for this class could not be loaded. Please try again or contact an administrator." />
  }

  const subjectList = (subjects ?? []) as { id: string; name: string; code: string | null; display_order: number; is_core: boolean }[]
  const allStudentIds = allClassStudents.map(s => s.id)
  const subjectIds = subjectList.map(s => s.id)

  // ── Fetch Scores for ALL Class Students to compute true Class Rank & Average
  const scoresMap = new Map<string, any>()
  if (allStudentIds.length > 0 && subjectIds.length > 0) {
    const { data: scoreRows, error: scoresError } = await supabase
      .from("scores")
      .select("student_id, subject_id, class_score, exam_score, total_score, grade, position, subject_remark")
      .eq("term_id", selectedTermId)
      .in("student_id", allStudentIds)
      .in("subject_id", subjectIds)
    if (scoresError) {
      console.error("Could not load report-card scores:", scoresError.message)
      return <ReportLoadError message="Scores for this class and term could not be loaded. Please try again or contact an administrator." />
    }

    for (const sc of scoreRows ?? []) {
      scoresMap.set(`${sc.student_id}::${sc.subject_id}`, sc)
    }
  }

  // ── Attendance and remark data ────────────────────────────────────────────
  const attendanceSummaries = await getBulkAttendanceSummaries(
    allStudentIds,
    selectedTermId,
    class_id,
    className
  )
  const remarkContext = await loadRemarkContext(className)

  // ── Compute per-student totals and raw scores across entire class ──────────
  const studentTotals: { studentId: string; rawScore: number; count: number; avg: number }[] = []
  for (const stu of allClassStudents) {
    let rawSum = 0
    let cnt = 0
    for (const subj of subjectList) {
      const sc = scoresMap.get(`${stu.id}::${subj.id}`)
      if (sc && sc.total_score !== null && sc.total_score !== undefined) {
        rawSum += Number(sc.total_score)
        cnt++
      }
    }
    const avg = cnt > 0 ? roundScore(rawSum / cnt) : 0
    studentTotals.push({ studentId: stu.id, rawScore: rawSum, count: cnt, avg })
  }

  // ── Rank by raw score ─────────────────────────────────────────────────────
  const sortedForRank = [...studentTotals].sort((a, b) => b.rawScore - a.rawScore)
  const rankMap = new Map<string, number>()
  sortedForRank.forEach((item, index) => { rankMap.set(item.studentId, index + 1) })

  // ── Class average (mean of all students' averages) ────────────────────────
  const studentsWithScores = studentTotals.filter(t => t.count > 0)
  const classAverage = studentsWithScores.length > 0
    ? roundScore(studentsWithScores.reduce((s, t) => s + t.avg, 0) / studentsWithScores.length)
    : null

  // ── Build ReportData array with Dynamic Attendance & Remarks ──────────────
  const reportsData: StudentReportData[] = await Promise.all(
    displayStudents.map(async (stu) => {
      const totalStat = studentTotals.find(t => t.studentId === stu.id) ?? { rawScore: 0, count: 0, avg: 0 }
      const rank = rankMap.get(stu.id) ?? numberOnRoll

      const studentSubjects: SubjectScoreItem[] = subjectList.map(subj => {
        const sc = scoresMap.get(`${stu.id}::${subj.id}`)
        let cw: number | null = null
        let hw: number | null = null
        let ct: number | null = null
        if (sc?.subject_remark) {
          try {
            const meta = JSON.parse(sc.subject_remark)
            cw = meta.cw ?? null
            hw = meta.hw ?? null
            ct = meta.ct ?? null
          } catch (_) {}
        }
        return {
          subject_id: subj.id,
          subject_name: subj.name,
          subject_code: subj.code,
          is_core: subj.is_core,
          classwork_score: cw,
          homework_score: hw,
          classtest_score: ct,
          class_score: sc?.class_score ?? null,
          exam_score: sc?.exam_score ?? null,
          total_score: sc?.total_score ?? null,
          grade: sc?.grade ?? null,
          position: sc?.position ?? null,
        }
      })

      // Aggregate: core + best 2 electives
      const aggregate = calculateAggregate(studentSubjects, className).aggregate

      // Dynamic Attendance per student
      const attSummary = attendanceSummaries.get(stu.id)
      const presentDays = attSummary?.days_present ?? 0
      const totalDays = attSummary?.total_days ?? 0
      const attendancePct = attSummary?.pct ?? null

      // Dynamic Remark Engine matching score rules & templates
      const remarkDetails = generateScoreBasedRemarks(
        remarkContext,
        stu.id,
        stu.full_name ?? stu.first_name,
        stu.gender ?? "Other",
        studentSubjects.map(s => ({
          subject_name: s.subject_name,
          total_score: s.total_score ?? null,
          grade: s.grade ?? null,
        })),
        attendancePct,
        stu.division ?? null
      )
      const attendanceError = attSummary?.error
      const remarkStatus = remarkDetails.status === "READY" && !attendanceError
        ? "READY"
        : "PENDING_REVIEW"

      return {
        schoolName: schoolRow?.name ?? "MORNING GLORY ACADEMY",
        motto: schoolRow?.motto ?? "GOD IS OUR LIGHT",
        address: schoolRow?.address ?? "(SCC MEKOBE LANE)",
        officialNumbers: schoolRow?.phone ?? "0555551700 / 0244894340",
        student: {
          id: stu.id,
          student_id_code: stu.student_id_code ?? "",
          surname: stu.surname,
          first_name: stu.first_name,
          full_name: stu.full_name,
          gender: stu.gender ?? "",
          photo_url: (stu as any).photo_url || (stu as any).photo_url_new || null,
        },
        className,
        termName,
        termNumber,
        academicYearLabel,
        vacationDate: vacationDateStr ?? undefined,
        reopeningDate: reopeningDateStr ?? undefined,
        subjects: studentSubjects,
        totalAggregate: aggregate ?? "—",
        rawScore: totalStat.rawScore > 0 ? totalStat.rawScore : "—",
        overallAverage: totalStat.avg,
        classAverageScore: classAverage ?? "—",
        classRank: rank,
        totalStudentsInClass: numberOnRoll, // DYNAMIC NUMBER ON ROLL
        attendancePresent: presentDays,
        attendanceTotal: totalDays > 0 ? totalDays : "—",
        conduct: remarkDetails.conduct ?? undefined,
        topScoringSubject: remarkDetails.topScoringSubject ?? undefined,
        teacherRemark: remarkDetails.teacherRemark ?? undefined,
        headmasterRemark: remarkDetails.headmasterRemark ?? undefined,
        remarkStatus,
        remarkNote: attendanceError
          ? "Attendance could not be verified; review required."
          : remarkDetails.reason ?? undefined,
      }
    })
  )

  return (
    <div className="min-h-screen bg-slate-100 p-4 md:p-8 print:p-0 print:m-0 print:bg-white">
      {/* Scoped Portrait Print Rules */}
      <style dangerouslySetInnerHTML={{ __html: `
        @media print {
          @page {
            size: A4 portrait !important;
            margin: 6mm 6mm !important;
          }
          html, body {
            background: white !important;
            color: black !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .report-card-page {
            page-break-after: always !important;
            break-after: page !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            display: block !important;
            width: 100% !important;
            box-sizing: border-box !important;
            margin: 0 !important;
            padding: 0 !important;
          }
          .report-card-page:last-child {
            page-break-after: auto !important;
            break-after: auto !important;
          }
        }
      `}} />

      {/* Top Bar (Hidden on print) */}
      <div className="max-w-4xl mx-auto mb-6 flex items-center justify-between flex-wrap gap-4 print:hidden">
        <div>
          <Link href="/admin/academic/reports" className="text-sm text-primary hover:underline mb-1 inline-block">
            ← Back to Report Readiness
          </Link>
          <h1 className="text-2xl font-bold text-slate-900">
            {student_id && displayStudents.length === 1
              ? `Report Card: ${displayStudents[0].full_name}`
              : `Mass Print Report Cards — ${className}`}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            {reportsData.length} report card(s) generated for {termName}. Number on Roll: {numberOnRoll}.
          </p>
        </div>
        <PrintButton label={student_id && displayStudents.length === 1 ? "Print Report Card" : `Print All (${reportsData.length}) Report Cards`} />
      </div>

      {/* Render Stack of Report Cards */}
      <div className="space-y-8 print:space-y-0">
        {reportsData.map((data) => (
          <div key={data.student.id} className="report-card-page">
            <ReportCard data={data} />
          </div>
        ))}
      </div>
    </div>
  )
}
