import { Schema } from 'effect'

// The app's look and its optional parts, as the settings hold them (see settings.ts) and as the
// pages and the API read them. Everything beyond the Garmin core (activities, runs, sleep, the
// watch's workouts) is optional and off until asked for.

// The looks: `classic` (the app's own: light and dark, the system's typeface) and `paper` (ink on
// paper: a serif for headings, hairlines, square corners)
export const THEMES = ['classic', 'paper'] as const
export const Theme = Schema.Literals(THEMES)
export type Theme = typeof Theme.Type
export const DEFAULT_THEME: Theme = 'classic'

// The optional parts, each with its pages and its MCP tools (see api/public.ts's `feature`):
// - today: the home page opens on the day (the night's verdict, the planned session, energy)
// - journal: the user's notes (log_note), listed on the home page
// - body: the 3D body map to pin a pain on (/body, body_history)
// - sleep: the analysis of the nights and the meal log (sleep_insights, log_meal)
// - caffeine: the caffeine tracker (/cafe)
// - races: the target races, their courses in 3D and their pacing (/races), courses on the watch
// - nutrition: the nutrition plan, the weight trend and the supplements (/nutrition)
// - strength: the strength programme, its session player and logbook (/renfo)
export const FEATURES = [
  'today',
  'journal',
  'body',
  'sleep',
  'caffeine',
  'races',
  'nutrition',
  'strength',
] as const
export const Feature = Schema.Literals(FEATURES)
export type Feature = typeof Feature.Type

export const SettingsJson = Schema.Struct({
  theme: Theme,
  features: Schema.Array(Feature),
})
export type SettingsJson = typeof SettingsJson.Type

// HEALTH_FEATURES: `all`, or the features' names separated by commas
export const parseFeatures = (text: string): ReadonlyArray<Feature> => {
  const asked = text
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '')
  return asked.includes('all') ? FEATURES : FEATURES.filter((feature) => asked.includes(feature))
}
