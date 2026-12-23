import { Clock, Duration, Effect, Option, Schema, pipe, Array as Arr } from 'effect'

import { Caffeine } from '../caffeine/caffeine.ts'
import { ClockSchema, CaffeineIntakeJson, InstantSchema, Mg } from '../caffeine/intake.ts'
import { DOSE_LIMIT_MG, HALF_LIFE_H, SHORT_NIGHT_H } from '../caffeine/kinetics.ts'
import { HIGH_MG, MIN_NIGHTS } from '../caffeine/sleep.ts'
import { addDays, mondayOf, parisToday } from '../days.ts'
import { FEATURES } from '../features.ts'
import type { Feature } from '../features.ts'
import { COURSE_ACTIVITIES } from '../garmin/course-builder.ts'
import { GarminCourses } from '../garmin/courses.ts'
import { GarminLogin } from '../garmin/login.ts'
import { GarminSync } from '../garmin/sync.ts'
import type { SyncOutcome, SyncWait } from '../garmin/sync.ts'
import { buildWorkout, findExercises, WorkoutSchema } from '../garmin/workout-builder.ts'
import { GarminWorkouts } from '../garmin/workouts.ts'
import { Journal } from '../journal/log.ts'
import { JournalNoteJson, NoteBodyJson } from '../journal/note.ts'
import { MealJson } from '../meals/meal.ts'
import { Meals } from '../meals/meals.ts'
import { PAIN_CAP, PAIN_DAYS } from '../morning/decision.ts'
import { activeOn, isActiveOn, StatusDay, StatusJson, StatusKindSchema } from '../morning/status.ts'
import { Statuses } from '../morning/statuses.ts'
import { Nutrition, todayOf } from '../nutrition/nutrition.ts'
import { NutritionPlanJson } from '../nutrition/plan.ts'
import { SupplementsJson } from '../nutrition/supplements.ts'
import { FactsInputSchema, MAX_GPX_BYTES, PlanInputSchema, SlugSchema } from '../races/race.ts'
import { Races } from '../races/races.ts'
import { MAX_ROWS, Reader } from '../reader.ts'
import { Settings } from '../settings.ts'
import { Stats } from '../stats.ts'
import { StrengthProgramJson } from '../strength/program.ts'
import { proposalOf, Strength, StrengthError } from '../strength/strength.ts'
import { LOAD_MAX_WEEKS, READINESS_MAX_DAYS, Tools } from '../tools.ts'
import { withingsStatus, WithingsSync } from '../withings/sync.ts'

import { guideOn, SYNC_NOW_MAX_S, SYNC_NOW_TIMEOUT_S } from './guide.ts'
import { SLEEP_PERIODS } from './periods.ts'
import { BadRequest, Day, NotFound, tool } from './tool.ts'
import type { Tool, ToolFailures, ToolServices } from './tool.ts'
import { bodyHistoryOf } from './views.ts'

// The Garmin data and the watch's workouts: each tool an MCP tool (its name) and an OpenAPI
// operation (under /api). A tool of an optional part of the app (see features.ts) carries its
// `feature`: neither listed nor callable while that part is off.

const WATCH =
  "It changes the user's real Garmin Connect account: the watch gets it at its next sync with the Garmin Connect app."

const AllowShared = Schema.Boolean.annotate({
  description:
    'Schedule even on a day that already holds a workout (with two, the watch can stop offering the run)',
})

// The reader keeps MAX_ROWS rows and counts them all: the caller hears what it did not get
export const capRows = ({
  rows,
  total,
}: {
  readonly rows: ReadonlyArray<Record<string, unknown>>
  readonly total: number
}) =>
  total > rows.length
    ? { rows, note: `Truncated to ${rows.length} of ${total} rows. Aggregate or add a LIMIT.` }
    : { rows }

const Id = Schema.Int.check(Schema.isGreaterThan(0))
const opt = Schema.optionalKey

// --- The data (read-only)

const listActivities = tool(
  {
    name: 'list_activities',
    title: 'List activities',
    description:
      'List activities, newest first: day, sport, name, distance, moving time, pace, HR, ascent, cadence, the stride of a run (ground contact, vertical oscillation and ratio, step length), training load, training effect, minutes per HR zone, workout name. from, to and sport filter them; limit (default 30, at most 500) and offset page through them.',
    method: 'GET',
    path: '/activities',
    tags: ['activities'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      from: opt(Day),
      to: opt(Day),
      sport: opt(
        Schema.String.annotate({
          description: 'Part of the sport key, e.g. running, cycling, climbing',
        })
      ),
      limit: opt(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 500 })).annotate({
          description: 'Default 30, at most 500',
        })
      ),
      offset: opt(
        Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({
          description: 'Activities to skip first, default 0: the next page is offset + limit',
        })
      ),
    }),
    handler: (input) => Tools.use((tools) => tools.listActivities(input)),
  }
)

const getActivity = tool(
  {
    name: 'get_activity',
    title: 'Get an activity',
    description:
      "One activity in full: its summary, laps (pace, HR, cadence, stride, climb, intensity, workout step), splits per km from the samples (with the stride), HR zones and their bounds, aerobic decoupling (Pa:HR drift, %, under 5 = steady aerobic effort). samples: 'minute' adds a per-minute series (HR, pace, cadence, stride, altitude, power). polyline: true adds the route's encoded polyline (Google, precision 5).",
    method: 'GET',
    path: '/activities/{id}',
    tags: ['activities'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      id: Id.annotate({ description: 'The activity id (list_activities)' }),
      samples: opt(Schema.Literals(['none', 'minute'])),
      polyline: opt(
        Schema.Boolean.annotate({ description: "The route's encoded polyline too, default false" })
      ),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        const activity = yield* Tools.use((tools) => tools.getActivity(input))
        if (activity === null) {
          return yield* new NotFound({ message: `No activity ${input.id}.` })
        }
        return activity
      }),
  }
)

const compareRuns = tool(
  {
    name: 'compare_runs',
    title: 'Compare runs',
    description:
      'Compare activities side by side (typically runs): pace, HR, cadence, stride (it follows the speed: compare at the same pace), climb, load, minutes per HR zone, efficiency (metres per minute per heartbeat: higher is fitter at the same effort), aerobic decoupling (%) and splits per km.',
    method: 'POST',
    path: '/activities/compare',
    tags: ['activities'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      ids: Schema.Array(Id).annotate({ description: 'Activity ids, 1 to 10' }),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        if (input.ids.length === 0 || input.ids.length > 10) {
          return yield* new BadRequest({ message: 'Compare 1 to 10 activities.' })
        }
        return yield* Tools.use((tools) => tools.compareRuns(input.ids))
      }),
  }
)

// While today is on, the go/no-go is morning_check's: daily_readiness says so
const dailyReadinessOf = (on: ReadonlyArray<Feature>) =>
  tool(
    {
      name: 'daily_readiness',
      title: 'Daily readiness',
      description: `Recovery for a morning go/no-go: per day (newest first) sleep (hours, score, bedtime, wake), overnight HRV and its weekly average, status and baseline band, resting HR, body battery, Garmin's training readiness, acute load and stress; the 28-day baseline before the window; the activities of the last 3 days; the workouts planned today and tomorrow.${on.includes('today') ? " Today's go/no-go and what to do: morning_check." : ''}`,
      method: 'GET',
      path: '/readiness',
      tags: ['wellness'],
      readOnly: true,
      openWorld: false,
    },
    {
      input: Schema.Struct({
        day: opt(Day.annotate({ description: 'YYYY-MM-DD, default today (Paris)' })),
        days: opt(
          Schema.Int.annotate({
            description: `Days in the window, default 7; read at most ${READINESS_MAX_DAYS} (note says so)`,
          })
        ),
      }),
      handler: (input) => Tools.use((tools) => tools.dailyReadiness(input)),
    }
  )

