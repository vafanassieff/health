import type { DrinkKind, Instant } from './caffeine/intake.ts'
import type { MealKind } from './meals/meal.ts'
import type { Effort, Equipment } from './strength/loads.ts'
import type { LogSource } from './strength/log.ts'

// The tables' rows, as the code holds them; their SQL is in migrations/app/ (a change is a new
// numbered file there, and its columns here). Every row is rebuilt from the raw files of data/ (see
// ingest.ts), so a column can always be added and filled by `pnpm ingest --rebuild`. Timestamps are
// ISO 8601 UTC text, local times YYYY-MM-DDTHH:MM:SS text, days YYYY-MM-DD (the watch's local day).
// Metres, seconds, m/s, bpm. A nullable column is `T | null`; one with a SQL default is optional
// (an INSERT may leave it out). node:sqlite binds no boolean and no object: a boolean column is
// stored 0/1 and a JSON column as its text, converted where they are written and read.

// A table's name and every column of its rows, for the INSERTs written from them (ingest.ts): the
// tables whose rows are bound as they are. raw_files and sync_runs are written by hand.
export interface Table<Row> {
  readonly name: string
  readonly columns: ReadonlyArray<keyof Row & string>
}

// `columns` names every column of Row: one left out, or unknown to it, does not compile
const table =
  <Row>() =>
  <const Columns extends ReadonlyArray<keyof Row & string>>(
    name: string,
    columns: Columns & (keyof Row extends Columns[number] ? unknown : never)
  ): Table<Row> => ({ name, columns })

// One per Garmin Connect activity, from its FIT file (fit.ts) and its Connect summary (connect.ts):
// either may be missing (a manual activity has no FIT file; an exported FIT file no summary)
export interface ActivityRow {
  // Garmin Connect's activity id
  readonly id: number
  readonly name: string | null
  // Connect's activity type (running, trail_running, cycling, lap_swimming…),
  // else the FIT file's sport
  readonly sport: string
  readonly fit_sport: string | null
  readonly fit_sub_sport: string | null
  readonly start_time: string
  readonly start_local: string
  readonly day: string
  readonly elapsed_s: number | null
  // Timer time (pauses excluded), Connect's moving duration when it has one
  readonly moving_s: number | null
  readonly distance_m: number | null
  readonly ascent_m: number | null
  readonly descent_m: number | null
  readonly avg_hr: number | null
  readonly max_hr: number | null
  readonly avg_speed: number | null
  readonly max_speed: number | null
  // Steps per minute on foot, revolutions per minute on a bike
  readonly avg_cadence: number | null
  readonly max_cadence: number | null
  readonly avg_power: number | null
  readonly max_power: number | null
  readonly norm_power: number | null
  // A run's stride, the watch's running dynamics (fit.ts's Stride): ms, cm, %, m
  readonly avg_ground_contact_ms: number | null
  readonly avg_vertical_oscillation_cm: number | null
  readonly avg_vertical_ratio_pct: number | null
  readonly avg_step_length_m: number | null
  readonly calories: number | null
  // Garmin's training load (EPOC), aerobic and anaerobic training effect (0-5)
  readonly training_load: number | null
  readonly aerobic_te: number | null
  readonly anaerobic_te: number | null
  readonly te_label: string | null
  readonly vo2max: number | null
  // The perceived effort and feel entered on the watch after the activity (0-10, 0-100)
  readonly rpe: number | null
  readonly feel: number | null
  // Seconds in each of the watch's HR zones; hr_zone_bounds is its JSON array of zone top
  // bounds [z0, z1, z2, z3, z4, z5] (z1 is from z0's top to z1's)
  readonly hr_z1_s: number | null
  readonly hr_z2_s: number | null
  readonly hr_z3_s: number | null
  readonly hr_z4_s: number | null
  readonly hr_z5_s: number | null
  readonly hr_zone_bounds: string | null
  // The structured workout the watch ran, if any (its name as in the calendar)
  readonly workout_name: string | null
  readonly gear: string | null
  readonly device: string | null
  readonly start_lat: number | null
  readonly start_lon: number | null
  // Google encoded polyline (precision 5) of the route simplified to ~5 m, for maps
  readonly polyline: string | null
  // Relative to data/
  readonly fit_file: string | null
  readonly summary_file: string | null
  // Now, by default
  readonly updated_at?: string
}

