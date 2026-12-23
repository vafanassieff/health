import { Array as Arr, Record as Rec } from 'effect'

import { DRINK_KINDS, DRINKS } from '../caffeine/intake.ts'
import {
  BEDTIME_LEFT_MG,
  DAY_LIMIT_MG,
  DEFAULT_BEDTIME_MIN,
  DOSE_LIMIT_MG,
  HALF_LIFE_H,
  RULE_HOURS,
  SHORT_NIGHT_H,
  SHORT_NIGHT_INTAKES,
  SHORT_SLEEP_EXTRA_KCAL,
  STANDARD_COFFEE_MG,
} from '../caffeine/kinetics.ts'
import { HIGH_MG, MIN_NIGHTS } from '../caffeine/sleep.ts'
import type { Feature } from '../features.ts'
import { clock } from '../format.ts'
import {
  EASY_SWAP_MIN,
  MOVE_WITHIN_DAYS,
  PAIN_CAP,
  PAIN_DAYS,
  PAIN_STOP,
} from '../morning/decision.ts'
import { KCAL_TOLERANCE, SCALE } from '../nutrition/ideas.ts'
import { CAUTIONS, UPPER_LIMITS } from '../nutrition/supplements.ts'
import { MAX_ROWS } from '../reader.ts'

// The MCP's long reference texts, sent once on demand by the guide tool rather than in every
// tool's description (each description stays short: when to use it, its inputs, its answer's top
// keys). A topic is a domain's model, then what each of its tools does in full. Like the tools, a
// text follows the optional parts of the app (see features.ts): a piece of an optional part is
// there only while that part is on, and a topic left without a piece is neither listed nor
// answered.

export const SYNC_NOW_TIMEOUT_S = 120
export const SYNC_NOW_MAX_S = 300

// A piece of a topic's text: for every install, or while one of the parts `on` is on
interface Piece {
  readonly text: string
  readonly on?: ReadonlyArray<Feature>
}

const always = (text: string): Piece => ({ text })
const within = (on: ReadonlyArray<Feature>, text: string): Piece => ({ text, on })

const shown = (on: ReadonlyArray<Feature>) => (piece: Piece) =>
  piece.on === undefined || Arr.some(piece.on, (part) => on.includes(part))

// What each write does, the data model's first line: one clause a part
const WRITES: ReadonlyArray<Piece> = [
  always(
    'the workout tools (create_workout, schedule_workout, move_workout, unschedule_workout, delete_workout) write to the Garmin calendar and refresh planned_workouts right after'
  ),
  within(
    ['races'],
    'create_course puts a private course (a route to follow) from a GPX of data/ on Garmin Connect and sends it to the watch, delete_course removes one'
  ),
  within(
    ['journal'],
    "log_note adds a note to the user's journal and delete_note removes one logged by mistake"
  ),
  within(
    ['today'],
    'set_status records a status period (ill, injured, travel, holiday) and delete_status removes one'
  ),
  within(
    ['caffeine'],
    'log_caffeine logs a drink with caffeine and delete_caffeine removes one logged by mistake'
  ),
  within(
    ['sleep'],
    'log_meal logs when the user ate and delete_meal removes a meal logged by mistake'
  ),
  within(['body'], "body_history reads the pains pinned on the web app's 3D body map"),
  within(['races'], "add_race and plan_race write the user's target races and their plans"),
  within(['nutrition'], 'set_nutrition_plan writes the nutrition plan agreed with the user'),
  within(['nutrition'], 'set_supplements writes the supplements the user takes'),
  within(
    ['strength'],
    "set_strength_program writes the strength programme, schedule_strength places a week's strength sessions and pushes them to the Garmin calendar"
  ),
  within(
    ['sleep'],
    "sleep_insights analyses the nights (bedtime and duration against recovery, the window they point to, tonight's advice)"
  ),
]

const writesOn = (on: ReadonlyArray<Feature>) =>
  Arr.join(
    Arr.map(Arr.filter(WRITES, shown(on)), (piece) => piece.text),
    '; '
  )