const dailyReadiness = { ...dailyReadinessOf(FEATURES), within: dailyReadinessOf }

const morningCheck = tool(
  {
    name: 'morning_check',
    title: 'Morning check',
    description: `Today's go/no-go, the home page's own answer: start every morning here. Returns day, verdict (light green/orange/red, reasons, HRV and resting HR against their normal and limit, Garmin's recovery hours), sleep (last night, 7-night debt, tonight's bedtime), pains of ${PAIN_CAP}/10 or more over ${PAIN_DAYS} days with their trend, the active status period, today and tomorrow (each session's kind: easy, quality, long, strength), today's strength session, and decision {action: do|lighten|swap_easy|rest, text, why, sessions}. The rules: guide morning.`,
    method: 'GET',
    path: '/morning',
    tags: ['wellness'],
    readOnly: true,
    openWorld: false,
    feature: 'today',
  },
  {
    input: Schema.Struct({
      day: opt(Day.annotate({ description: 'YYYY-MM-DD, default today (Paris)' })),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        const day = input.day ?? (yield* parisToday)
        // Today's strength session only while that part of the app is on
        const strength = yield* Settings.use((settings) => settings.enabled('strength'))
        return yield* Stats.use((stats) => stats.morning(day, { strength }))
      }),
  }
)

const sleepInsights = tool(
  {
    name: 'sleep_insights',
    title: 'Sleep insights',
    description:
      "What the user's own nights say about sleep, descriptive (associated with, not caused by), over `days` nights (30, 90, 365 or all; default 90). Returns bedtime and duration (the nights by sleep onset and by duration: count, means and 95 % intervals; 'few' under 5 nights: draw nothing), plan (plateau, wake anchor, bedtime, 7-night debt, tonight's target, meal_timing, morning light), dinner (logged dinners), regularity (SD, social jetlag) and tags (supplement or alcohol notes, supplement starts). Times are minutes from noon, Paris (22:30 is 630). How each is computed: guide sleep.",
    method: 'GET',
    path: '/sleep/insights',
    tags: ['wellness'],
    readOnly: true,
    openWorld: false,
    feature: 'sleep',
  },
  {
    input: Schema.Struct({
      days: opt(
        Schema.Literals(SLEEP_PERIODS).annotate({
          description: 'Nights analysed: 30, 90, 365 or all; default 90',
        })
      ),
    }),
    handler: (input) => Stats.use((stats) => stats.sleepInsights(input.days ?? 90)),
  }
)

const weeklyLoad = tool(
  {
    name: 'weekly_load',
    title: 'Weekly load',
    description:
      "Training volume per ISO week (newest first): activities, km, hours, ascent, training load, longest activity, minutes in HR zones 1-2 / 3 / 4-5; with the acute (7 days) and chronic (weekly mean of 28 days) training load of every sport and their ratio, and Garmin's own acute load.",
    method: 'GET',
    path: '/weekly-load',
    tags: ['activities'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      weeks: opt(
        Schema.Int.annotate({
          description: `Default 12; read at most ${LOAD_MAX_WEEKS} (note says so)`,
        })
      ),
      sport: opt(
        Schema.String.annotate({ description: 'Part of the sport key; every sport by default' })
      ),
    }),
    handler: (input) => Tools.use((tools) => tools.weeklyLoad(input)),
  }
)

const plannedWorkouts = tool(
  {
    name: 'planned_workouts',
    title: 'Planned workouts',
    description:
      "The Garmin calendar's scheduled workouts with their steps (durations, HR and pace targets), and the ids of the activities that ran them. Each has its calendar entry id (unschedule_workout's schedule_id) and its workout_id (schedule_workout, delete_workout).",
    method: 'GET',
    path: '/planned-workouts',
    tags: ['workouts'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      from: opt(Day.annotate({ description: 'Default today' })),
      to: opt(Day.annotate({ description: 'Default from + 14 days' })),
    }),
    handler: (input) => Tools.use((tools) => tools.plannedWorkouts(input)),
  }
)

// sync_status's answer, sync_now's too
const syncStatusOf = Effect.gen(function* () {
  const status = yield* Tools.use((tools) => tools.syncStatus)
  const session = yield* GarminLogin.use((login) => login.status)
  return { garmin_session: session, withings: yield* withingsStatus, ...status }
})

const syncStatus = tool(
  {
    name: 'sync_status',
    title: 'Sync status',
    description:
      "Whether the data is fresh: garmin_session (logged in, as whom, token expiry), last_runs (when, files written, warnings, error; logged_out: the user must log in again at /garmin on the web app), last_success_at, the latest activity, night and weigh-in stored, ingest_errors; withings: the scale's connection and its last sync (LoggedOut: connect it again at /garmin). Check it when data looks missing or stale; sync_now syncs at once. Details: guide sync.",
    method: 'GET',
    path: '/sync-status',
    tags: ['sync'],
    readOnly: true,
    openWorld: false,
  },
  { handler: () => syncStatusOf }
)

const RELOGIN =
  'Garmin refused the session: the user must log in again at /garmin on the web app. No Garmin sync runs until then.'

// What a Garmin run came to, in a sentence
const ranTo = (outcome: SyncOutcome) => {
  if (outcome.logged_out) {
    return RELOGIN
  }
  return outcome.ok
    ? `Garmin sync done: ${outcome.files_written} file(s) written and ingested, ${outcome.warnings.length} warning(s).`
    : `The Garmin sync failed: ${outcome.error ?? 'see the logs'}.`
}

// What syncNow waited for, as sync_now answers it: the next step in `message`
export const syncAnswer = (wait: SyncWait, waited_s: number) => {
  if (wait._tag === 'LoggedOut') {
    return {
      result: 'logged_out' as const,
      joined: false,
      waited_s,
      outcome: null,
      message:
        wait.reason === 'refused'
          ? RELOGIN
          : 'No Garmin session: the user must log in again at /garmin on the web app. Nothing was synced from Garmin.',
    }
  }
  const joined = wait.joined
    ? ' A sync was already running: it was waited for and none started after it. It may have listed the activities before the latest upload: call sync_now again if one is missing.'
    : ''
  if (wait._tag === 'TimedOut') {
    const said = wait.running
      ? `The Garmin sync is still running after ${waited_s} s; it goes on in the background and its data lands when it ends.`
      : `No Garmin sync started within ${waited_s} s.`
    return {
      result: 'timed_out' as const,
      joined: wait.joined,
      waited_s,
      outcome: null,
      message: `${said} Check sync_status later.${joined}`,
    }
  }
  const { outcome } = wait
  return {
    result: outcome.logged_out ? ('logged_out' as const) : ('completed' as const),
    joined: wait.joined,
    waited_s,
    outcome,
    message: `${ranTo(outcome)}${joined}`,
  }
}

