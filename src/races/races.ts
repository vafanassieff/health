import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Order,
  Path,
  Result,
  Schema,
  Semaphore,
  Array as Arr,
  String as Str,
  pipe,
} from 'effect'
import type { SqlError } from 'effect/sql'

import { addDays, parisToday } from '../days.ts'
import { Database } from '../db.ts'
import { writeAtomic } from '../files.ts'

import { Areas } from './areas.ts'
import { courseOf, equivalentM, plausible, profileOf, segmentCourse, totals } from './course.ts'
import type { Course } from './course.ts'
import { gpxOf, parseGpx } from './gpx.ts'
import type { Fix } from './gpx.ts'
import { bestEffort } from './pacing.ts'
import type { Run, Timeline } from './pacing.ts'
import {
  planFile,
  RaceError,
  RaceFactsJson,
  RacePlanJson,
  racePaths,
  raceTimes,
  raceView,
  SlugSchema,
  slugOf,
} from './race.ts'
import type { FactsInput, PlanInput, RaceFacts, RaceSummary, RaceView, Slug } from './race.ts'
import { Terrain } from './terrain.ts'
import type { TerrainError } from './terrain.ts'
import { demFor, orthoFor } from './terrarium.ts'
import type { Dem, Ortho } from './terrarium.ts'

// The races (data/races/, the source of truth, as data/journal): written here, then read and
// computed on each request, never copied into SQLite (a plan written shows at once, and
// `ingest --rebuild` has nothing to rebuild). The prediction reads the user's runs of the last year.
// A course written (a new race, or its GPX replaced) starts the download of its map area: IGN's
// relief and photos around it (areas.ts), in the background. A race's GPX is a public course.

export type ListedRace =
  | ({ readonly _tag: 'Race' } & RaceSummary)
  | { readonly _tag: 'Broken'; readonly slug: Slug; readonly problem: string }

export interface RaceDetail {
  readonly view: RaceView
  readonly course: Course
  readonly dem: Dem
  // The aerial photos of the area holding the course, else none
  readonly ortho: Ortho | null
  // The predicted time at each course point, without a reference run none
  readonly times: Timeline | null
}

const decodeFacts = Schema.decodeUnknownEffect(Schema.fromJsonString(RaceFactsJson))
const decodePlan = Schema.decodeUnknownEffect(Schema.fromJsonString(RacePlanJson))
// The files as written: indented
const encodeFacts = Schema.encodeEffect(Schema.fromJsonString(RaceFactsJson, { space: 2 }))
const encodePlan = Schema.encodeEffect(Schema.fromJsonString(RacePlanJson, { space: 2 }))
const isSlug = Schema.is(SlugSchema)

export class Races extends Context.Service<
  Races,
  {
    readonly list: Effect.Effect<ReadonlyArray<ListedRace>, SqlError.SqlError>
    readonly get: (
      slug: Slug
    ) => Effect.Effect<Option.Option<RaceDetail>, SqlError.SqlError | RaceError>
    // A new race; refused when its slug is taken: never written over another
    readonly add: (race: {
      readonly facts: FactsInput
      readonly gpx: string
    }) => Effect.Effect<Slug, RaceError | TerrainError>
    // That race's facts replaced, and its course when a GPX is given
    readonly update: (
      slug: Slug,
      race: { readonly facts: FactsInput; readonly gpx?: string | undefined }
    ) => Effect.Effect<Slug, RaceError | TerrainError>
    readonly plan: (
      slug: Slug,
      plan: PlanInput
    ) => Effect.Effect<RaceView, RaceError | SqlError.SqlError>
  }