// The data model, its first line apart (it depends on the parts on)
const DATA_MODEL: ReadonlyArray<Piece> = [
  always(`
Conventions: timestamps ISO 8601 UTC text, start_local local wall time, day YYYY-MM-DD (local). Metres, seconds, m/s, bpm, kg. Cadence is steps/min on foot, rpm on a bike.
A run's stride (Garmin's running dynamics, measured by the watch at the wrist; NULL off a run, and on its seconds walked or stopped): ground_contact_ms (milliseconds a foot stays on the ground), vertical_oscillation_cm (the bounce of each step), vertical_ratio_pct (the bounce over the step's length, in %: lower wastes less) and step_length_m (one step, left to right; cadence × step_length_m = metres per minute). All four follow the speed: faster means a shorter contact and a longer step, so compare two runs, or the start and the end of one, at the same pace only. A wrist estimate: read the trend over several runs, not a single value.
Tables and views:
- activities: one row per Garmin Connect activity (id = its activity id). sport (Connect's type: running, trail_running, cycling, lap_swimming, hiking, strength_training…), name, start_time, start_local, day, elapsed_s, moving_s, distance_m, ascent_m, descent_m, avg_hr, max_hr, avg_speed, max_speed, avg_cadence, max_cadence, avg_power, max_power, norm_power, avg_ground_contact_ms, avg_vertical_oscillation_cm, avg_vertical_ratio_pct, avg_step_length_m (the stride), calories, training_load (Garmin's EPOC load), aerobic_te / anaerobic_te (training effect 0-5), te_label (TEMPO, BASE…), vo2max, rpe (0-10) and feel (0-100) entered after it, hr_z1_s…hr_z5_s (seconds in the watch's HR zones), hr_zone_bounds (JSON: the zones' top bounds [z0, z1…z5]), workout_name (the structured workout run, as in planned_workouts.name), gear, device, start_lat/start_lon, polyline (Google encoded, precision 5).
- activity_summary (view): the same in Connect's units: distance_km, moving_min, pace_min_km (m:ss, on foot), speed_kmh, cadence, the stride without its avg_ (ground_contact_ms, vertical_oscillation_cm, vertical_ratio_pct, step_length_m), z1_min…z5_min. Use it to list activities.
- laps: activity_id, idx (0-based), start_time, elapsed_s, moving_s, distance_m, avg_hr, max_hr, avg_speed, max_speed, avg_cadence, avg_power, avg_ground_contact_ms, avg_vertical_oscillation_cm, avg_vertical_ratio_pct, avg_step_length_m, ascent_m, descent_m, intensity (active, rest, warmup, cooldown), trigger (manual, distance…), workout_step.
- samples: per second: activity_id, t (seconds from start), lat, lon, alt, hr, speed, cadence, power, distance (cumulative m), ground_contact_ms, vertical_oscillation_cm, vertical_ratio_pct, step_length_m. Large: always filter by activity_id.
- daily: one row per day. Sleep is the night ending that morning: sleep_start, sleep_end, sleep_s, deep_s, light_s, rem_s, awake_s, nap_s, sleep_score; hrv (overnight average, ms), hrv_weekly, hrv_status (BALANCED, UNBALANCED, LOW…), hrv_baseline_low/high; resting_hr, min_hr, max_hr; body_battery_high/low/wake/charged/drained; steps, distance_m, active_kcal, total_kcal; stress_avg, stress_max; intensity_moderate_min, intensity_vigorous_min; respiration_avg, spo2_avg; readiness (the morning's training readiness 0-100), readiness_level, readiness_feedback, recovery_time_h (Garmin's recovery time left, hours), acute_load (Garmin's 7-day acute load); chronic_load, training_status; vo2max / vo2max_cycling (only on days measured); race_5k_s, race_10k_s, race_half_s, race_marathon_s (Garmin's predictions).
- weekly (view): per ISO week (week = Monday) and sport: activities, distance_km, moving_h, ascent_m, training_load, longest_km, z4_z5_min.
- body: weigh-ins: time, day, weight_kg, bmi, body_fat_pct, body_water_pct, muscle_mass_kg, bone_mass_kg, visceral_fat, source ('WITHINGS' for the Withings scale, synced on its own every hour; else Garmin's source type, e.g. INDEX_SCALE, MANUAL).
- planned_workouts: the Garmin calendar's scheduled workouts: id (the calendar entry: unschedule_workout's schedule_id), day, workout_id (the library's workout: schedule_workout, delete_workout), name, sport, description, estimated_duration_s, estimated_distance_m, steps (one readable line per step: "interval 3:00 HR 165-172", "5× [...]").`),
  within(['journal', 'body'], `\n- journal: the user's notes`),
  within(['journal'], ' (log_note; journal lists them, delete_note removes a mistake)'),
  within(
    ['journal', 'body'],
    ": time (the instant written, its key), day (the day it is about), text, body (JSON, NULL unless the note is a pain pinned on the body map: structure (the anatomy model's id, e.g. vastus_lateralis_r), side, point [x, y, z] (metres on the model, Y up, origin between the feet, right side at -x), pain 0-10, kind, when (array), since; read it with json_extract(body, '$.pain')"
  ),
  within(['body'], ', body_history names the structures'),
  within(['journal', 'body'], '); one file each in data/journal/.'),
  within(
    ['caffeine'],
    `\n- caffeine: what the user drank (log_caffeine; delete_caffeine removes a mistake): time (the instant drunk, its key), day (Paris), kind (${Arr.join(DRINK_KINDS, ', ')}), mg, note; one file each in data/caffeine/. caffeine_today and caffeine_vs_sleep estimate what is left in the body.`
  ),
  within(
    ['sleep'],
    "\n- meals: when the user ate (log_meal; delete_meal removes a mistake): time (the instant eaten, its key), day (Paris), kind (breakfast, lunch, snack, dinner), note; one file each in data/meals/. sleep_insights' dinner reads it."
  ),
  within(
    ['today'],
    '\n- the status periods are not in SQL: status (one file each in data/status/; morning_check reads them).'
  ),
  within(
    ['races'],
    '\n- races are not in SQL: list_races, get_race (files in data/races/: <slug>.gpx, <slug>.json, <slug>.plan.json).'
  ),
  within(
    ['nutrition'],
    "\n- the nutrition plan is not in SQL: nutrition_plan, and nutrition_today for a day's target and the weight trend against it (file data/nutrition/plan.json)."
  ),
  always(
    "\n- strength_sets: a strength session's active sets, in order: activity_id (activities.sport = 'strength_training'), idx, start_time, category and exercise_name (Garmin's catalog keys, find_exercises: LUNGE / DUMBBELL_BULGARIAN_SPLIT_SQUAT; NULL when the watch did not know it), reps, weight_kg, duration_s, source ('connect': Garmin Connect's exercise sets, as corrected there; else 'fit': the watch's)."
  ),
  within(['strength'], ' strength_history aggregates them.'),
  within(
    ['strength'],
    "\n- strength_log: the sets of the strength sessions the user followed in the web app's session player (/renfo/seance), one file per session in data/strength/log/: session_time (the instant it started; with idx, the key), day (Paris), finished, source ('program': the programme's session A, B…; 'home': a home session with a chair, e.g. chaise-jambes), session, title, exercise (the programme exercise's id, its home variant's with _maison, or the home exercise's id), name, set_no, side (left, right or NULL), reps, weight_kg (each hand's for dumbbells), seconds (a hold), effort (easy: 3 reps or more left, right: 1-2, hard: none), target_reps, target_seconds, target_kg (what the app advised), equipment (barbell, dumbbell, kettlebell, machine, cable, backpack, ankle_weight, band, bodyweight). strength_history merges it with the watch's sets.\n- the strength programme is not in SQL: strength_program (file data/strength/program.json); nor the machines' settings (data/strength/machines.json: per exercise a note and its load step)."
  ),
  within(
    ['nutrition'],
    "\n- the supplements are not in SQL: supplements (file data/nutrition/supplements.json); nutrition_today says what to take on a day and each nutrient's daily average against its upper limit."
  ),
  always(`
- raw_files: the source files ingested (path, error).
- sync_runs: each sync with Garmin Connect: started_at, finished_at, ok, logged_out, account, since, files_written, warnings (JSON), error.

SQLite tips:
- Runs of the last 30 days: SELECT * FROM activity_summary WHERE sport LIKE '%running%' AND day >= date('now', '-30 days') ORDER BY day DESC
- Weekly running km: SELECT week, distance_km FROM weekly WHERE sport = 'running' ORDER BY week DESC
- One run's km at a glance: SELECT CAST(distance / 1000 AS INT) AS km, min(t), max(t), avg(hr) FROM samples WHERE activity_id = ? GROUP BY 1
- Pace from a speed: 1000 / speed seconds per km. Dates: date(), strftime('%Y-%W', day), julianday().
- One statement per call. Results are capped at ${MAX_ROWS} rows: aggregate instead of listing samples.`),
]