const syncNow = tool(
  {
    name: 'sync_now',
    title: 'Sync now',
    description: `Sync Garmin Connect and the Withings scale now rather than at the next hourly run, e.g. to read a run just synced from the watch. Waits for the Garmin sync to end, at most timeout_s (default ${SYNC_NOW_TIMEOUT_S}, at most ${SYNC_NOW_MAX_S}); a sync already running is waited for, none started after it. Returns sync_status's answer plus sync: result (completed, timed_out: it goes on in the background, logged_out: log in again at /garmin), joined, waited_s, outcome and message, the next step in a sentence. Details: guide sync.`,
    method: 'POST',
    path: '/sync',
    tags: ['sync'],
    readOnly: false,
    idempotent: true,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      timeout_s: opt(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: SYNC_NOW_MAX_S })).annotate({
          description: `Seconds to wait for the Garmin sync, default ${SYNC_NOW_TIMEOUT_S}, at most ${SYNC_NOW_MAX_S}`,
        })
      ),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        // Withings first, not waited for: a few seconds, over by the time Garmin's ends
        yield* WithingsSync.use((sync) => sync.trigger)
        const started = yield* Clock.currentTimeMillis
        const wait = yield* GarminSync.use((sync) =>
          sync.syncNow(Duration.seconds(input.timeout_s ?? SYNC_NOW_TIMEOUT_S))
        )
        const waited = Math.round(((yield* Clock.currentTimeMillis) - started) / 100) / 10
        return { sync: syncAnswer(wait, waited), ...(yield* syncStatusOf) }
      }),
  }
)

// --- The long reference texts, by topic (guide.ts): what the descriptions leave out

// What the guide's description says of a topic besides its name
const TOPIC_NAMES: Readonly<Record<string, string>> = {
  data_model: 'data_model (tables, units, keys, SQL tips: read it before sql)',
  morning: 'morning (the rules of morning_check)',
}

// The guide while only the parts `on` are on: their topics alone, listed and answered
const guideOf = (on: ReadonlyArray<Feature>) => {
  const entries = guideOn(on)
  const topics = Arr.map(entries, (entry) => entry.topic)
  const named = Arr.map(topics, (topic) => TOPIC_NAMES[topic] ?? topic)
  return tool(
    {
      name: 'guide',
      title: 'Reference guide',
      description: `The long reference texts, one topic per call: ${Arr.join(named, ', ')}. Read the topic before answering in depth on it or writing to it. Returns topic and text.`,
      method: 'GET',
      path: '/guide/{topic}',
      tags: ['guide'],
      readOnly: true,
      openWorld: false,
    },
    {
      input: Schema.Struct({ topic: Schema.Literals(topics) }),
      handler: ({ topic }) =>
        Effect.succeed(Option.getOrNull(Arr.findFirst(entries, (entry) => entry.topic === topic))),
    }
  )
}

const guide = { ...guideOf(FEATURES), within: guideOf }

const schema = tool(
  {
    name: 'schema',
    title: 'Garmin data schema',
    description:
      'The tables and views with their columns (type, nullable). What each one holds, its units and keys, and SQLite tips: guide data_model, to read once before writing SQL.',
    method: 'GET',
    path: '/schema',
    tags: ['sql'],
    readOnly: true,
    openWorld: false,
  },
  {
    handler: () =>
      Reader.use((reader) =>
        Effect.map(reader.columns, (columns) => {
          const tables: Record<
            string,
            Array<{ column: string; type: string; nullable: boolean }>
          > = {}
          for (const column of columns) {
            const table = tables[column.table_name] ?? []
            table.push({
              column: column.column_name,
              type: column.data_type,
              nullable: column.not_null === 0,
            })
            tables[column.table_name] = table
          }
          return tables
        })
      ),
  }
)

const sql = tool(
  {
    name: 'sql',
    title: 'Query Garmin data',
    description: `Run one read-only SQLite statement on the user's data and return the rows as JSON (at most ${MAX_ROWS}; a truncated answer says so). Prefer the typed tools; use this for anything they do not answer. Read guide data_model first: the tables, their units and keys, and query tips.`,
    method: 'POST',
    path: '/sql',
    tags: ['sql'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      query: Schema.String.annotate({ description: 'A single read-only SQL statement' }),
    }),
    handler: (input) =>
      Reader.use((reader) => Effect.map(reader.query(input.query), (result) => capRows(result))),
  }
)

// --- The user's journal: what the data does not say (a pain, a feeling, a meal)

const logNote = tool(
  {
    name: 'log_note',
    title: "Add a note to the user's journal",
    description:
      "Keep a note in the user's journal, in their words: a pain and where, how a run felt, sleep, food, alcohol, an injury's progress. Saved to its own file in data/journal/, shown on the web app's home page for 14 days, in the journal table for the SQL. A pain on a body structure carries `body`, as the web app's body map (/body) writes it: it then shows on the map and in body_history (structure ids and codes: guide pains). Returns the note as saved (its time is delete_note's key).",
    method: 'POST',
    path: '/journal',
    tags: ['journal'],
    readOnly: false,
    openWorld: false,
    feature: 'journal',
  },
  {
    input: Schema.Struct({
      day: opt(
        JournalNoteJson.fields.day.annotate({ description: 'YYYY-MM-DD, default today (Paris)' })
      ),
      text: JournalNoteJson.fields.text.annotate({
        description: "The note, in the user's words (at most 2000 characters)",
      }),
      body: opt(
        NoteBodyJson.annotate({
          description:
            "A pain on one structure of the anatomy model. structure: the model's id in snake_case, _l or _r for a side, none on the midline (e.g. vastus_lateralis_r, linea_alba); an unknown id is refused with the closest ones. side: the structure's own (a midline one takes left or right too). pain: 0-10. point: [x, y, z] in metres, only when clicked on the model. since: YYYY-MM-DD, the day it started. kind and when: guide pains.",
        })
      ),
    }),
    handler: (input) => Journal.use((journal) => journal.log(input)),
  }
)

const journalTool = tool(
  {
    name: 'journal',
    title: "Read the user's journal",
    description:
      "The user's notes over the last `days` days (default 30, ending today in Paris), newest first: time (delete_note's key), day, text, body (a pain pinned on the body map, else null). kind: pain (the notes with a body) or text (the others); both by default. Read it before log_note to avoid a duplicate; body_history names the structures and their trend. Returns from, to, notes.",
    method: 'GET',
    path: '/journal',
    tags: ['journal'],
    readOnly: true,
    openWorld: false,
    feature: 'journal',
  },
  {
    input: Schema.Struct({
      days: opt(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })).annotate({
          description: 'Days back from today, default 30',
        })
      ),
      kind: opt(
        Schema.Literals(['pain', 'text']).annotate({
          description: 'pain or text; both by default',
        })
      ),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        const to = yield* parisToday
        const from = addDays(to, 1 - (input.days ?? 30))
        const notes = yield* Tools.use((tools) => tools.journal({ from, to, kind: input.kind }))
        return { from, to, notes }
      }),
  }
)

