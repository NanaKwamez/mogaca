export function formatScore(value: number | string | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—"
  const number = Number(value)
  if (!Number.isFinite(number)) return "—"
  return String(Math.round((number + Number.EPSILON) * 100) / 100)
}

export function roundScore(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}
