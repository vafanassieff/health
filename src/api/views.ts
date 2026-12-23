import { Effect, Option, Schema, Array as Arr, Number as Num } from 'effect'

import { Anatomy, readableCatalog } from '../anatomy/anatomy.ts'
import { Caffeine } from '../caffeine/caffeine.ts'
import { explain, GarminLogin } from '../garmin/login.ts'
import { GarminSync } from '../garmin/sync.ts'
import { bodyHistory } from '../journal/history.ts'
import { Nutrition } from '../nutrition/nutrition.ts'
import { OAuth } from '../oauth/oauth.ts'
import type { GrantView } from '../oauth/oauth.ts'
import { runArea } from '../races/area.ts'
import { Areas } from '../races/areas.ts'
import { totals } from '../races/course.ts'
import { Races } from '../races/races.ts'
import type { Slug } from '../races/slug.ts'
import { Terrain } from '../races/terrain.ts'
import { boundsOf, demFor, orthoFor } from '../races/terrarium.ts'
import { Settings } from '../settings.ts'
import { Stats } from '../stats.ts'
import type { LogSource } from '../strength/log.ts'
import { Strength } from '../strength/strength.ts'
import { Tools } from '../tools.ts'
import { projections as projectionsTo } from '../vision/projections.ts'
import { withingsStatus } from '../withings/sync.ts'

import type { ANALYSIS_PERIODS, NUTRITION_SPANS, RUNS_SPANS, SLEEP_PERIODS } from './periods.ts'

// What the web pages read, built over the app's services: each view is one call of the pages'
// RPC group (rpcs.ts names them and types their answers from here, rpc.ts answers them). Plain
// JSON data only.

// sync_runs.warnings: the JSON array the sync wrote
const decodeWarnings = Schema.decodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)))
const warningsOf = (warnings: string | null) =>
  warnings === null ? Effect.succeed([]) : Effect.orDie(decodeWarnings(warnings))

export interface SyncRunView {
  readonly started_at: string
  readonly finished_at: string | null
  readonly ok: boolean | null
  readonly logged_out: boolean
  readonly account: string | null
  readonly files_written: number | null
  readonly warnings: ReadonlyArray<string>
  readonly error: string | null
}

const garminView = Effect.gen(function* () {
  const login = yield* GarminLogin
  const sync = yield* GarminSync
  const runs = yield* sync.recent(8).pipe(Effect.orElseSucceed(() => []))
  return {
    session: yield* login.status,
    syncing: yield* sync.running,
    // The whole history asked and not fetched yet (see sync.ts)
    backfilling: yield* sync.backfilling,
    runs: yield* Effect.forEach(runs, (run) =>
      Effect.map(warningsOf(run.warnings), (warnings): SyncRunView => ({
        started_at: run.started_at,
        finished_at: run.finished_at,
        ok: run.ok,
        logged_out: run.logged_out,
        account: run.account,
        files_written: run.files_written,
        warnings,
        error: run.error,
      }))
    ),
  }
})

// The home page: the dashboard, the Garmin session and its syncs, today's caffeine
export const dashboard = Effect.gen(function* () {
  const stats = yield* Stats
  return {
    dashboard: yield* stats.dashboard,
    garmin: yield* garminView,
    caffeine: yield* Caffeine.use((caffeine) => caffeine.today),
  }
})
export type DashboardView = Effect.Success<typeof dashboard>

// The connection page: Garmin's session and syncs, and Withings with the callback to register
// in its developer app, exactly
export const connections = (origin: string) =>
  Effect.all({ garmin: garminView, withings: withingsStatus }).pipe(
    Effect.map(({ garmin, withings }) => ({
      ...garmin,
      withings: { ...withings, redirect_uri: `${origin}/withings/callback` },
    }))
  )
export type ConnectionsView = Effect.Success<ReturnType<typeof connections>>
export type WithingsView = ConnectionsView['withings']