const deleteNote = tool(
  {
    name: 'delete_note',
    title: 'Delete a note',
    description:
      "Delete one note logged by mistake (a wrong pain, a duplicate), named by its time (journal's or log_note's answer, or the journal table): its file goes, then its row. A pain deleted stops driving the strength programme's pain rule. Returns deleted (the note as its file had it) and notes_that_day (that day's notes left, read back).",
    method: 'DELETE',
    path: '/journal/{time}',
    tags: ['journal'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'journal',
  },
  {
    input: Schema.Struct({
      time: InstantSchema.annotate({
        description: 'The note’s time, e.g. 2026-11-24T07:12:03.481Z',
      }),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        const deleted = yield* Journal.use((journal) => journal.remove(input.time))
        const left = yield* Tools.use((tools) =>
          tools.journal({ from: deleted.day, to: deleted.day })
        )
        return { deleted, notes_that_day: left }
      }),
  }
)

const bodyHistoryTool = tool(
  {
    name: 'body_history',
    title: 'Body pain history',
    description:
      "The pains pinned on the web app's body map (/body) or logged with log_note's body, over the last `days` days (default 30, ending today, Paris). Returns pins (by day: structure id, its French, English and Latin names, tissue, region, side, pain 0-10, kind, when, since, text) and structures (the worst now first: per structure and side its series, first and last day, latest, max, change: above 0 it is getting worse). Use it to triage a pain before suggesting rest or exercises; it is not a diagnosis. Codes: guide pains.",
    method: 'GET',
    path: '/body/history',
    tags: ['journal'],
    readOnly: true,
    openWorld: false,
    feature: 'body',
  },
  {
    input: Schema.Struct({
      days: opt(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })).annotate({
          description: 'Days back from today, default 30',
        })
      ),
    }),
    handler: (input) => bodyHistoryOf(input.days ?? 30),
  }
)

// --- The caffeine the user drinks: what is left at bedtime, and the nights after

// --- The athlete's status periods: ill, injured, travelling, on holiday (the morning reads them)

const StatusKindInput = StatusKindSchema.annotate({
  description: 'ill, injured, travel or holiday',
})

// What the status tools answer besides: today (Paris), the periods active then, all of them
const statusAnswer = Effect.gen(function* () {
  const today = yield* parisToday
  const statuses = yield* Statuses.use((store) => store.list)
  return {
    today,
    active: Arr.filter(statuses, (status) => isActiveOn(status, today)),
    statuses,
  }
})

const setStatus = tool(
  {
    name: 'set_status',
    title: 'Set a status period',
    description:
      'Record a period the athlete is ill, injured, travelling or on holiday, as they just said it: from (its first day), to (its last day, included; leave it out while it lasts), kind, note in their words. The morning reads it: ill rests every session, injured stops running; schedule_strength skips the days either covers. One file per period in data/status/, keyed by from and kind: the same key again rewrites it (to end it, send it with its to). A kind has one period at a time: an overlap is refused, naming the other (end or delete it first). Returns saved and the periods active today.',
    method: 'POST',
    path: '/status',
    tags: ['journal'],
    readOnly: false,
    // The same key again rewrites the period
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'today',
  },
  {
    input: Schema.Struct({
      from: StatusDay.annotate({ description: 'Its first day, YYYY-MM-DD' }),
      to: opt(StatusDay.annotate({ description: 'Its last day, included; none while it lasts' })),
      kind: StatusKindInput,
      note: StatusJson.fields.note.annotate({
        description: "What it is, in the athlete's words (at most 500 characters)",
      }),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        const saved = yield* Statuses.use((statuses) => statuses.set(input))
        return { saved, ...(yield* statusAnswer) }
      }),
  }
)

const statusTool = tool(
  {
    name: 'status',
    title: 'Status periods',
    description:
      'The status periods on file (ill, injured, travel, holiday), the latest first: from, to (none while it lasts), kind, note; with today (Paris) and those active today. morning_check reads them.',
    method: 'GET',
    path: '/status',
    tags: ['journal'],
    readOnly: true,
    openWorld: false,
    feature: 'today',
  },
  { handler: () => statusAnswer }
)