const dataModelOn = (on: ReadonlyArray<Feature>): ReadonlyArray<Piece> => [
  always(
    `Data: the user's Garmin history (watch, scale): every activity from its FIT file (laps, per-second samples) and Garmin Connect's summary, plus daily wellness (sleep, HRV, resting HR, body battery, readiness), weigh-ins and the Garmin calendar's planned workouts. Synced from Garmin Connect every hour (sync_status tells when; sync_now syncs at once and waits for it). The SQL is read-only; ${writesOn(on)}.`
  ),
  ...DATA_MODEL,
]

const SLEEP = `sleep_insights: what the user's own nights say about sleep, descriptive (associated with, not caused by): over the last nights (days: 30, 90, 365 or all, default 90) the nights by sleep onset (before 23:30, hour by hour to 02:30, after) and by duration (under 6 h, half-hours to 8 h, 8 h and more), each with its count and, from 5 nights, the mean and t-based 95 % interval of sleep score, HRV, resting HR, body battery at wake and the morning's readiness ('few' under 5: draw nothing from it).
The plan: the plateau (the shortest duration bucket from which no bucket up to the best scores more than 3 points higher), the wake time anchored on the median of the weekday mornings, the bedtime (asleep by: wake − plateau sleep − median time awake, never past the end of the best bedtime bucket; Garmin measures no sleep latency) with a French sentence giving its numbers, the 7-night debt against the plateau sleep, and tonight's target (30 min earlier on a debt of 2 h, a night 1 h short, or a quality or long day planned tomorrow). The plan's meal_timing, from tonight's target: dinner_by (bedtime − 2 h, a common advice for digestion and reflux on modest evidence), breakfast_from (dinner_by + 12 h without eating, a convention rather than a proven threshold), light_from/light_to (10-20 min outside in daylight in the hour after the planned wake time: morning light advances the body clock, most useful to a late sleeper), each with a French sentence.
Dinner (from the meals log_meal writes): nights, each night with a logged dinner (its last dinner in the 12 h before sleep_start; a meal between sleep onset and waking counts for nothing) with gap_s (that dinner → sleep_start) and fast_s (the last meal before sleep onset, that dinner or a later snack → the first meal in the 12 h after sleep_end; null when either is not logged), its sleep score, HRV and resting HR; gap, those nights by gap_s (under 2 h, 2 h to 3 h, 3 h and more) with the same count, means and 'few' rule as the other buckets.
Regularity: the SD of bedtimes and wake times, social jetlag (Friday and Saturday nights' mid-sleep minus the others'), each evening of the week.
Tags (nights): journal notes about supplements or alcohol (source 'journal', with time and text) with the night after them (a day D is the night ending D+1), and the first days of the supplements file's sleep supplements (ashwagandha, magnesium, melatonin, begun by today): started names those begun that day, on the day's first supplements note, else on a row of its own (source 'supplements'). supplements: the nights since the earliest of the first such note and the first start, against the 28 days before, from 14 nights each side.
Times are minutes from noon the day before, Paris time (22:30 is 630, 06:15 is 1095).`