// A login's step as the form shows it: in, a code asked, or why not
export type LoginAnswer =
  | { readonly status: 'logged_in'; readonly account: string }
  | { readonly status: 'mfa'; readonly id: string; readonly method: string }
  | { readonly status: 'error'; readonly message: string }

export const garminLogin = (credentials: { readonly email: string; readonly password: string }) =>
  GarminLogin.use((login) => login.start(credentials)).pipe(
    Effect.map((step): LoginAnswer =>
      step._tag === 'LoggedIn'
        ? { status: 'logged_in', account: step.account.full_name ?? step.account.display_name }
        : { status: 'mfa', id: step.id, method: step.method }
    ),
    Effect.catch((error) =>
      Effect.succeed<LoginAnswer>({ status: 'error', message: explain(error) })
    )
  )

export const garminMfa = (id: string, code: string) =>
  GarminLogin.use((login) => login.mfa(id, code)).pipe(
    Effect.map((account): LoginAnswer => ({
      status: 'logged_in',
      account: account.full_name ?? account.display_name,
    })),
    Effect.catch((error) =>
      Effect.succeed<LoginAnswer>({ status: 'error', message: explain(error) })
    )
  )

export const runs = (span: (typeof RUNS_SPANS)[number]) => Stats.use((stats) => stats.runs(span))
export type RunsView = Effect.Success<ReturnType<typeof runs>>

// Every activity, of one sport when asked
export const activities = (sport: string | null) => Stats.use((stats) => stats.activities(sport))
export type ActivitiesView = Effect.Success<ReturnType<typeof activities>>

// An activity, and for its 3D map (when it has a route) the elevation tiles and the aerial photos
// of its area, as a race's; null when there is none of that id
export const activity = (id: number) =>
  Effect.gen(function* () {
    const found = yield* Stats.use((stats) => stats.activity(id))
    if (found === null) {
      return null
    }
    const { bounds } = found
    if (bounds === null) {
      return { ...found, dem: null, ortho: null }
    }
    const terrain = yield* Terrain
    return {
      ...found,
      dem: demFor(yield* terrain.areas, bounds),
      ortho: orthoFor(yield* terrain.photos, bounds),
    }
  })
export type ActivityView = Effect.Success<ReturnType<typeof activity>>

export const sleep = (days: (typeof SLEEP_PERIODS)[number]) =>
  Stats.use((stats) => stats.sleep(days))
export type SleepView = Effect.Success<ReturnType<typeof sleep>>

// The weight trend over the span (days), today's target and the phase
export const nutrition = (span: (typeof NUTRITION_SPANS)[number]) =>
  Nutrition.use((service) => service.view(span))
export type NutritionView = Effect.Success<ReturnType<typeof nutrition>>

// The Renfo page: the programme, the week placed, the sessions done, the pains against the week
export const strength = (variant: 'gym' | 'maison') =>
  Strength.use((service) => service.view(variant))
export type StrengthView = Effect.Success<ReturnType<typeof strength>>

// The session player: a session's steps, its exercises and their next loads; null when there is
// no session of that id
export const strengthRun = (source: LogSource, id: string, variant: 'gym' | 'maison') =>
  Strength.use((service) => service.run(source, id, variant))
export type StrengthRunView = Effect.Success<ReturnType<typeof strengthRun>>

// Every exercise the app runs, with how it is shown done (the exercises' page)
export const strengthLibrary = Strength.use((service) => service.library)
export type StrengthLibraryView = Effect.Success<typeof strengthLibrary>

export const races = Races.use((service) => service.list)
export type RacesView = Effect.Success<typeof races>

// A race: get_race's view, its course point by point (every 25 m: lon, lat, altitude, metres
// from the start, predicted seconds or null) for the map and the profile, the elevation tiles
// to draw it on and the aerial photos to drape on them (or none), and the course's box for the
// map's first view; null when there is no race of that slug
export const race = (slug: Slug) =>
  Effect.map(
    Races.use((service) => service.get(slug)),
    Option.match({
      onNone: () => null,
      onSome: ({ view, course, dem, ortho, times }) => ({
        view,
        dem,
        ortho,
        bounds: boundsOf(course),
        track: Arr.map(
          course,
          (p, i) =>
            [
              Num.round(p.lon, 6),
              Num.round(p.lat, 6),
              Num.round(p.ele, 1),
              Math.round(p.d),
              times === null ? null : Math.round(times.t[i] ?? 0),
            ] as const
        ),
      }),
    })
  )