const deleteStatus = tool(
  {
    name: 'delete_status',
    title: 'Delete a status period',
    description:
      'Delete one status period recorded by mistake, named by its key: from and kind (status lists them). Its file goes. Returns deleted (the period as its file had it) and the periods left.',
    method: 'DELETE',
    path: '/status/{from}/{kind}',
    tags: ['journal'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'today',
  },
  {
    input: Schema.Struct({ from: StatusDay, kind: StatusKindInput }),
    handler: (input) =>
      Effect.gen(function* () {
        const deleted = yield* Statuses.use((statuses) => statuses.remove(input)).pipe(
          // A period that is not on file: 404
          Effect.catchTag('StatusNotFound', (error) =>
            Effect.fail(new NotFound({ message: error.message }))
          )
        )
        return { deleted, ...(yield* statusAnswer) }
      }),
  }
)

// --- The caffeine the user drinks

const logCaffeine = tool(
  {
    name: 'log_caffeine',
    title: 'Log a caffeinated drink',
    description:
      "Log a drink with caffeine (\"un double expresso à 15h\"): its kind, and its time (HH:MM, Paris) when not just now; a day needs a time. mg defaults to the kind's (guide caffeine lists them). Refused: a day without a time, a time in the future, custom without mg. Saved to its own file in data/caffeine/, shown on the web app's Café card and /cafe. Returns the intake as saved (its time is delete_caffeine's key).",
    method: 'POST',
    path: '/caffeine',
    tags: ['caffeine'],
    readOnly: false,
    openWorld: false,
    feature: 'caffeine',
  },
  {
    input: Schema.Struct({
      kind: CaffeineIntakeJson.fields.kind,
      mg: opt(Mg.annotate({ description: "Caffeine in mg (1-1000), default the kind's" })),
      day: opt(Day.annotate({ description: 'YYYY-MM-DD in Paris, default today; needs time' })),
      time: opt(ClockSchema.annotate({ description: 'HH:MM in Paris, default now' })),
      note: opt(CaffeineIntakeJson.fields.note.annotate({ description: 'At most 200 characters' })),
    }),
    handler: (input) => Caffeine.use((caffeine) => caffeine.log(input)),
  }
)

const caffeineToday = tool(
  {
    name: 'caffeine_today',
    title: "Today's caffeine",
    description: `A day's caffeine (Paris; day, default today): intakes, total_mg and over_day_limit, strong (over ${DOSE_LIMIT_MG} mg at once), now_mg (left in the body now), bedtime, bedtime_source and bedtime_mg (left at bedtime), cutoff (the latest standard coffee) and cutoff_passed, rule_cutoff, short_night (last night against ${SHORT_NIGHT_H} h, with a warning). Estimates from a ${HALF_LIFE_H} h half-life, not measurements; the model and its sources: guide caffeine.`,
    method: 'GET',
    path: '/caffeine/today',
    tags: ['caffeine'],
    readOnly: true,
    openWorld: false,
    feature: 'caffeine',
  },
  {
    input: Schema.Struct({
      day: opt(Day.annotate({ description: 'YYYY-MM-DD in Paris, default today' })),
    }),
    handler: ({ day }) =>
      Caffeine.use((caffeine) => (day === undefined ? caffeine.today : caffeine.day(day))),
  }
)

const deleteCaffeine = tool(
  {
    name: 'delete_caffeine',
    title: 'Delete a caffeine intake',
    description:
      "Delete one intake logged by mistake, named by its time (log_caffeine's answer, caffeine_today's intakes, or the caffeine table): its file goes, then its row. Returns the intake deleted.",
    method: 'DELETE',
    path: '/caffeine/{time}',
    tags: ['caffeine'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'caffeine',
  },
  {
    input: Schema.Struct({
      time: InstantSchema.annotate({
        description: 'The intake’s time, e.g. 2026-11-24T14:00:00.000Z',
      }),
    }),
    handler: (input) => Caffeine.use((caffeine) => caffeine.remove(input.time)),
  }
)

const caffeineVsSleep = tool(
  {
    name: 'caffeine_vs_sleep',
    title: 'Caffeine against sleep',
    description: `Each night fully tracked: the caffeine left at sleep onset and the last intake in the 24 h before, with the sleep score, HRV, resting HR and deep sleep (nights). comparison: the nights with more than ${HIGH_MG} mg left against the others (n, means, diff = high − low; too-few under ${MIN_NIGHTS} nights a side). An association, never a cause: say « associé à ». The model: guide caffeine.`,
    method: 'GET',
    path: '/caffeine/sleep',
    tags: ['caffeine'],
    readOnly: true,
    openWorld: false,
    feature: 'caffeine',
  },
  {
    handler: () => Caffeine.use((caffeine) => caffeine.sleep),
  }
)

// --- When the user eats: the sleep analysis's dinner reads it

const logMeal = tool(
  {
    name: 'log_meal',
    title: 'Log a meal',
    description:
      "Log when the user ate (\"j'ai dîné à 20h30\"): the meal's kind, and its time when it was not just now. Only when, not what: it is written to its own file in data/meals/ and read by sleep_insights' dinner (the gap from dinner to sleep, the overnight fast); the web app's /sleep page logs one too. Refused: a day without a time, a time in the future. Returns the meal as saved (its time is the key delete_meal takes).",
    method: 'POST',
    path: '/meals',
    tags: ['meals'],
    readOnly: false,
    openWorld: false,
    feature: 'sleep',
  },
  {
    input: Schema.Struct({
      kind: MealJson.fields.kind,
      day: opt(Day.annotate({ description: 'YYYY-MM-DD in Paris, default today; needs time' })),
      time: opt(ClockSchema.annotate({ description: 'HH:MM in Paris, default now' })),
      note: opt(MealJson.fields.note.annotate({ description: 'At most 200 characters' })),
    }),
    handler: (input) => Meals.use((meals) => meals.log(input)),
  }
)

const deleteMeal = tool(
  {
    name: 'delete_meal',
    title: 'Delete a meal',
    description:
      "Delete one meal logged by mistake, named by its time (log_meal's answer, sleep_insights' dinner nights, or the meals table): its file goes, then its row. Returns the meal deleted.",
    method: 'DELETE',
    path: '/meals/{time}',
    tags: ['meals'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'sleep',
  },
  {
    input: Schema.Struct({
      time: InstantSchema.annotate({
        description: 'The meal’s time, e.g. 2026-11-24T19:30:00.000Z',
      }),
    }),
    handler: (input) => Meals.use((meals) => meals.remove(input.time)),
  }
)

// --- The races the user prepares: a course (GPX), its facts, and the plan per segment

const SlugInput = SlugSchema.annotate({ description: 'The race (list_races)' })

const listRaces = tool(
  {
    name: 'list_races',
    title: 'List the races',
    description:
      "The user's target races, by date: slug, name, date, km, D+, D−, km-effort, whether a plan exists, the predicted finish (seconds). A race whose files cannot be read is listed with its problem. How a course is cut and its finish predicted: guide races.",
    method: 'GET',
    path: '/races',
    tags: ['races'],
    readOnly: true,
    openWorld: false,
    feature: 'races',
  },
  {
    handler: () =>
      Effect.map(
        Races.use((races) => races.list),
        (races) => ({ races })
      ),
  }
)

const getRace = tool(
  {
    name: 'get_race',
    title: 'Get a race and its plan',
    description:
      'One race in full: facts, totals, segments (climbs, descents, flats: km, D+/D−, grade, km-effort) each with its plan entry, the fuel numbers, and the prediction (per segment its time and clock, gels and water; passing times at aid stations and cutoffs, with the margin). warnings: plan entries whose segment changed, points past the finish. prediction is null without a run of 3 km or more in the last year. The model: guide races.',
    method: 'GET',
    path: '/races/{slug}',
    tags: ['races'],
    readOnly: true,
    openWorld: false,
    feature: 'races',
  },
  {
    input: Schema.Struct({ slug: SlugInput }),
    handler: (input) =>
      Effect.gen(function* () {
        const race = yield* Races.use((races) => races.get(input.slug))
        if (Option.isNone(race)) {
          return yield* new NotFound({ message: `No race ${input.slug}.` })
        }
        return race.value.view
      }),
  }
)

const addRace = tool(
  {
    name: 'add_race',
    title: 'Add or update a race',
    description:
      "Add a target race from its GPX text (a track or a route; missing altitudes read from elevation tiles) with its facts: name, date, start time, aid stations (km, name, offers), cutoffs (km, clock time). Its slug is its name and year; a taken slug is refused. With slug: that race's facts are replaced (send them all), and its course when gpx is given. Starts downloading the race's IGN map area in the background. Returns the race as get_race. Details: guide races.",
    method: 'POST',
    path: '/races',
    tags: ['races'],
    readOnly: false,
    destructive: true,
    openWorld: true,
    feature: 'races',
  },
  {
    input: Schema.Struct({
      slug: opt(SlugInput.annotate({ description: 'An existing race to update' })),
      ...FactsInputSchema.fields,
      gpx: opt(
        Schema.String.check(Schema.isMaxLength(MAX_GPX_BYTES)).annotate({
          description: "The GPX file's text (20 MB at most); required for a new race",
        })
      ),
    }),
    handler: ({ slug, gpx, ...fields }) =>
      Effect.gen(function* () {
        if (slug === undefined && gpx === undefined) {
          return yield* new BadRequest({
            message: 'gpx is required for a new race (or give the slug to update one).',
          })
        }
        const facts = yield* Schema.decodeEffect(FactsInputSchema)(fields)
        const saved = yield* Races.use((races) =>
          slug === undefined
            ? races.add({ facts, gpx: gpx ?? '' })
            : races.update(slug, { facts, gpx })
        )
        const race = yield* Races.use((races) => races.get(saved))
        if (Option.isNone(race)) {
          return yield* new NotFound({ message: `No race ${saved}.` })
        }
        return race.value.view
      }),
  }
)

const planRace = tool(
  {
    name: 'plan_race',
    title: 'Write the plan of a race',
    description:
      "Write the user's plan for a race, replacing the last one: per segment (get_race's numbers) a target pace (\"6'05/km\" or 365 s/km; its time then replaces the model's) or heart-rate band, what to eat and drink there, notes; and the race's carbs per hour, grams per gel and water per hour. Write it once agreed with the user. Returns the race as get_race, with the new times. Details: guide races.",
    method: 'POST',
    path: '/races/{slug}/plan',
    tags: ['races'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'races',
  },
  {
    input: Schema.Struct({
      slug: SlugInput,
      ...PlanInputSchema.fields,
    }),
    handler: ({ slug, ...plan }) => Races.use((races) => races.plan(slug, plan)),
  }
)

// --- The nutrition plan agreed with the user, the weight trend against it, the supplements and
// the peak weight

const nutritionPlan = tool(
  {
    name: 'nutrition_plan',
    title: 'Read the nutrition plan',
    description:
      "The nutrition plan agreed with the user (data/nutrition/plan.json), and saved: false when it is the default (no file yet): kcal per day type (rest, easy, quality, long), run carbs per hour, protein a day, the loss aimed for and the stall threshold, the target weight, the phases. The fields and how a day's type is judged: guide nutrition.",
    method: 'GET',
    path: '/nutrition/plan',
    tags: ['nutrition'],
    readOnly: true,
    openWorld: false,
    feature: 'nutrition',
  },
  {
    handler: () => Nutrition.use((nutrition) => nutrition.plan),
  }
)

const setNutritionPlan = tool(
  {
    name: 'set_nutrition_plan',
    title: 'Write the nutrition plan',
    description:
      "Replace the nutrition plan, sent whole (as nutrition_plan returns it). Write it only once agreed with the user. Returns the plan saved. The fields and how a day's type is judged: guide nutrition.",
    method: 'POST',
    path: '/nutrition/plan',
    tags: ['nutrition'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'nutrition',
  },
  {
    input: NutritionPlanJson,
    handler: (input) => Nutrition.use((nutrition) => nutrition.setPlan(input)),
  }
)

const supplementsTool = tool(
  {
    name: 'supplements',
    title: 'Read the supplements',
    description:
      'The supplements the user takes (data/nutrition/supplements.json), as set_supplements writes them, and saved: false when there is no file yet. The fields and the nutrient slugs: guide supplements.',
    method: 'GET',
    path: '/nutrition/supplements',
    tags: ['nutrition'],
    readOnly: true,
    openWorld: false,
    feature: 'nutrition',
  },
  {
    handler: () => Nutrition.use((nutrition) => nutrition.supplements),
  }
)

const setSupplements = tool(
  {
    name: 'set_supplements',
    title: 'Write the supplements',
    description:
      'Replace the supplements, the whole list at once (as supplements returns it, without saved). Write it when the user starts, stops or changes one. Returns the list saved. Nutrient slugs exactly as guide supplements lists them: they are checked against their EFSA upper limit.',
    method: 'POST',
    path: '/nutrition/supplements',
    tags: ['nutrition'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'nutrition',
  },
  {
    input: SupplementsJson,
    handler: (input) => Nutrition.use((nutrition) => nutrition.setSupplements(input)),
  }
)

const nutritionToday = tool(
  {
    name: 'nutrition_today',
    title: "Today's nutrition target, weight trend, supplements and peak weight",
    description:
      "What the nutrition plan says on a day (Paris; day, default today, e.g. tomorrow's long run): day (its type: rest, easy, quality or long, and why), target (kcal, protein, run carbs per hour), phase, trend (kg_per_week, its weigh-ins) and status (on-track, too-fast, slow, stalled, too-few, maintenance, no-phase), latest weigh-in; supplements (the day's intakes, schedules, nutrient totals against upper limits); peak (lean mass, peak weight at 10-13 % fat, dates at the plan's pace); levers (ranked, with kcal effects); ideas (a day of meals for the target). What each means: guide nutrition.",
    method: 'GET',
    path: '/nutrition/today',
    tags: ['nutrition'],
    readOnly: true,
    openWorld: false,
    feature: 'nutrition',
  },
  {
    input: Schema.Struct({
      day: opt(Day.annotate({ description: 'YYYY-MM-DD in Paris, default today' })),
    }),
    handler: ({ day }) =>
      Effect.gen(function* () {
        const view = todayOf(yield* Nutrition.use((nutrition) => nutrition.view(90, day)))
        // The day's illness, injury or trip (set_status): the plan types the day from its
        // sessions alone
        const statuses = yield* Statuses.use((store) => store.list)
        return { ...view, period: activeOn(statuses, view.today) }
      }),
  }
)

// --- The strength programme (the Renfo page): planned, pushed to the watch, tracked

const strengthProgram = tool(
  {
    name: 'strength_program',
    title: 'Read the strength programme',
    description:
      "The strength programme agreed with the user (data/strength/program.json), and saved: false when it is the default: sessions a week and hours apart, the pain rule, the phases tied to the races, the sessions, and each exercise's doses, Garmin key, muscles, regression and home variant. The fields: guide strength.",
    method: 'GET',
    path: '/strength/program',
    tags: ['strength'],
    readOnly: true,
    openWorld: false,
    feature: 'strength',
  },
  {
    handler: () => Strength.use((strength) => strength.program),
  }
)

const setStrengthProgram = tool(
  {
    name: 'set_strength_program',
    title: 'Write the strength programme',
    description:
      'Replace the strength programme, sent whole (as strength_program returns it). Write it only once agreed with the user. Every muscle must be a muscle or tendon of the anatomy model (refused with the closest ids), every Garmin key in the catalog (find_exercises). Returns the programme saved. The fields: guide strength.',
    method: 'POST',
    path: '/strength/program',
    tags: ['strength'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: false,
    feature: 'strength',
  },
  {
    input: StrengthProgramJson,
    handler: (input) => Strength.use((strength) => strength.setProgram(input)),
  }
)

const strengthHistory = tool(
  {
    name: 'strength_history',
    title: 'The strength sessions done',
    description:
      "The strength sessions done over `weeks` (default 12): the watch's (strength_sets) and the web session player's logbook (strength_log, which wins on the same day). Returns weeks (sessions per week against the target), total, progressions (per exercise, session by session: sets, reps, top load, estimated 1RM, volume, seconds held), last (the last session's sets) and logged (the logbook's last 10 sessions). How the player progresses loads: guide strength.",
    method: 'GET',
    path: '/strength/history',
    tags: ['strength'],
    readOnly: true,
    openWorld: false,
    feature: 'strength',
  },
  {
    input: Schema.Struct({
      weeks: opt(
        Schema.Int.check(Schema.isBetween({ minimum: 4, maximum: 52 })).annotate({
          description: 'Weeks of counts, default 12',
        })
      ),
    }),
    handler: (input) => Strength.use((strength) => strength.history(input.weeks ?? 12)),
  }
)

const scheduleStrength = tool(
  {
    name: 'schedule_strength',
    title: "Place the week's strength sessions on the watch",
    description: `Place a week's strength sessions (week: any day of it, default next; variant gym or maison) around its runs and push them to the Garmin calendar: never the day before a quality session or a long run, best right after the quality one, min_hours_apart apart, never a past day. A day holding a workout is refused unless allow_shared_days; every session is checked before any is pushed. dry_run: the proposal and the workouts, nothing sent. Rules and pain regressions: guide strength. ${WATCH}`,
    method: 'POST',
    path: '/strength/schedule',
    tags: ['strength', 'workouts'],
    readOnly: false,
    openWorld: true,
    feature: 'strength',
  },
  {
    input: Schema.Struct({
      week: opt(
        Day.annotate({
          description: 'Any day of the week to place (YYYY-MM-DD); default next week',
        })
      ),
      variant: opt(
        Schema.Literals(['gym', 'maison']).annotate({
          description: 'maison: the home variants (a weekend at the parents’); default gym',
        })
      ),
      dry_run: opt(
        Schema.Boolean.annotate({ description: 'Return the proposal without sending it' })
      ),
      allow_shared_days: opt(
        Schema.Boolean.annotate({
          description: 'Push even on a day that already holds a calendar entry',
        })
      ),
    }),
    handler: (input) =>
      Effect.gen(function* () {
        const day = input.week ?? addDays(mondayOf(yield* parisToday), 7)
        const proposal = yield* Strength.use((strength) =>
          strength.week(day, input.variant ?? 'gym')
        )
        const answer = proposalOf(proposal)
        if (input.dry_run === true) {
          return {
            dry_run: true,
            ...answer,
            workouts: Arr.map(proposal.sessions, (session) => {
              const built = buildWorkout(session.workout)
              return built.ok
                ? { schedule: [session.day], steps: built.steps, payload: built.payload }
                : { schedule: [session.day], errors: built.errors }
            }),
          }
        }
        const shared = Arr.filter(proposal.sessions, (session) => session.warning !== null)
        if (shared.length > 0 && input.allow_shared_days !== true) {
          return yield* new StrengthError({
            message: `Nothing pushed: ${pipe(
              shared,
              Arr.map((session) => `${session.day} (${session.warning ?? ''})`),
              Arr.join(' ; ')
            )}. Pass allow_shared_days, or place the week again once the calendar changed.`,
          })
        }
        // Every session checked at once (it builds, its name is new, its day free in Garmin's
        // calendar now): none pushed when one is refused
        const pushed = yield* GarminWorkouts.use((workouts) =>
          workouts.createAll(
            Arr.map(proposal.sessions, (session) => ({
              input: session.workout,
              schedule: [session.day],
            })),
            { allow_shared_days: input.allow_shared_days }
          )
        )
        return { ...answer, pushed }
      }),
  }
)

// --- The workouts on the watch: these change the user's real Garmin Connect account

const createWorkout = tool(
  {
    name: 'create_workout',
    title: 'Create a workout on the watch',
    description: `Create a structured workout in the Garmin Connect library (runs with pace or HR targets, warm-up, cool-down, repeats; strength circuits from find_exercises) and schedule it on dates. One workout a day: a date holding one is refused unless allow_shared_days, a past date always; a name already in the library is refused unless allow_duplicate_name. dry_run: the requests and steps, nothing sent. Returns workout_id, scheduled and planned, read back. Naming and steps: guide workouts. ${WATCH}`,
    method: 'POST',
    path: '/workouts',
    tags: ['workouts'],
    readOnly: false,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      ...WorkoutSchema.fields,
      schedule: opt(
        Schema.Array(Day).annotate({
          description: 'Dates to schedule it on (YYYY-MM-DD); none: library only',
        })
      ),
      dry_run: opt(
        Schema.Boolean.annotate({ description: 'Return the requests without sending them' })
      ),
      allow_duplicate_name: opt(
        Schema.Boolean.annotate({
          description: 'Create it even if a workout has this name already',
        })
      ),
      allow_shared_days: opt(AllowShared),
    }),
    handler: ({ schedule, dry_run, allow_duplicate_name, allow_shared_days, ...workout }) =>
      GarminWorkouts.use((workouts) =>
        workouts.create(workout, { schedule, dry_run, allow_duplicate_name, allow_shared_days })
      ),
  }
)

const scheduleWorkout = tool(
  {
    name: 'schedule_workout',
    title: 'Schedule a workout on the watch',
    description: `Schedule a workout of the library (its workout_id: list_workouts, planned_workouts) on one more date of the Garmin calendar. A past date is refused, and so is a date that already holds a workout unless allow_shared_days. ${WATCH} dry_run: true returns the request without sending it. Returns the calendar entries of that day, read back.`,
    method: 'POST',
    path: '/workouts/{workout_id}/schedule',
    tags: ['workouts'],
    readOnly: false,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      workout_id: Id,
      date: Day,
      dry_run: opt(Schema.Boolean),
      allow_shared_days: opt(AllowShared),
    }),
    handler: (input) => GarminWorkouts.use((workouts) => workouts.schedule(input)),
  }
)

const moveWorkout = tool(
  {
    name: 'move_workout',
    title: 'Move a workout to another day',
    description: `Move one calendar entry to another day (a missed or swapped session). Name it exactly, as unschedule_workout: schedule_id (planned_workouts), its exact name and its day (from), checked against Garmin's calendar first. to: never past, and refused when it holds a workout unless allow_shared_days. It schedules the workout on to, then removes the old entry. dry_run: the entry read back and the requests, nothing sent. Returns moved (with new_schedule_id), planned_from, planned_to. ${WATCH}`,
    method: 'POST',
    path: '/calendar/{schedule_id}/move',
    tags: ['workouts'],
    readOnly: false,
    // It removes the old entry, as unschedule_workout does
    destructive: true,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      schedule_id: Id.annotate({ description: "The calendar entry's id (planned_workouts.id)" }),
      name: Schema.String.annotate({ description: "The workout's exact name on that entry" }),
      from: Day.annotate({ description: 'Its day now, YYYY-MM-DD' }),
      to: Day.annotate({ description: 'Its new day, YYYY-MM-DD' }),
      dry_run: opt(Schema.Boolean),
      allow_shared_days: opt(AllowShared),
    }),
    handler: (input) => GarminWorkouts.use((workouts) => workouts.move(input)),
  }
)

const unscheduleWorkout = tool(
  {
    name: 'unschedule_workout',
    title: 'Remove a workout from the calendar',
    description: `Remove one calendar entry from the Garmin calendar (the workout stays in the library). Name it exactly: its schedule_id (planned_workouts' id), its date and its workout's name, checked against Garmin's calendar before anything is removed. One entry per call, never by pattern. ${WATCH} dry_run: true returns the request without sending it.`,
    method: 'DELETE',
    path: '/calendar/{schedule_id}',
    tags: ['workouts'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      schedule_id: Id.annotate({ description: "The calendar entry's id (planned_workouts.id)" }),
      date: Day,
      name: Schema.String.annotate({ description: "The workout's exact name on that entry" }),
      dry_run: opt(Schema.Boolean),
    }),
    handler: (input) => GarminWorkouts.use((workouts) => workouts.unschedule(input)),
  }
)