const NUTRITION = `The nutrition plan (data/nutrition/plan.json; without the file, the plan agreed on 2026-11-16): kcal per day type (rest, easy, quality, long), carbs per hour during a long day's run, protein a day, the loss aimed for in a deficit phase (kg a week) and the stall threshold, the target weight, the phases (deficit, maintenance). A day's type comes from its activities once there are any, else from its planned workouts: long = 75 min or 15 km of running; quality = 20 min in HR zones 4-5 once done, or planned with a quality word in its name or description (tempo, seuil, threshold, fractionné, VMA, intervalles, fartlek, côtes), an HR target above zone 4's floor (the latest run's hr_zone_bounds), an HR zone 4-5 target, or repetitions (a repeated interval with a pace target, or of 1:00 or 200 m at least: not strides); easy = any other session; rest = nothing. The weight trend: one weigh-in a day (the morning's), the 7-day mean, its least-squares slope over the last 28 days of the current phase (only means whose 7 days are all in the phase); it takes 4 weigh-ins and 14 days of means, else too-few.
nutrition_plan: the plan agreed with the user, and saved: false when it is the default (no file yet). set_nutrition_plan replaces it, sent whole (as nutrition_plan returns it), once agreed with the user, and returns the plan saved.
nutrition_today: what the nutrition plan says on a day (Paris; today by default, e.g. tomorrow's long run): the day's type and why (from what was done, else planned, else nothing), its target (kcal, protein, carbs per hour during a long run), the current phase, the weight trend (kg_per_week over its window, negative = losing, with the weigh-ins in it up to that day; too-few when there are not enough) and its status: on-track (losing within the plan's range), too-fast (losing more than its max: muscle and injury risk), slow (less than its min), stalled (less than stall_kg_per_week once the phase is stall_after_days old), too-few (not enough weigh-ins to say), maintenance, no-phase; and the latest weigh-in.
Supplements: the day's intakes by moment, every supplement not stopped with its schedule (dose or off that day with its next dose day, upcoming with its start), and totals: each nutrient's daily average from totals.from (once every supplement not stopped has started) with its upper limit (scope supplements = from supplements alone, total = food included), status over / under / no-limit, and a caution where one applies.
Peak: the lean mass of the last 14 days' weigh-ins with a fat % (weight × (1 - fat %), the Withings impedance scale: its fat % is ±5 points, bia_kg is the peak range under that error), the peak weight range at 10-13 % body fat assuming the lean mass is kept (10 % is the floor: never aim below it; low energy availability, RED-S, is the risk under it), and the plan's target_kg as the near target; each with its gap and, at the plan's loss per week, the weeks and dates (fastest, slowest) and where they fall against the current deficit phase's end (deficit: within = both dates before it, fastest-only = only the fastest, after = neither; null outside a deficit phase). too-few: fewer than 3 weigh-ins with a fat %; no-weigh-in: none in 14 days.
Levers, ranked (room, then untracked, then fine, then no-data; the biggest kcal effect first): rest days (days without a session in the 28 before the day, today's for a day to come; meals are not recorded), breakfast (the pastry swap), batch-cooking (one more portion at dinner for the next day's office lunch), frozen-veg (plain frozen vegetables, legumes in place of pasta), snack (a late-afternoon snack out of dinner's share, then a light dinner well before bed), protein (the plan's g per kg of weight), strength (sessions in the 8 full weeks before this one, 2 a week wanted), running (km a week over those weeks against a first marathon plan's 24 km first week), steps (a day over the 28 days), sleep (hours a night over 28 nights, and bedtimes after 00:30 Paris time); each with its measured value and window, its kcal_per_day effect when it is energy, and a French sentence.
Ideas: a day of breakfast, lunch, snack and dinner for the day's type from a small catalogue (per-100 g kcal and protein from the ANSES CIQUAL table; no oven, lunches boxed for the office microwave), its portions scaled (scale, ${SCALE.min} to ${SCALE.max} of the recipes' own) to within ${KCAL_TOLERANCE * 100} % of the target's kcal with at least its protein: each meal's slot, name, portions (food key and g), kcal and protein_g, the day's kcal and protein_g (the sums of the meals'; a long day's carbs during the run are not in them); kind none when no combination fits.`

const SUPPLEMENTS = `The supplements (data/nutrition/supplements.json; without the file, none): each one's name, brand, what one unit is (gélule…), its intakes (moment: breakfast, lunch, dinner, bedtime or run, and the units each time), its contents per serving (serving_units units): nutrient slugs with an amount in g, mg or µg (vitamin D in µg: 1 µg = 40 IU) and the salt or extract (form), its rhythm (every_days: 1 = daily, N = every N days counted from start, its first intake), start and stop (its last day) and a note. A product taken at lunch and at dinner is one supplement with two intakes. The nutrient slugs ${Arr.join(Rec.keys(UPPER_LIMITS), ', ')} are checked against their adult upper limit (EFSA) and ${Arr.join(Rec.keys(CAUTIONS), ', ')} carries a caution: write them exactly so.
supplements: the list as set_supplements writes it, and saved: false when there is no file yet. set_supplements replaces the whole list at once (as supplements returns it, without saved), when the user starts, stops or changes one, and returns the list saved. nutrition_today says what to take on a day and each nutrient's daily average against its upper limit.`

