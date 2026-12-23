// How the pages write numbers, durations, paces, days and sports (French, Paris time)
import { DateTime, Option, String as Str } from 'effect'

// The thousands separator is a narrow no-break space in every ICU we know of, but not in all of
// them: one character for all, so that the server's HTML and the browser's render agree
export const fmt = (value: number | null | undefined, digits = 0) =>
  value === null || value === undefined
    ? '–'
    : Str.replaceAll(
        value.toLocaleString('fr-FR', { maximumFractionDigits: digits }),
        /[\u00A0\u202F]/gu,
        '\u202F'
      )

// A count and its word, with an s past one
export const plural = (count: number, word: string) =>
  `${fmt(count)} ${word}${count > 1 ? 's' : ''}`

// 2 h 05, from seconds
export const hours = (seconds: number | null | undefined) => {
  if (seconds === null || seconds === undefined) {
    return '–'
  }
  const minutes = Math.round(seconds / 60)
  return `${Math.floor(minutes / 60)} h ${Str.padStart(String(minutes % 60), 2, '0')}`
}

// 1:02:05 or 42:05, from seconds
export const duration = (seconds: number | null | undefined) => {
  if (seconds === null || seconds === undefined) {
    return '–'
  }
  const whole = Math.round(seconds)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = Str.padStart(String(whole % 60), 2, '0')
  return h > 0 ? `${h}:${Str.padStart(String(m), 2, '0')}:${s}` : `${m}:${s}`
}

// 5:12, from seconds per km
export const pace = (seconds: number | null | undefined) =>
  seconds === null || seconds === undefined || seconds <= 0 ? '–' : duration(seconds)

// 23:40, from minutes from noon (see days.ts parisMinutesFromNoon)
export const clock = (minutes: number) => {
  const wrapped = (((Math.round(minutes) + 720) % 1440) + 1440) % 1440
  return `${Str.padStart(String(Math.floor(wrapped / 60)), 2, '0')}:${Str.padStart(String(wrapped % 60), 2, '0')}`
}

// A day written in French; one that is no date reads "Invalid Date", as a Date's own writing does
const written = (options: Intl.DateTimeFormatOptions) => {
  const format = DateTime.formatIntl(
    new Intl.DateTimeFormat('fr-FR', { ...options, timeZone: 'UTC' })
  )
  return (day: string) =>
    Option.match(DateTime.make(`${day}T12:00:00Z`), {
      onNone: () => 'Invalid Date',
      onSome: format,
    })
}

// mar. 28 oct.
export const dayLabel = written({ weekday: 'short', day: 'numeric', month: 'short' })

// mardi 28 octobre
export const longDay = written({ weekday: 'long', day: 'numeric', month: 'long' })

// 28/10/2026
export const numericDay = written({})

// A stored local time (YYYY-MM-DDTHH:MM:SS) as 08:47
export const localTime = (local: string) => Str.slice(local, 11, 16)

const SPORTS: Record<string, string> = {
  running: 'Course à pied',
  trail_running: 'Trail',
  treadmill_running: 'Tapis',
  track_running: 'Piste',
  cycling: 'Vélo',
  road_biking: 'Vélo route',
  mountain_biking: 'VTT',
  gravel_cycling: 'Gravel',
  indoor_cycling: 'Home trainer',
  strength_training: 'Renfo',
  hiking: 'Rando',
  walking: 'Marche',
  indoor_climbing: 'Escalade',
  bouldering: 'Bloc',
  lap_swimming: 'Natation',
  open_water_swimming: 'Eau libre',
  yoga: 'Yoga',
}
export const sport = (key: string) => SPORTS[key] ?? Str.replaceAll(key, '_', ' ')

// Garmin's HRV status in words, agreeing with « statut »; a dash for none or an unknown one
const HRV_STATUS: Record<string, string> = {
  BALANCED: 'équilibré',
  UNBALANCED: 'déséquilibré',
  LOW: 'bas',
  POOR: 'faible',
}
export const hrvStatus = (code: string | null | undefined): string => {
  const word = HRV_STATUS[code ?? '']
  return word === undefined ? '–' : `statut ${word}`
}
