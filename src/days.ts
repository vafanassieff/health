import { DateTime, Effect, Option, String as Str, Record as Rec, Array as Arr } from 'effect'

// Days as YYYY-MM-DD strings, months as the first day of theirs

const midnight = (day: string) => DateTime.makeUnsafe(`${day}T00:00:00Z`)
const dayOf = (date: DateTime.Utc) => Str.slice(DateTime.formatIso(date), 0, 10)

export const addDays = (day: string, days: number) =>
  dayOf(DateTime.mapEpochMillis(midnight(day), (at) => at + days * 86_400_000))
export const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
export const earlierDay = (a: string, b: string) => (a < b ? a : b)

// A real day, YYYY-MM-DD: not 2026-02-30 (another day once parsed) nor 2026-13-01 (no date)
export const isDay = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/u.test(value) &&
  Option.exists(
    DateTime.make(`${value}T00:00:00Z`),
    (date) => DateTime.formatIsoDateUtc(date) === value
  )

// Today in Paris time, the user's days
export const parisToday = Effect.map(DateTime.now, (now) =>
  DateTime.makeZoned(now, { timeZone: 'Europe/Paris' }).pipe(
    Option.map(DateTime.formatIsoDate),
    Option.getOrElse(() => DateTime.formatIsoDate(now))
  )
)

// The instant (epoch ms) of a Paris wall time (HH:MM) on a day; a time the clocks skip moves later,
// a day that does not exist (02-30) is none
export const parisInstant = (day: string, clock: string) =>
  DateTime.makeZoned(
    {
      year: Number(Str.slice(day, 0, 4)),
      month: Number(Str.slice(day, 5, 7)),
      day: Number(Str.slice(day, 8, 10)),
      hour: Number(Str.slice(clock, 0, 2)),
      minute: Number(Str.slice(clock, 3, 5)),
    },
    { timeZone: 'Europe/Paris', adjustForTimeZone: true }
  ).pipe(
    Option.map(DateTime.toEpochMillis),
    Option.filter((at) => parisWall(at).day === day)
  )

const parisParts = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Paris',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

// An instant's day and wall clock (HH:MM) in Paris
export const parisWall = (at: number) => {
  const parts = Rec.fromEntries(
    Arr.map(parisParts.formatToParts(at), (part) => [part.type, part.value])
  )
  return {
    day: `${parts['year']}-${parts['month']}-${parts['day']}`,
    clock: `${parts['hour']}:${parts['minute']}`,
  }
}

// Minutes after midnight of an HH:MM
export const minuteOf = (clock: string) =>
  Number(Str.slice(clock, 0, 2)) * 60 + Number(Str.slice(clock, 3, 5))

export const monthOf = (day: string) => `${Str.slice(day, 0, 7)}-01`
const nextMonth = (month: string) => {
  const date = midnight(month)
  return dayOf(DateTime.setPartsUtc(date, { month: DateTime.getPartUtc(date, 'month') + 1 }))
}
export const monthEnd = (month: string) => addDays(nextMonth(month), -1)
// The first day of each month from `from`'s to `to`'s
export const months = (from: string, to: string) => {
  const all: Array<string> = []
  for (let month = monthOf(from); month <= to; month = nextMonth(month)) {
    all.push(month)
  }
  return all
}

// The Monday of the ISO week of `day`
export const mondayOf = (day: string) =>
  addDays(day, -((DateTime.getPartUtc(midnight(day), 'weekDay') + 6) % 7))

// Minutes from noon in Paris time, so that a bedtime before and after midnight sorts on one axis
// (00:30 is 750); null for no instant or an unreadable one
export const parisMinutesFromNoon = (iso: string | null): number | null => {
  if (iso === null) {
    return null
  }
  const at = Date.parse(iso)
  if (Number.isNaN(at)) {
    return null
  }
  return (minuteOf(parisWall(at).clock) - 720 + 1440) % 1440
}