const STRENGTH = `The strength programme (data/strength/program.json; without the file, the runner's programme agreed on 2026-11-24): sessions a week (2), hours between two sessions (48), the pain rule (an exercise loading a structure pinned on the body map with a pain of threshold/10 or more in the last days takes its regression: 3/10 over 14 days), the phases tied to the races (base, build, taper, mont-blanc: their doses and their volume, a taper's sets halved; a day in none is a recovery week without sessions), the sessions (A: heavy and slow for the patellar tendon and the quads; B: hips, posterior chain, core, pogo hops in the build; each with an optional place: best at the gym, either, or at home, and why) and the exercises: French name, Garmin's catalog key (match exact, or closest when the catalog has none: the step's note on the watch names the real exercise), the base dose and the build's and Mont-Blanc's (sets, reps or seconds, tempo down-pause-up, load cue: RPE, reps in reserve), per_side, rest, primary and secondary muscles as the anatomy model's structure ids (body_history's), how to do it, its regression, a home variant (maison: a chair and the body weight; its name and Garmin key, and when they differ its load cue, reps or seconds, tempo and cue) or null when the same works at home, and optionally equipment (barbell, dumbbell, kettlebell, machine, cable, backpack, ankle_weight, band, bodyweight: what the load is on when the load cue does not name it) and start_bw (the first session's load as a share of the body weight, each hand's for dumbbells, when the cue gives no kg): the web app's session player advises each set's load from them and from the logbook.
strength_program: the programme agreed with the user, and saved: false when it is the default (no file yet). set_strength_program replaces it, sent whole (as strength_program returns it), once agreed with the user: every muscle must be a muscle or tendon of the anatomy model (refused with the closest ids), every Garmin key in the catalog (find_exercises). It returns the programme saved.
strength_history: the strength sessions done: the watch's (activities of sport strength_training, their sets in strength_sets) and the logbook's (the web app's session player, strength_log: what the user typed set by set wins over the watch's sets on the same day). The sessions per week (Monday) against the programme's target, the total, per exercise (the programme's, then any other done twice) its progression session by session (sets, reps, top load, Epley's estimated 1RM from 1 to 12 reps, volume = Σ load × reps, seconds held; a logged exercise without an exact Garmin key is JARVIS/<ITS_ID>), the last session's sets by exercise, and logged: the logbook's last 10 sessions (day, title, minutes, per exercise its sets in words, volume). The player advises each next load by double progression (every set at the prescribed reps without a hard one: one step up; a set 2 reps short: one step down; else the same; a new rep target carried by the estimated 1RM and the cue's reps in reserve).
schedule_strength: places a week's strength sessions around its runs and pushes them to the Garmin calendar as strength workouts (create_workout's, one per session, scheduled on its day). Rules: never the day before a quality session or a long run (from planned_workouts and the runs done, judged as nutrition_today's day type), never on the long run's day, best right after the quality session (hard days hard), then an easy day, then a day without a run; at least min_hours_apart from another strength session, the neighbouring weeks' included; never a past day; sessions already done or in the calendar that week count toward the target. Sessions follow the programme's order after the last one named "Renfo X - …". Each session carries the pain rule's regressions (also in the workout's description on the watch). A day that already holds a calendar entry gets a warning (two scheduled workouts a day can stop the watch offering the run): the push refuses it unless allow_shared_days, and checks every session before pushing any (it builds, its name is not in the library already, its day is free in Garmin's calendar): one refused, none is sent. variant maison: the home variants. dry_run: true returns the proposal and the exact workouts (Garmin's JSON, the steps as the watch shows them), sending nothing and calling nothing on Garmin.`

const RACES = `A race is its GPX course (data/races/<slug>.gpx), its facts (name, date, start time, aid stations, cutoffs) and the plan written by plan_race. The course is resampled every 25 m (altitudes smoothed over ±50 m) and cut into climbs (≥ +3 %), descents (≤ −3 %) and flats, 5 km at most, numbered from 1. km_effort = km + D+/100. The prediction carries the user's best run of the last year (least moving time once scaled with Riegel 1.06, on its grade-adjusted distance) to the race's grade-adjusted distance (Strava's 2017 GAP curve: −9 % ≈ 0.88, +10 % ≈ 1.49), then splits it over the segments by effort; a planned pace replaces its segment's time. The grade curve is Strava's population fit, not the user's: their runs are flat, so nothing here checks it on steep grades. It knows nothing of technical terrain, walking or heat: adjust with planned paces. Gels: one every gel_carbs_g / carbs_g_per_h hours.
list_races: the user's target races, by date: slug, name, date, km, D+, D−, km-effort, whether a plan exists, the predicted finish (seconds). A race whose files cannot be read is listed with its problem.
get_race: one race in full: its facts, totals (km, D+, D−, km-effort, lowest and highest point), its segments (km from–to, D+/D−, net grade, km-effort, equivalent flat km) each with its plan entry, the fuel numbers, and the prediction: the reference run, per segment its time, start and end (seconds from the start, clock times with a start time), gels and water; the passing times at aid stations and cutoffs (with the margin to each cutoff); the gels on the timeline. warnings: plan entries whose segment changed (not applied), points past the finish. prediction is null without a run of 3 km or more in the last year.
add_race: adds a target race from its GPX text (a track or a route; without altitudes they are read from the elevation tiles: a local area of data/terrain holding the course, else AWS Terrain Tiles), with its facts: name, date, start time, aid stations (km, name, what they offer) and cutoffs (km, clock time). Its slug is its name and year; a taken slug is refused. With slug: that race's facts are replaced (send them all), and its course too when gpx is given (a plan whose segments then moved is not applied until plan_race again). A course written starts downloading, in the background, the race page's map area from IGN (relief and aerial photos around the course, a few minutes). It returns the race as get_race.
plan_race: writes the user's plan for a race, replacing the last one: per segment (get_race's numbers) a target pace ("6'05/km" or 365 s/km, 2'00 to 60'00 a km; its time then replaces the model's) or heart-rate band, what to eat and drink there, notes; and the race's carbs per hour, grams per gel and water per hour. Write it once agreed with the user. It returns the race as get_race, with the new times.
create_course: a private course (a route the watch guides along, with its elevation profile) in the user's Garmin Connect account from a GPX, sent to each watch that takes courses, as Connect's "send to device" does. gpx: a race's slug (list_races: its course) or a .gpx file of data/, e.g. data/gpx/2026-08-04-boucle-parents-4-6-km.gpx (data/gpx holds the user's runs exported as GPX). The path must stay inside data/. The GPX's own altitudes are kept (a point without one gets its neighbours'); without any, Garmin computes them. A course with the same name already on Connect is refused (delete it first). dry_run: true reads the GPX and the watches and returns the exact requests, sending nothing. It returns the course id, its distance, whether Garmin kept the altitudes, the watches it was sent to and the device messages queued for them.
delete_course: deletes one course, named exactly: its course_id (list_courses) and its exact name, checked against Garmin before anything is deleted. One course per call, never by pattern. A course created seconds ago can answer "rate limiting" (Garmin's lock while it prepares the course): try again in a minute.`