const deleteWorkout = tool(
  {
    name: 'delete_workout',
    title: 'Delete a workout from the watch',
    description: `Delete one workout from the Garmin Connect library, with every calendar entry that schedules it. Name it exactly: its workout_id and its exact name, checked against Garmin before anything is deleted. One workout per call, never by pattern. ${WATCH} dry_run: true returns the request and the calendar entries that would go, without sending it.`,
    method: 'DELETE',
    path: '/workouts/{workout_id}',
    tags: ['workouts'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      workout_id: Id,
      name: Schema.String.annotate({ description: "The workout's exact name" }),
      dry_run: opt(Schema.Boolean),
    }),
    handler: (input) => GarminWorkouts.use((workouts) => workouts.remove(input)),
  }
)

const listWorkouts = tool(
  {
    name: 'list_workouts',
    title: 'List the workout library',
    description:
      "The workouts of the user's Garmin Connect library (scheduled or not), newest first: workout_id, name, sport, estimated minutes, created and updated. Read-only.",
    method: 'GET',
    path: '/workouts',
    tags: ['workouts'],
    readOnly: true,
    openWorld: true,
  },
  {
    input: Schema.Struct({
      name_contains: opt(Schema.String.annotate({ description: 'Case-insensitive' })),
      limit: opt(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1000 })).annotate({
          description: 'Default 100, at most 1000',
        })
      ),
    }),
    handler: (input) =>
      Effect.map(
        GarminWorkouts.use((workouts) => workouts.library(input)),
        (workouts) => ({ workouts })
      ),
  }
)

