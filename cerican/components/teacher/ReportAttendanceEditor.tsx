"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import {
  resetReportAttendanceOverride,
  saveReportAttendanceOverride,
} from "@/lib/actions/report-attendance"

export interface ReportAttendanceStudent {
  id: string
  student_id_code: string | null
  full_name: string | null
  sourceDaysPresent: number
  reportDaysPresent: number
  hasOverride: boolean
  error?: string
}

export function ReportAttendanceEditor({
  classId,
  termId,
  students,
}: {
  classId: string
  termId: string
  students: ReportAttendanceStudent[]
}) {
  const router = useRouter()
  const [values, setValues] = useState<Record<string, string>>({})
  const [savingStudentId, setSavingStudentId] = useState<string | null>(null)
  const [messages, setMessages] = useState<Record<string, { error?: string; success?: string }>>({})

  useEffect(() => {
    setValues(Object.fromEntries(students.map(student => [
      student.id,
      String(student.reportDaysPresent),
    ])))
  }, [students])

  async function save(student: ReportAttendanceStudent) {
    const daysPresent = Number(values[student.id])
    if (!Number.isInteger(daysPresent) || daysPresent < 0 || daysPresent > 400) {
      setMessages(previous => ({
        ...previous,
        [student.id]: { error: "Enter a whole number from 0 to 400." },
      }))
      return
    }

    setSavingStudentId(student.id)
    setMessages(previous => ({ ...previous, [student.id]: {} }))
    const result = await saveReportAttendanceOverride({
      studentId: student.id,
      classId,
      termId,
      daysPresent,
    })
    setSavingStudentId(null)

    if (!result.success) {
      setMessages(previous => ({ ...previous, [student.id]: { error: result.error } }))
      return
    }

    setMessages(previous => ({
      ...previous,
      [student.id]: { success: "Report-card count saved. Original attendance records were not changed." },
    }))
    router.refresh()
  }

  async function reset(student: ReportAttendanceStudent) {
    setSavingStudentId(student.id)
    setMessages(previous => ({ ...previous, [student.id]: {} }))
    const result = await resetReportAttendanceOverride({
      studentId: student.id,
      classId,
      termId,
    })
    setSavingStudentId(null)

    if (!result.success) {
      setMessages(previous => ({ ...previous, [student.id]: { error: result.error } }))
      return
    }

    setMessages(previous => ({
      ...previous,
      [student.id]: { success: "Report card now uses the recorded attendance count." },
    }))
    router.refresh()
  }

  const setupError = students.find(student =>
    student.error?.toLowerCase().includes("report-only attendance adjustments")
  )?.error

  return (
    <section className="space-y-3 rounded-lg border border-border bg-white p-4">
      <div>
        <h2 className="font-semibold text-slate-900">Report-card attendance adjustments</h2>
        <p className="mt-1 text-sm text-slate-600">
          Correct the number of days present used on Mogaca report cards. This creates a separate Mogaca-only adjustment; it never edits the shared attendance or feeding records.
        </p>
      </div>

      {setupError && (
        <div role="alert" className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          {setupError}
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-left">
          <thead>
            <tr className="border-b border-border bg-background">
              <th className="px-3 py-2 text-xs font-semibold text-text-muted">Student</th>
              <th className="px-3 py-2 text-xs font-semibold text-text-muted">Recorded days present</th>
              <th className="px-3 py-2 text-xs font-semibold text-text-muted">Days for report card</th>
              <th className="px-3 py-2 text-xs font-semibold text-text-muted">Actions</th>
            </tr>
          </thead>
          <tbody>
            {students.map(student => {
              const message = messages[student.id]
              const saving = savingStudentId === student.id
              return (
                <tr key={student.id} className="border-b border-border last:border-0">
                  <td className="px-3 py-3">
                    <div className="font-medium text-slate-900">{student.full_name ?? "Unknown student"}</div>
                    <div className="text-xs text-text-muted">{student.student_id_code ?? ""}</div>
                  </td>
                  <td className="px-3 py-3 text-sm text-slate-600">{student.sourceDaysPresent}</td>
                  <td className="px-3 py-3">
                    <input
                      type="number"
                      min={0}
                      max={400}
                      step={1}
                      value={values[student.id] ?? ""}
                      onChange={event => setValues(previous => ({
                        ...previous,
                        [student.id]: event.target.value,
                      }))}
                      aria-label={`Days present on report card for ${student.full_name ?? "student"}`}
                      className="h-10 w-28 rounded-md border border-border px-3 text-sm"
                    />
                    {student.hasOverride && (
                      <span className="ml-2 inline-flex rounded-full bg-blue-50 px-2 py-1 text-[11px] font-medium text-blue-800">
                        Adjusted
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => save(student)}
                        className="rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {saving ? "Saving..." : "Save"}
                      </button>
                      {student.hasOverride && (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => reset(student)}
                          className="rounded-md border border-border px-3 py-2 text-xs font-semibold text-slate-700 disabled:opacity-50"
                        >
                          Use recorded count
                        </button>
                      )}
                    </div>
                    {message?.error && <p role="alert" className="mt-1 text-xs text-red-700">{message.error}</p>}
                    {message?.success && <p className="mt-1 text-xs text-emerald-700">{message.success}</p>}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}