const CAFFEINE = `Estimates, not measurements: caffeine left = Σ mg · 0.5^(hours since / ${HALF_LIFE_H}), with EFSA 2015's mean adult half-life of ${HALF_LIFE_H} h (anyone's own lies between ~2 and ~10 h). EFSA 2015's limits for a healthy adult: ${DAY_LIMIT_MG} mg a day, ${DOSE_LIMIT_MG} mg at once. Bedtime is tonight's from sleep_insights (its plan's tonight; bedtime_source kind 'tonight'), else ${clock(DEFAULT_BEDTIME_MIN)} in Paris while the nights are too few (kind 'default', with sleep_insights' reason). cutoff: the latest a standard ${STANDARD_COFFEE_MG} mg coffee is down to ${BEDTIME_LEFT_MG} mg at bedtime (bedtime − ${HALF_LIFE_H} h·log2(${STANDARD_COFFEE_MG}/${BEDTIME_LEFT_MG})), what the web app shows as "dernier café conseillé"; rule_cutoff: Gardiner et al. 2023's meta-analysis, coffee at least ${RULE_HOURS} h before bed. Instants are UTC (at, time), each with its Paris clock (clock).
log_caffeine: a drink with caffeine the user had ("un double expresso à 15h"): its kind, and its time when it was not just now. It is written to its own file in data/caffeine/ and shows on the web app's Café card and /cafe page. mg defaults to the kind's: ${Arr.join(
  Arr.map(DRINK_KINDS, (kind) => `${kind} ${DRINKS[kind].mg ?? '(give mg)'}`),
  ', '
)}. Refused: a day without a time, a time in the future, custom without mg. It returns the intake as saved (its time is the key delete_caffeine takes). delete_caffeine deletes one intake logged by mistake, named by its time: its file goes, then its row.
caffeine_today: a day's caffeine (Paris; today by default): the intakes (with their Paris clock), total_mg and over_day_limit, strong (intakes over ${DOSE_LIMIT_MG} mg at once), now_mg (left in the body now), bedtime and bedtime_source (where it comes from), bedtime_mg (left at bedtime), cutoff and cutoff_passed, rule_cutoff. short_night: last night's sleep (the daily row of the day, the night ending that morning) against ${SHORT_NIGHT_H} h: unknown (not synced by the watch yet), fine (sleep_h), short (sleep_h, and warning: true from ${SHORT_NIGHT_INTAKES} intakes that day, when the web card warns that caffeine masks the tiredness without repaying it and pushes bedtime later, and that short sleep raises intake by about ${SHORT_SLEEP_EXTRA_KCAL} kcal a day, Al Khatib et al. 2017). Another day than today (day): its intakes and total, its bedtime at tonight's clock, the night ending that morning; now_mg and cutoff_passed are against now.
caffeine_vs_sleep: each night fully tracked (from the second day after the first intake), the caffeine left at its sleep onset (Garmin's sleep_start; the time it took to fall asleep is not in the data) and the last intake in the 24 h before, with the sleep score, HRV, resting HR and deep sleep (nights). comparison: the nights with more than ${HIGH_MG} mg left against the others, n and means per measure, diff = high − low; too-few under ${MIN_NIGHTS} nights a side (and per measure). An association, never a cause: say "associé à".`