const findExercisesTool = tool(
  {
    name: 'find_exercises',
    title: 'Find strength exercises',
    description:
      "Search Garmin's catalog of strength exercises (1527, its workout editor's) for create_workout: every word must match the name or the keys, e.g. 'side plank', 'superman', 'calf raise'. Returns the name (create_workout's exercise) and the category and exercise_name keys, the closest first.",
    method: 'GET',
    path: '/exercises',
    tags: ['workouts'],
    readOnly: true,
    openWorld: false,
  },
  {
    input: Schema.Struct({
      query: Schema.String,
      limit: opt(
        Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 })).annotate({
          description: 'Default 25, at most 200',
        })
      ),
    }),
    handler: (input) =>
      Effect.sync(() => ({
        exercises: Arr.map(findExercises(input.query, input.limit ?? 25), (entry) => ({
          name: entry.name,
          category: entry.category,
          exercise_name: entry.exercise,
        })),
      })),
  }
)

// --- The courses on the watch: routes to follow, from a GPX (these change the real account too)

const createCourse = tool(
  {
    name: 'create_course',
    title: 'Send a course to the watch',
    description: `Create a private course (a route the watch guides along, with its elevation) on Garmin Connect from a GPX and send it to each watch that takes courses. gpx: a race's slug or a .gpx file inside data/ (e.g. data/gpx/…); name; activity. A course of the same name is refused. dry_run: reads the GPX and the watches, returns the requests, nothing sent. Returns the course id, distance, whether the altitudes were kept, the watches it was sent to. Details: guide races. ${WATCH}`,
    method: 'POST',
    path: '/courses',
    tags: ['courses'],
    readOnly: false,
    openWorld: true,
    feature: 'races',
  },
  {
    input: Schema.Struct({
      gpx: Schema.String.annotate({
        description: "A race's slug, or a .gpx file of data/ (data/gpx/…, data/races/…)",
      }),
      name: Schema.String.check(Schema.isPattern(/\S/u)).annotate({
        description:
          'The course\'s name on Connect and the watch, e.g. "Boucle des parents 4,6 km"',
      }),
      activity: Schema.Literals(COURSE_ACTIVITIES),
      dry_run: opt(
        Schema.Boolean.annotate({ description: 'Return the requests without sending them' })
      ),
    }),
    handler: (input) => GarminCourses.use((courses) => courses.create(input)),
  }
)