export type RaceView = Effect.Success<ReturnType<typeof race>>

// The /cafe page: 30 days of caffeine, today's curve, the nights compared
export const caffeine = Caffeine.use((service) => service.page)
export type CaffeineView = Effect.Success<typeof caffeine>

// The /projections page: the next race's time and the weight if the last weeks go on, the load
// where the planned sessions take it. The races are read while their part is on only: off, the
// time is the marathon's, carried nowhere.
export const projections = Effect.gen(function* () {
  const races = (yield* Settings.use((settings) => settings.enabled('races')))
    ? yield* Races.use((service) => service.list)
    : []
  return yield* projectionsTo(races)
})
export type ProjectionsView = Effect.Success<typeof projections>

// The /analyses page: the nights against bedtime, duration, regularity, the training load of the
// day before, dinner and the notes, and against the caffeine left at bedtime
export const analyses = (days: (typeof ANALYSIS_PERIODS)[number]) =>
  Effect.all({
    sleep: Stats.use((stats) => stats.sleepInsights(days)),
    caffeine: Caffeine.use((service) => Effect.map(service.sleep, (sleep) => sleep.comparison)),
  })
export type AnalysesView = Effect.Success<ReturnType<typeof analyses>>

// A map area of IGN relief and photos (races/areas.ts): a race's course or a past run's track,
// named by the server and boxed from its own course or track, never from anything the page sends
export type AreaTarget = { readonly race: Slug } | { readonly activity: number }

const nameOf = (areas: Areas['Service'], target: AreaTarget) =>
  'race' in target ? areas.raceArea(target.race) : Effect.succeed(runArea(target.activity))

// The box of the course or the track; none without one
const boxOf = (target: AreaTarget) =>
  'race' in target
    ? Effect.map(
        Races.use((service) => service.get(target.race)),
        Option.match({ onNone: () => null, onSome: ({ course }) => totals(course).bbox })
      )
    : Effect.map(
        Stats.use((stats) => stats.activity(target.activity)),
        (found) => found?.bounds ?? null
      )

// How the area's download goes: none before one since the server started
export const area = (target: AreaTarget) =>
  Areas.use((areas) => Effect.flatMap(nameOf(areas, target), (name) => areas.progress(name)))

// The area downloaded, in the background (only what no local area holds yet): its progress,
// none for a race or an activity without a course or a route
export const buildArea = (target: AreaTarget) =>
  Effect.gen(function* () {
    const bbox = yield* boxOf(target)
    if (bbox === null) {
      return null
    }
    return yield* Areas.use((areas) =>
      Effect.flatMap(nameOf(areas, target), (name) => areas.build(name, bbox))
    )
  })
export type AreaView = Effect.Success<ReturnType<typeof buildArea>>

// The applications allowed on the MCP through OAuth (see oauth/oauth.ts), and the MCP's URL to
// give to a client
export interface AccessView {
  readonly mcp: string
  readonly grants: ReadonlyArray<GrantView>
}

export const access = (origin: string) =>
  Effect.map(
    OAuth.use((oauth) => oauth.grants),
    (grants): AccessView => ({ mcp: `${origin}/mcp`, grants })
  )

// The pains pinned on the body map over the last `days` days, by day and by structure
export const bodyHistoryOf = (days: number) =>
  Effect.gen(function* () {
    const { from, to, notes } = yield* Tools.use((tools) => tools.bodyNotes(days))
    const catalog = yield* Anatomy.use(readableCatalog)
    return bodyHistory({ from, to }, notes, catalog)
  })
export type BodyHistoryView = Effect.Success<ReturnType<typeof bodyHistoryOf>>
