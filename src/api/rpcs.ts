import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'

import { CaffeineIntakeJson, ClockSchema, InstantSchema, Mg } from '../caffeine/intake.ts'
import type { CaffeineIntake } from '../caffeine/intake.ts'
import { SettingsJson } from '../features.ts'
import { JournalNoteJson, NoteBodyJson } from '../journal/note.ts'
import type { JournalNote } from '../journal/note.ts'
import { MealJson } from '../meals/meal.ts'
import type { Meal } from '../meals/meal.ts'
import type { AreaProgress } from '../races/areas.ts'
import { SlugSchema } from '../races/slug.ts'
import { ExerciseId, LOG_SOURCES, SessionLogJson } from '../strength/log.ts'

import { ANALYSIS_PERIODS, NUTRITION_SPANS, RUNS_SPANS, SLEEP_PERIODS } from './periods.ts'
import type {
  AccessView,
  ActivitiesView,
  ActivityView,
  AnalysesView,
  AreaView,
  BodyHistoryView,
  CaffeineView,
  ConnectionsView,
  DashboardView,
  LoginAnswer,
  NutritionView,
  ProjectionsView,
  RacesView,
  RaceView,
  RunsView,
  SleepView,
  StrengthLibraryView,
  StrengthRunView,
  StrengthView,
} from './views.ts'

// The web pages' calls (behind the web session): what their queries read and their buttons do,
// as an RPC group the browser and the server share. This module reaches the browser: it imports
// values only from modules that run there (schemas, constants), and types from anywhere.

// A call's answer as its handler built it: typed for the pages, sent as JSON without a schema of
// its own. Plain data only (no Date, no Map, no undefined in a list).
export const Json = <A>() => Schema.Unknown.pipe(Schema.refine((_answer): _answer is A => true))

// What a call refuses with: a message for the user (see tool.ts's refusalOf)
export class Refused extends Schema.TaggedError<Refused>()('Refused', {
  status: Schema.Literals([400, 404, 500]),
  message: Schema.String,
}) {}

const Text = (max: number) => Schema.String.check(Schema.isMaxLength(max))
const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))
const Variant = Schema.Literals(['gym', 'maison'])
const opt = Schema.optionalKey

// A race's course or a past run's track, whose map area is downloaded
const AreaTarget = Schema.Union([
  Schema.Struct({ race: SlugSchema }),
  Schema.Struct({ activity: Schema.Int.check(Schema.isGreaterThan(0)) }),
])