// What a pinned pain's kind and when mean
const MORNING = `morning_check: the home page's « Ce matin », one answer for the web and the MCP. Its parts: verdict (today's night against the 28 nights before: HRV and resting HR each off its normal once past its limit, the larger of a floor (4 ms, 3 bpm) and one SD; green with both in, orange with one off, a measure missing or Garmin's recovery over 12 h, red with both off; no-night before the sync, too-few under 7 nights), sleep (the sleep analysis's plan: last night, the 7-night debt, tonight's bedtime), pains (body map, the last ${PAIN_DAYS} days, worst ${PAIN_CAP}/10 or more; zone by the anatomy model's region: lower_limb, trunk (the back, the neck, the chest, the abdomen) or unloaded (the head and the arms, which a run does not load), unknown counts as lower_limb; trend from the first to the latest), status (the heaviest period active: ill, injured, travel, holiday), today and tomorrow (the calendar, typed as the nutrition plan types a day; each session easy, quality, long or strength, done once a session of its sport is), strength (the programme's session, its moves).
The decision, per session still to do, the first rule that matches (rule is its id), the day's action the heaviest (do < lighten < swap_easy < rest):
- ill: rest, moved to the next free day after the illness (any illness; the symptoms are not recorded).
- red: rest, moved to the next free day.
- injured-run: no run (rest, not moved).
- pain-stop: a lower-limb pain at ${PAIN_STOP}/10 or more on its latest report: no run (Silbernagel 2007's ceiling).
- injured-strength: lighten, sparing the region of the pains noted; with none noted, ask the athlete what to avoid before loading.
- held-hard: orange or no verdict, a quality or long session: swap_easy, ${EASY_SWAP_MIN}' easy (never longer than planned).
- held-strength: orange or no verdict, strength: lighten (sets halved, the eccentric and plyometric exercises and those that load a painful region done as their regression).
- pain-strength: any pain at ${PAIN_CAP}/10 or more over ${PAIN_DAYS} days, strength: lighten, its exercises that load the painful region (the structure, or its region of the anatomy model on its side) done as their regression.
- pain-cap: a lower-limb pain at ${PAIN_CAP}/10 or more, or a back or trunk pain at ${PAIN_STOP}/10 or more, over ${PAIN_DAYS} days, a quality or long run: swap_easy, even on green.
- pain-easy: the same pains, an easy run: do, easy.
- pain-watch: a back or trunk pain under ${PAIN_STOP}/10, a run: do.
- A head or arm pain changes no run; it lightens strength like any other (pain-strength).
- plan: do.
Every run done with a lower-limb, back or trunk pain carries the stop cue (stop past ${PAIN_CAP}/10). why: the status, the winning rules' lines, then every pain of ${PAIN_CAP}/10 or more whatever rule won. sessions[].lighter: the lightened strength session exercise by exercise (sets kept, swapped with their regression and why), the session player's.
The next free day: within ${MOVE_WITHIN_DAYS} days, nothing planned (one workout a day: two sessions moved get two days), no illness or injury, never the day before a quality or long session; a quality or long session never the day after one either, and strength min_hours_apart (rounded up to days) from another strength session. An easy session is skipped, not moved. Nothing planned: rest (an easy outing at most). Sources and thresholds: src/morning/decision.ts.`

// What nutrition_today and schedule_strength do with a status period, while today is on
const NUTRITION_PERIOD = `
nutrition_today's period: the set_status period active that day (ill, injured, travel or holiday), else null; the day's type comes from its sessions alone: when morning_check rests or swaps them (ill, injured), size the day on what is actually done.`
const STRENGTH_PERIOD = `
schedule_strength never places a session on a day an ill or injured status period (set_status) covers.`

const PAIN_CODES =
  'kind: vive = sharp, sourde = dull ache, brulure = burning, raideur = stiffness, tiraillement = pulling or tightness, pointe = stabbing point. when: effort = while running, descente = downhill, cote = uphill, repos = at rest, nuit = at night, reveil = on waking, escaliers = on stairs, palpation = when pressed.'

const PAINS: ReadonlyArray<Piece> = [
  within(
    ['journal', 'body'],
    `A pain is a journal note with a body: structure, the anatomy model's id: its structure's name in snake_case with _l or _r for a side and no suffix on the midline (e.g. vastus_lateralis_r, calcaneal_tendon_l, patellar_ligament_r, iliotibial_tract_l, linea_alba); an unknown id is refused with the closest ones. side: left, right or midline, the structure's own (a midline structure takes left or right too). pain: 0-10. point: [x, y, z] in metres on the model, only when clicked on it. since: YYYY-MM-DD, the day it started. ${PAIN_CODES}`
  ),
  within(
    ['journal'],
    "\nlog_note: keeps a note in the user's journal, in their words: a pain and where, how a run felt, sleep, food, alcohol, an injury's progress. It is written to its own file in data/journal/ (kept across rebuilds) and shows on the web app's home page for 14 days; the journal table holds them all for the SQL. A pain on a body structure can carry body, as the web app's body map (/body) writes it: it then shows on the map and in body_history. It returns the note as saved (its time is the key delete_note takes). journal lists the notes of the last days, newest first, the pains or the plain notes alone if asked. delete_note removes one logged by mistake, named by its time: its file goes, then its row (a pain deleted stops driving the strength programme's pain rule), and that day's notes are read back."
  ),
  within(
    ['body'],
    "\nbody_history: the pains the user pinned on the web app's 3D body map (/body) or noted in the journal with a body, over the last days days (default 30, ending today in Paris). pins, by day: the day, the structure's id and its French, English and Latin names (label: the French name with the side), tissue (muscle, tendon, ligament, bone, fascia, cartilage, bursa, fat_pad), region, side, pain 0-10, kind, when, since, the note's text, the point clicked. structures, the worst now first: per structure and side, its pains note by note in day order (series), its first and last day, latest, max and change (latest minus first: above 0 it is getting worse). Use it to triage a pain (which structure, how it evolves, what brings it on) before suggesting rest or exercises; it is not a diagnosis."
  ),
]