>()('health/Races') {
  static readonly layer = Layer.effect(
    Races,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const { sql } = yield* Database
      const terrain = yield* Terrain
      const areas = yield* Areas
      const dataDir = yield* Config.String('DATA_DIR')
      const lock = yield* Semaphore.make(1)
      // Where a file of data/ is on disk
      const onDisk = (file: string) => path.join(dataDir, file)

      const broken = (path: string, why: string) =>
        new RaceError({ reason: 'file', message: `${path} : ${why}` })

      // A file of data/, none when it is not there
      const read = (path: string) =>
        fs.readFileString(onDisk(path)).pipe(
          Effect.asSome,
          Effect.catchTag('PlatformError', (error) =>
            error.reason._tag === 'NotFound'
              ? Effect.succeedNone
              : Effect.fail(broken(path, error.message))
          )
        )

      const write = (path: string, text: string) =>
        writeAtomic(fs, onDisk(path), text).pipe(
          Effect.mapError((error) => broken(path, error.message))
        )

      // A JSON file of data/, as its codec writes it
      const writeJson = <A>(
        path: string,
        encode: (value: A) => Effect.Effect<string, Schema.SchemaError>,
        value: A
      ) =>
        encode(value).pipe(
          Effect.mapError((error) => broken(path, error.message)),
          Effect.flatMap((text) => write(path, `${text}\n`))
        )

      // The course of a GPX file's text, or why not
      const courseIn = (path: string, text: string): Effect.Effect<Course, RaceError> => {
        const course = Result.flatMap(parseGpx(text), courseOf)
        return Result.isSuccess(course)
          ? Effect.succeed(course.success)
          : Effect.fail(broken(path, course.failure))
      }

      // A race's three files, read and checked; none without its GPX
      const load = (slug: Slug) =>
        Effect.gen(function* () {
          const paths = racePaths(slug)
          const gpx = yield* read(paths.gpx)
          if (Option.isNone(gpx)) {
            return Option.none()
          }
          const factsText = yield* read(paths.facts)
          if (Option.isNone(factsText)) {
            return yield* broken(paths.facts, 'absent')
          }
          const facts = yield* decodeFacts(factsText.value).pipe(
            Effect.mapError((error) => broken(paths.facts, error.message))
          )
          const planText = yield* read(paths.plan)
          const plan = Option.isNone(planText)
            ? null
            : yield* decodePlan(planText.value).pipe(
                Effect.mapError((error) => broken(paths.plan, error.message))
              )
          const course = yield* courseIn(paths.gpx, gpx.value)
          return Option.some({ facts, plan, course })
        })

      // The running activities of 3 km or more since a day, with their flat-equivalent distance
      // (from their samples' altitudes; their distance without any)
      const runs = (since: string) =>
        Effect.gen(function* () {
          const activities = yield* sql<Omit<Run, 'equivalent_m'>>`
            SELECT id, day, name, moving_s, distance_m FROM activities
            WHERE sport LIKE '%running%' AND sport <> 'treadmill_running'
              AND day >= ${since} AND distance_m >= 3000 AND moving_s > 0`
          const samples = yield* sql<{ activity_id: number; distance: number; alt: number | null }>`
            SELECT s.activity_id, s.distance, s.alt FROM samples s
            JOIN activities a ON a.id = s.activity_id
            WHERE a.sport LIKE '%running%' AND a.sport <> 'treadmill_running'
              AND a.day >= ${since} AND a.distance_m >= 3000 AND s.distance IS NOT NULL
            ORDER BY s.activity_id, s.t`
          const traces = Map.groupBy(samples, (sample) => sample.activity_id)
          return Arr.map(activities, (run): Run => {
            const trace = traces.get(run.id) ?? []
            const profile = profileOf(
              Arr.map(trace, (sample) => sample.distance),
              Arr.map(trace, (sample) => sample.alt)
            )
            return {
              ...run,
              equivalent_m: profile === null ? run.distance_m : equivalentM(profile),
            }
          })
        })

      // The run the prediction starts from: the best of the last year
      const reference = Effect.gen(function* () {
        const today = yield* parisToday
        return bestEffort(yield* runs(addDays(today, -365)))
      })

      const get = Effect.fn('Races.get')(function* (slug: Slug) {
        const loaded = yield* load(slug)
        if (Option.isNone(loaded)) {
          return Option.none<RaceDetail>()
        }
        const { facts, plan, course } = loaded.value
        const best = yield* reference
        const view = raceView({ slug, facts, plan, course, reference: best })
        const { bbox } = totals(course)
        const dem = demFor(yield* terrain.areas, bbox)
        const ortho = orthoFor(yield* terrain.photos, bbox)
        const times = raceTimes({ course, plan, reference: best })
        return Option.some<RaceDetail>({ view, course, dem, ortho, times })
      })

      const list = Effect.gen(function* () {
        const names = yield* fs
          .readDirectory(onDisk('races'))
          .pipe(
            Effect.catch((error) =>
              error.reason._tag === 'NotFound'
                ? Effect.succeed([])
                : Effect.as(Effect.logWarning('races: data/races unreadable', error), [])
            )
          )
        const slugs = Arr.flatMap(names, (name) => {
          const slug = Str.endsWith(name, '.gpx') ? Str.slice(name, 0, -4) : ''
          return isSlug(slug) ? [slug] : []
        })
        const best = yield* reference
        const listed = yield* Effect.forEach(Arr.sort(slugs, Order.String), (slug) =>
          load(slug).pipe(
            Effect.map((loaded): Array<ListedRace> => {
              if (Option.isNone(loaded)) {
                return []
              }
              const { facts, plan, course } = loaded.value
              const { prediction, ...view } = raceView({
                slug,
                facts,
                plan,
                course,
                reference: best,
              })
              return [
                {
                  _tag: 'Race',
                  slug: view.slug,
                  name: view.name,
                  date: view.date,
                  km: view.km,
                  d_plus: view.d_plus,
                  d_minus: view.d_minus,
                  km_effort: view.km_effort,
                  planned: view.planned,
                  predicted_s: prediction?.total_s ?? null,
                },
              ]
            }),
            Effect.catchTag('RaceError', (error) =>
              Effect.succeed<Array<ListedRace>>([{ _tag: 'Broken', slug, problem: error.message }])
            )
          )
        )
        // By date, the broken ones last
        const all = listed.flat()
        return [
          ...pipe(
            all,
            Arr.filter((race) => race._tag === 'Race'),
            Arr.sortWith((race) => race.date, Order.String)
          ),
          ...Arr.filter(all, (race) => race._tag === 'Broken'),
        ]
      })

      // A GPX refused before its altitudes are fetched; and read back as stored
      const prepared = (text: string) =>
        Effect.gen(function* () {
          const fixes = Result.flatMap(parseGpx(text), plausible)
          if (Result.isFailure(fixes)) {
            return yield* new RaceError({ reason: 'gpx', message: fixes.failure })
          }
          const stored = yield* withAltitudes(fixes.success)
          const course = Result.flatMap(parseGpx(stored.text ?? text), courseOf)
          if (Result.isFailure(course)) {
            return yield* new RaceError({ reason: 'gpx', message: course.failure })
          }
          return { ...stored, course: course.success }
        })

      // A GPX's text as stored, and where its altitudes come from: as given when it has some,
      // else from the DEM (the file rewritten with them)
      const withAltitudes = (
        fixes: ReadonlyArray<Fix>
      ): Effect.Effect<{ text: string | null; elevation: RaceFacts['elevation'] }, TerrainError> =>
        Arr.some(fixes, (fix) => fix.ele !== null)
          ? Effect.succeed({ text: null, elevation: { source: 'gpx' as const } })
          : Effect.map(terrain.elevations(fixes), ({ metres, dem }) => ({
              text: gpxOf(Arr.map(fixes, (fix, i) => ({ ...fix, ele: metres[i] ?? 0 }))),
              elevation: { source: 'dem' as const, attribution: dem.attribution },
            }))

      const save = (slug: Slug, facts: FactsInput, gpx: string | undefined) =>
        Effect.gen(function* () {
          const paths = racePaths(slug)
          const stored = gpx === undefined ? null : yield* prepared(gpx)
          const elevation = stored?.elevation ?? (yield* storedElevation(slug))
          if (stored !== null) {
            yield* write(paths.gpx, stored.text ?? gpx ?? '')
          }
          const file: RaceFacts = { ...facts, elevation }
          yield* writeJson(paths.facts, encodeFacts, file)
          if (stored !== null) {
            yield* areas.build(yield* areas.raceArea(slug), totals(stored.course).bbox)
          }
          return slug
        })

      // Where the stored course's altitudes come from: its facts file's word on it alone
      const storedElevation = (slug: Slug) =>
        Effect.gen(function* () {
          const path = racePaths(slug).facts
          const text = yield* read(path)
          if (Option.isNone(text)) {
            return { source: 'gpx' as const }
          }
          const facts = yield* decodeFacts(text.value).pipe(
            Effect.mapError((error) =>
              broken(path, `${error.message} (renvoie le GPX avec add_race pour le réécrire)`)
            )
          )
          return facts.elevation
        })

      const exists = (slug: Slug) =>
        fs.exists(onDisk(racePaths(slug).gpx)).pipe(Effect.orElseSucceed(() => false))

      const add = Effect.fn('Races.add')(function* (race: {
        readonly facts: FactsInput
        readonly gpx: string
      }) {
        const slug = slugOf(race.facts.name, race.facts.date)
        if (slug === null) {
          return yield* new RaceError({ reason: 'file', message: 'nom sans lettre ni chiffre' })
        }
        if (yield* exists(slug)) {
          return yield* new RaceError({
            reason: 'exists',
            message: `La course ${slug} existe déjà : add_race avec slug pour la remplacer.`,
          })
        }
        return yield* save(slug, race.facts, race.gpx)
      }, lock.withPermits(1))

      const update = Effect.fn('Races.update')(function* (
        slug: Slug,
        race: { readonly facts: FactsInput; readonly gpx?: string | undefined }
      ) {
        if (!(yield* exists(slug))) {
          return yield* new RaceError({ reason: 'missing', message: `Pas de course ${slug}.` })
        }
        return yield* save(slug, race.facts, race.gpx)
      }, lock.withPermits(1))

      const plan = Effect.fn('Races.plan')(function* (slug: Slug, input: PlanInput) {
        const loaded = yield* load(slug)
        if (Option.isNone(loaded)) {
          return yield* new RaceError({ reason: 'missing', message: `Pas de course ${slug}.` })
        }
        const file = planFile(input, segmentCourse(loaded.value.course))
        if (Result.isFailure(file)) {
          return yield* new RaceError({ reason: 'plan', message: file.failure })
        }
        yield* lock.withPermits(1)(writeJson(racePaths(slug).plan, encodePlan, file.success))
        const best = yield* reference
        return raceView({ slug, ...loaded.value, plan: file.success, reference: best })
      })

      return Races.of({ list, get, add, update, plan })
    })
  )
}