export const activities = table<ActivityRow>()('activities', [
  'id',
  'name',
  'sport',
  'fit_sport',
  'fit_sub_sport',
  'start_time',
  'start_local',
  'day',
  'elapsed_s',
  'moving_s',
  'distance_m',
  'ascent_m',
  'descent_m',
  'avg_hr',
  'max_hr',
  'avg_speed',
  'max_speed',
  'avg_cadence',
  'max_cadence',
  'avg_power',
  'max_power',
  'norm_power',
  'avg_ground_contact_ms',
  'avg_vertical_oscillation_cm',
  'avg_vertical_ratio_pct',
  'avg_step_length_m',
  'calories',
  'training_load',
  'aerobic_te',
  'anaerobic_te',
  'te_label',
  'vo2max',
  'rpe',
  'feel',
  'hr_z1_s',
  'hr_z2_s',
  'hr_z3_s',
  'hr_z4_s',
  'hr_z5_s',
  'hr_zone_bounds',
  'workout_name',
  'gear',
  'device',
  'start_lat',
  'start_lon',
  'polyline',
  'fit_file',
  'summary_file',
  'updated_at',
])

// The FIT file's laps, in order; they go with their activity (ON DELETE CASCADE)
export interface LapRow {
  readonly activity_id: number
  readonly idx: number
  readonly start_time: string
  readonly elapsed_s: number | null
  readonly moving_s: number | null
  readonly distance_m: number | null
  readonly avg_hr: number | null
  readonly max_hr: number | null
  readonly avg_speed: number | null
  readonly max_speed: number | null
  readonly avg_cadence: number | null
  readonly avg_power: number | null
  readonly avg_ground_contact_ms: number | null
  readonly avg_vertical_oscillation_cm: number | null
  readonly avg_vertical_ratio_pct: number | null
  readonly avg_step_length_m: number | null
  readonly ascent_m: number | null
  readonly descent_m: number | null
  // active, rest, warmup, cooldown, recovery…
  readonly intensity: string | null
  // manual, distance, time, position… (what closed the lap)
  readonly trigger: string | null
  // The workout step it ran (0-based), for a structured workout
  readonly workout_step: number | null
}

export const laps = table<LapRow>()('laps', [
  'activity_id',
  'idx',
  'start_time',
  'elapsed_s',
  'moving_s',
  'distance_m',
  'avg_hr',
  'max_hr',
  'avg_speed',
  'max_speed',
  'avg_cadence',
  'avg_power',
  'avg_ground_contact_ms',
  'avg_vertical_oscillation_cm',
  'avg_vertical_ratio_pct',
  'avg_step_length_m',
  'ascent_m',
  'descent_m',
  'intensity',
  'trigger',
  'workout_step',
])

// The FIT file's records, one per second at most (the last of a second wins): t is seconds since
// the activity's start. WITHOUT ROWID, the rows clustered by activity.
export interface SampleRow {
  readonly activity_id: number
  readonly t: number
  readonly lat: number | null
  readonly lon: number | null
  readonly alt: number | null
  readonly hr: number | null
  readonly speed: number | null
  readonly cadence: number | null
  readonly power: number | null
  readonly distance: number | null
  readonly ground_contact_ms: number | null
  readonly vertical_oscillation_cm: number | null
  readonly vertical_ratio_pct: number | null
  readonly step_length_m: number | null
}

export const samples = table<SampleRow>()('samples', [
  'activity_id',
  't',
  'lat',
  'lon',
  'alt',
  'hr',
  'speed',
  'cadence',
  'power',
  'distance',
  'ground_contact_ms',
  'vertical_oscillation_cm',
  'vertical_ratio_pct',
  'step_length_m',
])

// A strength session's active sets, in order (see strength/sets.ts): Garmin Connect's exercise
// sets when the sync fetched them (connect/strength/YYYY/<id>.json, what the user corrected in
// Connect), else the FIT file's set messages
export interface StrengthSetRow {
  readonly activity_id: number
  readonly idx: number
  readonly start_time: string | null
  // Garmin's catalog keys (exercises.json: LUNGE, DUMBBELL_BULGARIAN_SPLIT_SQUAT); null when the
  // watch did not know the exercise
  readonly category: string | null
  readonly exercise_name: string | null
  readonly reps: number | null
  readonly weight_kg: number | null
  readonly duration_s: number | null
  // connect or fit
  readonly source: string
}

export const strengthSets = table<StrengthSetRow>()('strength_sets', [
  'activity_id',
  'idx',
  'start_time',
  'category',
  'exercise_name',
  'reps',
  'weight_kg',
  'duration_s',
  'source',
])