const WORKOUTS = `Every write here changes the user's real Garmin Connect account: the watch gets it at its next sync with the Garmin Connect app. Every write takes dry_run: true (the exact requests, nothing sent) and is never retried.
create_workout: a structured workout in the user's Garmin Connect library (runs with pace or heart-rate targets, warm-up, cool-down, repeat groups; strength circuits of exercises from Garmin's catalog, see find_exercises), scheduled on the given dates. Conventions: name runs with their date and plan, one workout per date (e.g. "Plan - tue 03/11 - Easy 40' + 5 strides"), and schedule each on its date; a routine (the same strength circuit every morning) is one workout scheduled on many dates. At most one scheduled workout a day: with two, the watch stops offering the run, so a date that already holds one in Garmin's calendar now (planned_workouts as last synced only when Garmin's calendar cannot be read, and the refusal says so) is refused unless allow_shared_days; a past date is always refused. A workout with the same name already in the library is refused (delete it first, or schedule the existing one), unless allow_duplicate_name.
Steps: each ends after exactly one of duration ("3:00", "45'", 180 s), distance_m, reps (strength) or lap_button: true; one target at most: pace { slow, fast } ("6'10/km", or seconds per km) or hr { low, high } (bpm). Repeat groups: { repeat: 6, steps: [...] }. dry_run: true checks everything and returns the exact requests and the steps as the watch will show them, sending nothing. It returns the workout id, its calendar entries (schedule ids) and planned_workouts read back after the write.
schedule_workout: a workout of the library (its workout_id: list_workouts, planned_workouts) on one more date of the Garmin calendar, the same day rules as create_workout. It returns the calendar entries of that day, read back.
move_workout: one calendar entry to another day (a missed or swapped session), named exactly as unschedule_workout names it (schedule_id, its workout's name, its day: from) and checked against Garmin's calendar before anything is sent; to follows create_workout's day rules. It schedules the workout on to, then removes the old entry: a failure in between leaves two entries, never none, and says which to remove. It returns moved (with new_schedule_id), planned_from and planned_to, read back.
unschedule_workout: removes one calendar entry (the workout stays in the library), named exactly: its schedule_id (planned_workouts' id), its date and its workout's name, checked against Garmin's calendar before anything is removed. One entry per call, never by pattern.
delete_workout: deletes one workout from the library, with every calendar entry that schedules it, named exactly: its workout_id and its exact name, checked against Garmin before anything is deleted. One workout per call, never by pattern. Its dry run lists the calendar entries that would go.
list_workouts: the library (scheduled or not), newest first: workout_id, name, sport, estimated minutes, created and updated. find_exercises: Garmin's catalog of strength exercises (1527, its workout editor's): every word must match the name or the keys, e.g. 'side plank', 'superman', 'calf raise'; the name is create_workout's exercise.`

const SYNC = `sync_status: whether the data is fresh: the Garmin session (logged in, as whom, until when its token runs before a refresh), the sync's last runs (when, files written, warnings, error; logged_out: Garmin refused the session, the user must log in again at /garmin on the web app), when it last succeeded, the latest activity, night and weigh-in stored, the files that could not be read; withings: the Withings scale's connection (configured, user_id, saved_at) and its last sync since the app started (last: Synced, LoggedOut: the user must connect Withings again at /garmin, Failed). Check it when data looks missing or stale.
sync_now: syncs Garmin Connect and the Withings scale now rather than at the next hourly run, e.g. to read a run the user just synced from the watch to Garmin Connect. It wakes the server's own sync loops (as the web app's « Synchroniser maintenant » button on /garmin does), then waits for the Garmin sync to end, at most timeout_s (default ${SYNC_NOW_TIMEOUT_S}, at most ${SYNC_NOW_MAX_S}). A sync already running is waited for and none is started after it. It returns sync_status's answer plus sync: result (completed: the run ended, see outcome; timed_out: not ended in time, it goes on in the background, check sync_status later; logged_out: no Garmin session, or one Garmin refused, the user must log in again at /garmin on the web app), joined (a sync was already running), waited_s, outcome (ok, logged_out, account, since, files_written, warnings, error) and message, the next step in a sentence. The Withings sync is not waited for: withings.last says when it last ran.`

export const GUIDE_TOPICS = [
  'data_model',
  'sleep',
  'nutrition',
  'supplements',
  'strength',
  'races',
  'caffeine',
  'pains',
  'workouts',
  'morning',
  'sync',
] as const

type GuideTopic = (typeof GUIDE_TOPICS)[number]

const piecesOf = (topic: GuideTopic, on: ReadonlyArray<Feature>): ReadonlyArray<Piece> => {
  switch (topic) {
    case 'data_model': {
      return dataModelOn(on)
    }
    case 'sleep': {
      return [within(['sleep'], SLEEP)]
    }
    case 'nutrition': {
      return [
        within(['nutrition'], NUTRITION),
        ...(on.includes('today') ? [within(['nutrition'], NUTRITION_PERIOD)] : []),
      ]
    }
    case 'supplements': {
      return [within(['nutrition'], SUPPLEMENTS)]
    }
    case 'strength': {
      return [
        within(['strength'], STRENGTH),
        ...(on.includes('today') ? [within(['strength'], STRENGTH_PERIOD)] : []),
      ]
    }
    case 'races': {
      return [within(['races'], RACES)]
    }
    case 'caffeine': {
      return [within(['caffeine'], CAFFEINE)]
    }
    case 'pains': {
      return PAINS
    }
    case 'workouts': {
      return [always(WORKOUTS)]
    }
    case 'morning': {
      return [within(['today'], MORNING)]
    }
    case 'sync': {
      return [always(SYNC)]
    }
  }
}

interface GuideEntry {
  readonly topic: GuideTopic
  readonly text: string
}

// The topics while only the parts `on` are on, each with its text: a topic left without a piece
// is not there
export const guideOn = (on: ReadonlyArray<Feature>): ReadonlyArray<GuideEntry> =>
  Arr.flatMap(GUIDE_TOPICS, (topic) => {
    const pieces = Arr.filter(piecesOf(topic, on), shown(on))
    return pieces.length === 0
      ? []
      : [
          {
            topic,
            text: Arr.join(
              Arr.map(pieces, (piece) => piece.text),
              ''
            ),
          },
        ]
  })