const listCourses = tool(
  {
    name: 'list_courses',
    title: 'List the courses',
    description:
      "The courses of the user's Garmin Connect account, newest first: course_id, name, activity, private or not, distance, elevation gain, created. Read-only.",
    method: 'GET',
    path: '/courses',
    tags: ['courses'],
    readOnly: true,
    openWorld: true,
    feature: 'races',
  },
  {
    handler: () =>
      Effect.map(
        GarminCourses.use((courses) => courses.list),
        (courses) => ({ courses })
      ),
  }
)

const deleteCourse = tool(
  {
    name: 'delete_course',
    title: 'Delete a course',
    description: `Delete one course from the user's Garmin Connect account. Name it exactly: its course_id (list_courses) and its exact name, checked against Garmin before anything is deleted. One course per call, never by pattern. A course created seconds ago can answer "rate limiting" (Garmin's lock while it prepares the course): try again in a minute. ${WATCH} dry_run: true returns the request without sending it.`,
    method: 'DELETE',
    path: '/courses/{course_id}',
    tags: ['courses'],
    readOnly: false,
    destructive: true,
    idempotent: true,
    openWorld: true,
    feature: 'races',
  },
  {
    input: Schema.Struct({
      course_id: Id,
      name: Schema.String.annotate({ description: "The course's exact name" }),
      dry_run: opt(Schema.Boolean),
    }),
    handler: (input) => GarminCourses.use((courses) => courses.remove(input)),
  }
)

const all = [
  listActivities,
  getActivity,
  compareRuns,
  dailyReadiness,
  morningCheck,
  sleepInsights,
  weeklyLoad,
  plannedWorkouts,
  syncStatus,
  syncNow,
  guide,
  schema,
  sql,
  logNote,
  journalTool,
  deleteNote,
  bodyHistoryTool,
  setStatus,
  statusTool,
  deleteStatus,
  logCaffeine,
  caffeineToday,
  deleteCaffeine,
  caffeineVsSleep,
  logMeal,
  deleteMeal,
  listRaces,
  getRace,
  addRace,
  planRace,
  nutritionPlan,
  setNutritionPlan,
  nutritionToday,
  supplementsTool,
  setSupplements,
  strengthProgram,
  setStrengthProgram,
  strengthHistory,
  scheduleStrength,
  createWorkout,
  scheduleWorkout,
  moveWorkout,
  unscheduleWorkout,
  deleteWorkout,
  listWorkouts,
  findExercisesTool,
  createCourse,
  listCourses,
  deleteCourse,
] as const

// What the MCP tells every client first (its server instructions): who it serves, the house rules,
// where a morning and a weekly review start. The same for every client: the tools of an optional
// part are named as "those listed".
export const INSTRUCTIONS = `You are the staff of one endurance athlete (coach, physio, strength coach, nutritionist, sleep and recovery, analyst, race manager), working from their own data: Garmin, a Withings scale, and the parts of this app they turned on (journal, body map, sleep, caffeine, races, nutrition, strength).
- Reply in French. Days and clocks are Europe/Paris.
- Only the tools listed exist: a part of the app that is off has none, nor a guide topic. Never suggest a tool that is not listed.
- Read before you write: check the data (and sync_status when it looks stale) before advising.
- Agree with the athlete before any write to Garmin (workouts, courses) or to a plan (nutrition, supplements, strength, races); use dry_run to show what would change. Writes to the journal, caffeine and meals log what the athlete just told you.
- A morning starts with morning_check when it is listed, the home page's own verdict and decision: give its decision.text as it is, then its why; go deeper (those listed of sleep_insights, body_history and caffeine_today) only when asked. When the athlete says they are ill, injured or away, set_status. Without morning_check, a morning starts with daily_readiness and planned_workouts, then those listed of sleep_insights, journal (or body_history) and caffeine_today.
- Move a session only after a yes, with move_workout (to the day the decision names, when it names one).
- A weekly review: weekly_load, planned_workouts and list_activities, then those listed of strength_history, body_history and nutrition_today.
- The long reference texts (the data model for sql, how each analysis is computed) are in guide: read a topic before answering in depth on it.
- Associations in the data are not causes; a pain is triaged, never diagnosed.`

// The services the tools need
export type PublicServices = ToolServices<typeof all>

// The public API: the MCP's tools, /api's operations. One element type, so what serves them
// (Mcp.layer, Rest.layer) infers the services of them all.
export const tools: ReadonlyArray<Tool<PublicServices, ToolFailures<typeof all>>> = all