// The sets of the sessions done in the web app's session player, one file per session in
// data/strength/log/ (see strength/log.ts); rebuilt whenever one of them changes or goes
export interface StrengthLogRow {
  // The instant the session started, its key
  readonly session_time: Instant
  readonly idx: number
  // Its day in Paris
  readonly day: string
  readonly finished: string
  // program (the programme's session A, B…) or home (a home session: chaise-jambes…)
  readonly source: LogSource
  readonly session: string
  readonly title: string
  // The exercise's id (the programme's or the home session's) and its French name
  readonly exercise: string
  readonly name: string
  readonly set_no: number
  // left, right or null
  readonly side: 'left' | 'right' | null
  readonly reps: number | null
  // Each hand's for dumbbells
  readonly weight_kg: number | null
  readonly seconds: number | null
  // easy (3 reps or more left), right (1-2), hard (none)
  readonly effort: Effort | null
  readonly target_reps: number | null
  readonly target_seconds: number | null
  readonly target_kg: number | null
  readonly equipment: Equipment
}

export const strengthLog = table<StrengthLogRow>()('strength_log', [
  'session_time',
  'idx',
  'day',
  'finished',
  'source',
  'session',
  'title',
  'exercise',
  'name',
  'set_no',
  'side',
  'reps',
  'weight_kg',
  'seconds',
  'effort',
  'target_reps',
  'target_seconds',
  'target_kg',
  'equipment',
])

// One per day, from Garmin Connect's daily files (and the export's): the sleep is the night ending
// that morning, as in Garmin Connect
export interface DailyRow {
  readonly day: string
  readonly sleep_start: string | null
  readonly sleep_end: string | null
  readonly sleep_s: number | null
  readonly deep_s: number | null
  readonly light_s: number | null
  readonly rem_s: number | null
  readonly awake_s: number | null
  readonly nap_s: number | null
  readonly sleep_score: number | null
  // Overnight HRV (ms, rMSSD), its 7-day average, Garmin's status and baseline band
  readonly hrv: number | null
  readonly hrv_weekly: number | null
  readonly hrv_status: string | null
  readonly hrv_baseline_low: number | null
  readonly hrv_baseline_high: number | null
  readonly resting_hr: number | null
  readonly min_hr: number | null
  readonly max_hr: number | null
  readonly body_battery_high: number | null
  readonly body_battery_low: number | null
  readonly body_battery_wake: number | null
  readonly body_battery_charged: number | null
  readonly body_battery_drained: number | null
  readonly steps: number | null
  readonly distance_m: number | null
  readonly active_kcal: number | null
  readonly total_kcal: number | null
  readonly stress_avg: number | null
  readonly stress_max: number | null
  readonly intensity_moderate_min: number | null
  readonly intensity_vigorous_min: number | null
  readonly respiration_avg: number | null
  readonly spo2_avg: number | null
  // The morning's training readiness (after waking, else the day's first)
  readonly readiness: number | null
  readonly readiness_level: string | null
  readonly readiness_feedback: string | null
  // Garmin's recovery time left, in hours
  readonly recovery_time_h: number | null
  readonly acute_load: number | null
  readonly chronic_load: number | null
  readonly training_status: string | null
  // Measured that day only (null on the other days)
  readonly vo2max: number | null
  readonly vo2max_cycling: number | null
  // Garmin's race predictions (seconds)
  readonly race_5k_s: number | null
  readonly race_10k_s: number | null
  readonly race_half_s: number | null
  readonly race_marathon_s: number | null
  // Now, by default
  readonly updated_at?: string
}

export const daily = table<DailyRow>()('daily', [
  'day',
  'sleep_start',
  'sleep_end',
  'sleep_s',
  'deep_s',
  'light_s',
  'rem_s',
  'awake_s',
  'nap_s',
  'sleep_score',
  'hrv',
  'hrv_weekly',
  'hrv_status',
  'hrv_baseline_low',
  'hrv_baseline_high',
  'resting_hr',
  'min_hr',
  'max_hr',
  'body_battery_high',
  'body_battery_low',
  'body_battery_wake',
  'body_battery_charged',
  'body_battery_drained',
  'steps',
  'distance_m',
  'active_kcal',
  'total_kcal',
  'stress_avg',
  'stress_max',
  'intensity_moderate_min',
  'intensity_vigorous_min',
  'respiration_avg',
  'spo2_avg',
  'readiness',
  'readiness_level',
  'readiness_feedback',
  'recovery_time_h',
  'acute_load',
  'chronic_load',
  'training_status',
  'vo2max',
  'vo2max_cycling',
  'race_5k_s',
  'race_10k_s',
  'race_half_s',
  'race_marathon_s',
  'updated_at',
])