export class WebRpcs extends RpcGroup.make(
  Rpc.make('Settings', { success: SettingsJson }),
  Rpc.make('SaveSettings', { payload: SettingsJson, success: SettingsJson }),

  // The home page: the dashboard, the Garmin session and its syncs, today's caffeine
  Rpc.make('Dashboard', { success: Json<DashboardView>(), error: Refused }),

  // The connection page: Garmin's session and its syncs, Withings
  Rpc.make('Connections', { success: Json<ConnectionsView>(), error: Refused }),
  Rpc.make('GarminLogin', {
    payload: { email: Text(512), password: Text(512) },
    success: Json<LoginAnswer>(),
    error: Refused,
  }),
  Rpc.make('GarminMfa', {
    payload: { id: Text(64), code: Text(16) },
    success: Json<LoginAnswer>(),
    error: Refused,
  }),
  Rpc.make('GarminLogout', { error: Refused }),
  Rpc.make('WithingsLogout', { error: Refused }),
  // Garmin and Withings synced now, in the background
  Rpc.make('SyncNow', { error: Refused }),
  // The whole history, from the oldest activity: in the background, resumed until it completes
  Rpc.make('Backfill', { error: Refused }),

  Rpc.make('Runs', {
    payload: { span: Schema.Literals(RUNS_SPANS) },
    success: Json<RunsView>(),
    error: Refused,
  }),
  // Every activity, of one sport when asked (a Connect type: letters and underscores)
  Rpc.make('Activities', {
    payload: { sport: Schema.NullOr(Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/u))) },
    success: Json<ActivitiesView>(),
    error: Refused,
  }),
  // An activity with its map's tiles; null when there is none of that id
  Rpc.make('Activity', {
    payload: { id: Schema.Int.check(Schema.isGreaterThan(0)) },
    success: Json<ActivityView>(),
    error: Refused,
  }),
  Rpc.make('Sleep', {
    payload: { days: Schema.Literals(SLEEP_PERIODS) },
    success: Json<SleepView>(),
    error: Refused,
  }),
  // When the user ate (the sleep page's card): the meal as saved
  Rpc.make('LogMeal', {
    payload: {
      kind: MealJson.fields.kind,
      day: opt(Day),
      time: opt(ClockSchema),
      note: opt(MealJson.fields.note),
    },
    success: Json<Meal>(),
    error: Refused,
  }),
  Rpc.make('DeleteMeal', {
    payload: { time: InstantSchema },
    success: Json<Meal>(),
    error: Refused,
  }),

  // The weight trend over the span (days), today's target and the phase
  Rpc.make('Nutrition', {
    payload: { span: Schema.Literals(NUTRITION_SPANS) },
    success: Json<NutritionView>(),
    error: Refused,
  }),

  // The Renfo page: the programme, the week placed, the sessions done, the pains against the week
  Rpc.make('Strength', {
    payload: { variant: Variant },
    success: Json<StrengthView>(),
    error: Refused,
  }),
  // The session player: a session's steps, its exercises and their next loads; null when there
  // is no session of that id
  Rpc.make('StrengthRun', {
    payload: {
      source: Schema.Literals(LOG_SOURCES),
      id: Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,40}$/u)),
      variant: Variant,
    },
    success: Json<StrengthRunView>(),
    error: Refused,
  }),
  // Every exercise the app runs, with how it is shown done (the exercises' page)
  Rpc.make('StrengthLibrary', { success: Json<StrengthLibraryView>(), error: Refused }),
  // A session done in the player, into the logbook (its file, then its rows)
  Rpc.make('StrengthSave', { payload: SessionLogJson, error: Refused }),
  // A session of the logbook removed, by its time
  Rpc.make('StrengthDelete', { payload: { time: InstantSchema }, error: Refused }),
  // A machine's settings (its seat, its pin; its load steps), empty to forget them
  Rpc.make('StrengthMachine', {
    payload: {
      exercise: ExerciseId,
      note: Schema.NullOr(Text(200)),
      step_kg: Schema.NullOr(Schema.Finite.check(Schema.isBetween({ minimum: 0.25, maximum: 25 }))),
    },
    error: Refused,
  }),

  Rpc.make('Races', { success: Json<RacesView>(), error: Refused }),
  // A race with its course for the map and the profile; null when there is none of that slug
  Rpc.make('Race', {
    payload: { slug: SlugSchema },
    success: Json<RaceView>(),
    error: Refused,
  }),
  // A map area of IGN relief and photos: how its download goes (none before one since the
  // server started), and the download started in the background
  Rpc.make('Area', {
    payload: { target: AreaTarget },
    success: Json<AreaProgress | null>(),
    error: Refused,
  }),
  Rpc.make('BuildArea', {
    payload: { target: AreaTarget },
    success: Json<AreaView>(),
    error: Refused,
  }),

  // The /projections page: where the last weeks lead by the next race, and the load where the
  // planned sessions take it
  Rpc.make('Projections', { success: Json<ProjectionsView>(), error: Refused }),
  // The /analyses page: what the nights say against bedtime, duration, the day before's load,
  // dinner, the notes and the caffeine left at bedtime
  Rpc.make('Analyses', {
    payload: { days: Schema.Literals(ANALYSIS_PERIODS) },
    success: Json<AnalysesView>(),
    error: Refused,
  }),

  // The /cafe page: 30 days of caffeine, today's curve, the nights compared
  Rpc.make('Caffeine', { success: Json<CaffeineView>(), error: Refused }),
  // A drink with caffeine (the Café card): the intake as saved
  Rpc.make('LogCaffeine', {
    payload: {
      kind: CaffeineIntakeJson.fields.kind,
      mg: opt(Mg),
      day: opt(Day),
      time: opt(ClockSchema),
      note: opt(CaffeineIntakeJson.fields.note),
    },
    success: Json<CaffeineIntake>(),
    error: Refused,
  }),
  Rpc.make('DeleteCaffeine', {
    payload: { time: InstantSchema },
    success: Json<CaffeineIntake>(),
    error: Refused,
  }),

  // The body map: the pains pinned over the last days, and one more
  Rpc.make('BodyHistory', {
    payload: { days: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3650 })) },
    success: Json<BodyHistoryView>(),
    error: Refused,
  }),
  Rpc.make('LogNote', {
    payload: {
      day: opt(JournalNoteJson.fields.day),
      text: JournalNoteJson.fields.text,
      body: opt(NoteBodyJson),
    },
    success: Json<JournalNote>(),
    error: Refused,
  }),

  // The applications allowed on the MCP through OAuth, and the MCP's URL
  Rpc.make('Access', { success: Json<AccessView>(), error: Refused }),
  Rpc.make('RevokeAccess', { payload: { id: Text(64) }, error: Refused })
) {}