// Weigh-ins (a body composition scale or entered by hand)
export interface BodyRow {
  readonly time: string
  readonly day: string
  readonly weight_kg: number | null
  readonly bmi: number | null
  readonly body_fat_pct: number | null
  readonly body_water_pct: number | null
  readonly muscle_mass_kg: number | null
  readonly bone_mass_kg: number | null
  readonly visceral_fat: number | null
  readonly source: string | null
}

export const body = table<BodyRow>()('body', [
  'time',
  'day',
  'weight_kg',
  'bmi',
  'body_fat_pct',
  'body_water_pct',
  'muscle_mass_kg',
  'bone_mass_kg',
  'visceral_fat',
  'source',
])

// The Garmin calendar's scheduled workouts
export interface PlannedWorkoutRow {
  // The calendar item's id
  readonly id: number
  readonly day: string
  readonly workout_id: number | null
  readonly name: string
  readonly sport: string | null
  readonly description: string | null
  readonly estimated_duration_s: number | null
  readonly estimated_distance_m: number | null
  // One line per step, readable (see connect.ts)
  readonly steps: string | null
}

export const plannedWorkouts = table<PlannedWorkoutRow>()('planned_workouts', [
  'id',
  'day',
  'workout_id',
  'name',
  'sport',
  'description',
  'estimated_duration_s',
  'estimated_distance_m',
  'steps',
])

// The user's notes (the MCP's log_note, the body map's form), one file each in data/journal/ (see
// journal/note.ts); rebuilt whenever one of them changes or goes
export interface JournalRow {
  // The instant it was written
  readonly time: string
  // The day it is about
  readonly day: string
  readonly text: string
  // The pain pinned on the body map, its JSON text (journal/note.ts's NoteBody); NULL for a note
  readonly body: string | null
}

export const journal = table<JournalRow>()('journal', ['time', 'day', 'text', 'body'])

// The caffeine the user drank (the MCP's log_caffeine, the Café card), one file each in
// data/caffeine/ (see caffeine/intake.ts); rebuilt whenever one of them changes or goes
export interface CaffeineRow {
  // The instant it was drunk
  readonly time: Instant
  // Its day in Paris
  readonly day: string
  readonly kind: DrinkKind
  readonly mg: number
  readonly note: string | null
}

export const caffeine = table<CaffeineRow>()('caffeine', ['time', 'day', 'kind', 'mg', 'note'])

// When the user ate (the MCP's log_meal, the /sleep page's card), one file each in data/meals/ (see
// meals/meal.ts); rebuilt whenever one of them changes or goes
export interface MealRow {
  // The instant eaten
  readonly time: Instant
  // Its day in Paris
  readonly day: string
  readonly kind: MealKind
  readonly note: string | null
}

export const meals = table<MealRow>()('meals', ['time', 'day', 'kind', 'note'])

// Every file of data/ ingested: one whose size and mtime have not changed is not read again
export interface RawFileRow {
  readonly path: string
  readonly size: number
  readonly mtime_ms: number
  // Now, by default
  readonly ingested_at?: string
  // Why it could not be ingested (it is tried again once it changes)
  readonly error: string | null
}

// Every sync with Garmin Connect (see garmin/sync.ts): when, as whom, from which day, what it wrote
// and what failed. logged_out: Garmin refused the session, someone has to log in again. As read
// back: its id is SQLite's (AUTOINCREMENT), the booleans stored 0/1.
export interface SyncRunRow {
  readonly id: number
  readonly started_at: string
  readonly finished_at: string | null
  // null while it runs
  readonly ok: boolean | null
  // false, by default
  readonly logged_out: boolean
  readonly account: string | null
  readonly since: string | null
  readonly files_written: number | null
  // JSON: the calls that failed without stopping the sync, 20 at most
  readonly warnings: string | null
  readonly error: string | null
}

// Two views for the MCP's SQL (migrations/app/: 0001_init.sql, activity_summary redone in
// 0009_running_dynamics.sql): activity_summary, one row per activity in the units Garmin Connect
// shows, and weekly, per ISO week (week = its Monday) and sport
