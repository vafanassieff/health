import { describe, expect, layer } from '@effect/vitest'
import {
  Context,
  Effect,
  FileSystem,
  Layer,
  Order,
  Path,
  Schema,
  String as Str,
  pipe,
  Array as Arr,
  Option,
  Record as Rec,
} from 'effect'
import { HttpRouter } from 'effect/http'

import { anatomyCatalog, dataDir, put, testLayer } from '../../test/fixtures.ts'
import { gpxText, syntheticCourse } from '../../test/races.ts'
import { Services } from '../app.ts'
import { addDays, mondayOf, parisToday } from '../days.ts'
import { FEATURES } from '../features.ts'
import type { Feature } from '../features.ts'
import { GarminSession } from '../garmin/session.ts'
import { Ingest } from '../ingest.ts'
import { DEFAULT_PLAN, PLAN_PATH } from '../nutrition/plan.ts'
import { Settings } from '../settings.ts'
import { DEFAULT_PROGRAM, phaseOn, PROGRAM_PATH } from '../strength/program.ts'

import { GUIDE_TOPICS } from './guide.ts'
import * as Mcp from './mcp.ts'
import { INSTRUCTIONS, syncAnswer, tools } from './public.ts'
import * as Rest from './rest.ts'

// Every optional part of the app on, but while a test turns some off (see `withFeatures`)
let features: ReadonlyArray<Feature> = FEATURES
const settings = Layer.succeed(
  Settings,
  Settings.of({
    get: Effect.sync(() => ({ theme: 'classic', features })),
    enabled: (feature) => Effect.sync(() => features.includes(feature)),
    set: (next) =>
      Effect.sync(() => {
        features = next.features
        return next
      }),
  })
)

// The public tools over the app's services on a test database: the data tools run for real, the
// Garmin ones are not called (any HTTP request dies)
const App = Layer.merge(testLayer(Services), settings)

// The MCP and /api as the server answers them, over the app's services
class Server extends Context.Service<Server, (request: Request) => Promise<Response>>()(
  'test/api/public/Server'
) {
  static readonly layer = Layer.effect(
    Server,
    Effect.gen(function* () {
      const services = Layer.succeedContext(yield* Effect.context<Layer.Success<typeof App>>())
      const server = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(
            Layer.mergeAll(
              Mcp.layer(tools, { instructions: INSTRUCTIONS }),
              Rest.layer(tools)
            ).pipe(Layer.provide(services)),
            { disableLogger: true }
          )
        ),
        ({ dispose }) => Effect.promise(dispose)
      )
      return server.handler
    })
  )
}

const HOST = 'garmin.test'
const ORIGIN = `https://${HOST}`

// A request as the TLS proxy hands it over: the Host header names the site
const request = (
  path: string,
  {
    headers = {},
    ...init
  }: { method?: string; headers?: Record<string, string>; body?: string } = {}
) =>
  Effect.flatMap(Server, (handle) =>
    Effect.promise(() =>
      handle(new Request(`${ORIGIN}${path}`, { ...init, headers: { host: HOST, ...headers } }))
    )
  )

const Json = Schema.fromJsonString(Schema.Unknown)
const encodeJson = Schema.encodeEffect(Json)
const decodeJson = Schema.decodeEffect(Json)

// A response's JSON body
const json = (response: Response) => Effect.promise((): Promise<unknown> => response.json())

// One JSON-RPC exchange with the MCP, as a 2026-07-28 client: no session, each request says who
// asks, and its headers repeat what it calls
const mcp = Effect.fnUntraced(function* (
  method: string,
  params: { readonly name?: string; readonly arguments?: object } = {}
) {
  const response = yield* request('/mcp', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2026-07-28',
      'mcp-method': method,
      ...(params.name === undefined ? {} : { 'mcp-name': params.name }),
    },
    body: yield* encodeJson({
      jsonrpc: '2.0',
      id: 1,
      method,
      params: {
        ...params,
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    }),
  })
  const text = yield* Effect.promise(() => response.text())
  const answer = Str.startsWith(text, '{')
    ? text
    : Str.slice(
        pipe(
          text,
          Str.split('\n'),
          Arr.findFirst((line) => Str.startsWith(line, 'data:')),
          Option.getOrUndefined
        ) ?? '',
        5
      )
  return (yield* decodeJson(answer)) as { result?: Record<string, unknown>; error?: unknown }
})

// A tool's answer: its JSON, or the message of its refusal
const call = Effect.fnUntraced(function* (name: string, args: object) {
  const { result } = (yield* mcp('tools/call', { name, arguments: args })) as {
    result: { isError?: boolean; content: Array<{ text: string }> }
  }
  const text = result.content[0]?.text ?? 'null'
  return result.isError === true
    ? { isError: true, message: text }
    : { isError: false, data: yield* decodeJson(text) }
})

// A refusal the caller can act on (a 400 on /api), not the server failing: it has its own message
const refusal = {
  isError: true,
  message: expect.not.stringContaining('The server could not answer'),
}

interface ListedTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: {
    readonly properties?: Record<string, unknown>
    readonly required?: Array<string>
  }
  readonly annotations: Record<string, boolean>
}

const listed = Effect.map(
  mcp('tools/list'),
  (answer) => answer.result as { tools: Array<ListedTool> }
)

// The data model's first line (guide data_model): what each write does
const firstLine = Effect.map(call('guide', { topic: 'data_model' }), (answer) =>
  Arr.headNonEmpty(Str.split((answer.data as { text: string }).text, '\n'))
)

// The app with only these optional parts on, for the time of `use`
const withFeatures = <A, E, R>(on: ReadonlyArray<Feature>, use: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      features = on
    }),
    () => use,
    () =>
      Effect.sync(() => {
        features = FEATURES
      })
  )

// The real clock: the tools' periods end today
layer(Server.layer.pipe(Layer.provideMerge(App)), { excludeTestServices: true })((test) => {
  describe('the MCP', () => {
    test.effect('lists the tools by their names, with their inputs and what they change', () =>
      Effect.gen(function* () {
        const { tools } = yield* listed
        const byName = Rec.fromEntries(Arr.map(tools, (tool) => [tool.name, tool]))
        const inputOf = (name: string): ListedTool['inputSchema'] => byName[name]?.inputSchema ?? {}
        const hintsOf = (name: string) => byName[name]?.annotations
        expect(Arr.sort(Rec.keys(byName), Order.String)).toStrictEqual([
          'add_race',
          'body_history',
          'caffeine_today',
          'caffeine_vs_sleep',
          'compare_runs',
          'create_course',
          'create_workout',
          'daily_readiness',
          'delete_caffeine',
          'delete_course',
          'delete_meal',
          'delete_note',
          'delete_status',
          'delete_workout',
          'find_exercises',
          'get_activity',
          'get_race',
          'guide',
          'journal',
          'list_activities',
          'list_courses',
          'list_races',
          'list_workouts',
          'log_caffeine',
          'log_meal',
          'log_note',
          'morning_check',
          'move_workout',
          'nutrition_plan',
          'nutrition_today',
          'plan_race',
          'planned_workouts',
          'schedule_strength',
          'schedule_workout',
          'schema',
          'set_nutrition_plan',
          'set_status',
          'set_strength_program',
          'set_supplements',
          'sleep_insights',
          'sql',
          'status',
          'strength_history',
          'strength_program',
          'supplements',
          'sync_now',
          'sync_status',
          'unschedule_workout',
          'weekly_load',
        ])
        // The web pages' calls are not tools
        expect(Arr.some(tools, (tool) => Str.startsWith(tool.name, 'web'))).toBe(false)
        expect(Rec.keys(inputOf('create_workout').properties ?? {})).toStrictEqual([
          'name',
          'sport',
          'description',
          'steps',
          'estimated_minutes',
          'schedule',
          'dry_run',
          'allow_duplicate_name',
          'allow_shared_days',
        ])
        expect(inputOf('create_workout').required).toStrictEqual(['name', 'sport', 'steps'])
        expect(inputOf('unschedule_workout').required).toStrictEqual([
          'schedule_id',
          'date',
          'name',
        ])
        expect(hintsOf('delete_workout')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: true,
        })
        // It removes the old entry once the new one is scheduled
        expect(hintsOf('move_workout')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: true,
        })
        expect(inputOf('move_workout').required).toStrictEqual([
          'schedule_id',
          'name',
          'from',
          'to',
        ])
        expect(hintsOf('sql')).toMatchObject({ readOnlyHint: true, destructiveHint: false })
        expect(hintsOf('sync_now')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: true,
        })
        expect(Rec.keys(inputOf('sync_now').properties ?? {})).toStrictEqual(['timeout_s'])
        expect(inputOf('add_race').required).toStrictEqual(['name', 'date'])
        expect(hintsOf('add_race')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: true,
          openWorldHint: true,
        })
        expect(hintsOf('plan_race')).toMatchObject({
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        })
        expect(inputOf('plan_race').required).toStrictEqual(['slug', 'segments'])
        // A pinned pain, as the body map writes it: plain JSON Schema the model can fill
        const body = inputOf('log_note').properties?.['body'] as {
          properties: Record<string, unknown>
          required: Array<string>
        }
        expect(Rec.keys(body.properties)).toStrictEqual([
          'structure',
          'side',
          'point',
          'pain',
          'kind',
          'when',
          'since',
        ])
        expect(body.required).toStrictEqual(['structure', 'side', 'pain', 'kind', 'when'])
        expect(body.properties['side']).toMatchObject({ enum: ['left', 'right', 'midline'] })
        expect(body.properties['pain']).toMatchObject({ type: 'integer', minimum: 0, maximum: 10 })
        expect(hintsOf('body_history')).toMatchObject({ readOnlyHint: true })
        expect(hintsOf('nutrition_today')).toMatchObject({ readOnlyHint: true })
        expect(hintsOf('set_nutrition_plan')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        })
        expect(inputOf('set_nutrition_plan').required).toContain('phases')
        expect(hintsOf('supplements')).toMatchObject({ readOnlyHint: true })
        expect(hintsOf('set_supplements')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        })
        expect(inputOf('set_supplements').required).toStrictEqual(['supplements'])
        // Both spellings of µg: MCP clients NFKC-normalise the micro sign into a Greek mu
        expect(yield* encodeJson(inputOf('set_supplements'))).toContain(
          yield* encodeJson({
            type: 'string',
            enum: ['g', 'mg', 'µg', 'μg'],
            description: 'Vitamin D in µg (1 µg = 40 IU)',
          })
        )
        expect(hintsOf('sleep_insights')).toMatchObject({ readOnlyHint: true })
        expect(inputOf('sleep_insights').properties?.['days']).toMatchObject({
          anyOf: [
            { type: 'number', enum: [30] },
            { type: 'number', enum: [90] },
            { type: 'number', enum: [365] },
            { type: 'string', enum: ['all'] },
          ],
        })
        expect(hintsOf('morning_check')).toMatchObject({ readOnlyHint: true })
        expect(hintsOf('status')).toMatchObject({ readOnlyHint: true })
        expect(hintsOf('set_status')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: false,
        })
        expect(inputOf('set_status').required).toStrictEqual(['from', 'kind', 'note'])
        expect(inputOf('set_status').properties?.['kind']).toMatchObject({
          enum: ['ill', 'injured', 'travel', 'holiday'],
        })
        expect(hintsOf('delete_status')).toMatchObject({
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
        })
        expect(inputOf('delete_status').required).toStrictEqual(['from', 'kind'])
        // Plain JSON Schema numbers for the model
        expect(inputOf('list_activities').properties?.['limit']).toMatchObject({
          type: 'integer',
        })
      })
    )

    test.effect('is counted and named in the README, each write once in the data model', () =>
      Effect.gen(function* () {
        const { tools: listedTools } = yield* listed
        const fs = yield* FileSystem.FileSystem
        const path = yield* Path.Path
        const readme = yield* fs.readFileString(
          yield* path.fromFileUrl(new URL('../../README.md', import.meta.url))
        )
        const counts = Array.from(Str.matchAll(readme, /(\d+) tools/gu), (match) =>
          Number(match[1])
        )
        // Its summary, a fresh install's (no optional part on) and its list's title
        const core = Arr.filter(tools, (tool) => tool.spec.feature === undefined).length
        expect(counts).toStrictEqual([listedTools.length, core, listedTools.length])
        expect(
          Arr.filter(listedTools, (tool) => !Str.includes(readme, `\`${tool.name}\``))
        ).toStrictEqual([])
        // The data model's first line (guide data_model): what each write does
        const writes = yield* firstLine
        const written = Arr.filter(
          listedTools,
          (tool) => tool.annotations['readOnlyHint'] === false
        )
        expect(written.length).toBeGreaterThan(0)
        const unwritten = Arr.filter(
          written,
          (tool) =>
            !Option.exists(
              Str.match(writes, new RegExp(`\\b${tool.name}\\b`, 'gu')),
              (found) => found.length === 1
            )
        )
        expect(Arr.map(unwritten, (tool) => tool.name)).toStrictEqual([])
      })
    )

    test.effect('keeps every description short, the long texts in guide, once each', () =>
      Effect.gen(function* () {
        const { tools: listedTools } = yield* listed
        const long = Arr.flatMap(listedTools, (tool) =>
          tool.description.length > 600 ? [`${tool.name} (${tool.description.length})`] : []
        )
        expect(long).toStrictEqual([])
        // Every topic answers its own text; an unknown one is refused
        const texts: Record<string, string> = {}
        for (const topic of GUIDE_TOPICS) {
          const answer = yield* call('guide', { topic })
          expect(answer).toMatchObject({ isError: false, data: { topic } })
          texts[topic] = (answer.data as { text: string }).text
        }
        expect(texts['data_model']).toMatch(/^Data: the user's Garmin history/u)
        expect(texts['data_model']).toContain('SQLite tips:')
        expect(texts['nutrition']).toContain('The nutrition plan (data/nutrition/plan.json')
        expect(texts['strength']).toContain('The strength programme (data/strength/program.json')
        expect(texts['races']).toContain("Strava's 2017 GAP curve")
        expect(texts['caffeine']).toContain("EFSA 2015's mean adult half-life")
        expect(texts['supplements']).toContain('checked against their adult upper limit (EFSA)')
        expect(texts['pains']).toContain('vive = sharp')
        expect(texts['sync']).toContain('the next hourly run')
        expect(yield* call('guide', { topic: 'everything' })).toMatchObject(refusal)
        // The models ship once, in guide, never in a description
        const shipped = Arr.join(
          Arr.map(listedTools, (tool) => tool.description),
          '\n'
        )
        expect(shipped).not.toContain('Tables and views:')
        expect(shipped).not.toContain("Strava's 2017 GAP curve")
        expect(shipped).not.toContain('every 3 hours')
      })
    )

    test.effect('tells every client who it serves and the house rules', () =>
      Effect.gen(function* () {
        const { result } = yield* mcp('server/discover')
        expect(result?.['instructions']).toBe(INSTRUCTIONS)
        expect(INSTRUCTIONS).toMatch(/French/u)
        expect(INSTRUCTIONS).toMatch(/Europe\/Paris/u)
        // It names tools that exist
        const names = new Set(Arr.map(tools, (tool) => tool.spec.name))
        const named = Arr.filter(
          Array.from(Str.matchAll(INSTRUCTIONS, /\b[a-z]+(?:_[a-z]+)+\b/gu), (match) => match[0]),
          (word) => word !== 'dry_run'
        )
        expect(named.length).toBeGreaterThan(0)
        expect(Arr.filter(named, (word) => !names.has(word))).toStrictEqual([])
      })
    )

    test.effect('answers a call, and an error the model can read', () =>
      Effect.gen(function* () {
        expect(yield* call('sql', { query: 'SELECT 1 AS one' })).toStrictEqual({
          isError: false,
          data: { rows: [{ one: 1 }] },
        })
        expect(yield* call('find_exercises', { query: 'side plank', limit: 1 })).toStrictEqual({
          isError: false,
          data: {
            exercises: [{ name: 'Side Plank', category: 'PLANK', exercise_name: 'SIDE_PLANK' }],
          },
        })
        expect(yield* call('log_note', { text: 'Quadri raide' })).toMatchObject({
          isError: false,
          data: { day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u), text: 'Quadri raide' },
        })
        // A refused input names the key at fault
        expect(yield* call('log_note', { day: '23/11', text: 'x' })).toMatchObject({
          isError: true,
          message: expect.stringMatching(/\["day"\]/u),
        })
        expect(yield* call('get_activity', { id: 404 })).toMatchObject({
          isError: true,
          message: 'No activity 404.',
        })
        expect(yield* call('compare_runs', { ids: [] })).toMatchObject({
          isError: true,
          message: 'Compare 1 to 10 activities.',
        })
        expect(yield* call('sql', { query: 'DELETE FROM daily' })).toMatchObject({
          isError: true,
          message: expect.stringMatching(/not authorized/u),
        })
        expect(yield* call('list_activities', { limit: 'ten' })).toMatchObject({
          isError: true,
          message: expect.stringMatching(/\["limit"\]/u),
        })
        // A window out of range: read at its bound, and said; a page out of range: refused
        expect(yield* call('daily_readiness', { days: 365 })).toMatchObject({
          isError: false,
          data: { days: [], note: 'days: 365 is out of range, 90 read instead.' },
        })
        expect((yield* call('daily_readiness', {})).data).not.toHaveProperty('note')
        expect(yield* call('weekly_load', { weeks: 0 })).toMatchObject({
          data: { note: 'weeks: 0 is out of range, 1 read instead.' },
        })
        expect(yield* call('list_activities', { limit: 501 })).toMatchObject(refusal)
        expect(yield* call('list_activities', { offset: -1 })).toMatchObject(refusal)
        expect(yield* call('find_exercises', { query: 'plank', limit: 0 })).toMatchObject(refusal)
      })
    )
  })

  describe('the sync tools', () => {
    const RELOGIN = /the user must log in again at \/garmin on the web app/u

    test.effect('says to log in at /garmin without a session, waiting for nothing', () =>
      Effect.gen(function* () {
        const { isError, data } = yield* call('sync_now', {})
        expect(isError).toBe(false)
        expect(data).toMatchObject({
          sync: {
            result: 'logged_out',
            joined: false,
            outcome: null,
            message: expect.stringMatching(RELOGIN),
          },
          garmin_session: { logged_in: false },
          last_runs: [],
        })
        expect((data as { sync: { waited_s: number } }).sync.waited_s).toBeLessThan(5)
      })
    )

    test.effect('wakes the loop and says when its run did not end in time', () =>
      Effect.gen(function* () {
        const session = yield* GarminSession
        yield* session.save(
          { di_token: 'token', di_refresh_token: 'refresh', di_client_id: 'client' },
          { display_name: 'runner-1', full_name: 'Test Runner' }
        )
        // The test's services run no loop: nothing picks the wake up
        const { isError, data } = yield* call('sync_now', { timeout_s: 1 })
        yield* session.clear
        expect(isError).toBe(false)
        expect(data).toMatchObject({
          sync: {
            result: 'timed_out',
            joined: false,
            outcome: null,
            message: expect.stringMatching(
              /^No Garmin sync started within [\d.]+ s\. Check sync_status later\.$/u
            ),
          },
          garmin_session: { logged_in: true, account: { full_name: 'Test Runner' } },
          last_runs: [],
        })
        expect((data as { sync: { waited_s: number } }).sync.waited_s).toBeGreaterThanOrEqual(1)
        expect(yield* call('sync_now', { timeout_s: 0 })).toMatchObject(refusal)
      })
    )

    test('says what the run came to: done, refused, failed, or joined', () => {
      const outcome = {
        ok: true,
        logged_out: false,
        account: 'Test Runner',
        since: '2026-12-01',
        files_written: 4,
        warnings: [],
        error: null,
      }
      expect(syncAnswer({ _tag: 'Finished', joined: false, outcome }, 12.3)).toStrictEqual({
        result: 'completed',
        joined: false,
        waited_s: 12.3,
        outcome,
        message: 'Garmin sync done: 4 file(s) written and ingested, 0 warning(s).',
      })
      const refused = { ...outcome, ok: false, logged_out: true, files_written: 0, error: 'x' }
      expect(syncAnswer({ _tag: 'Finished', joined: false, outcome: refused }, 2)).toMatchObject({
        result: 'logged_out',
        outcome: refused,
        message: expect.stringMatching(RELOGIN),
      })
      expect(syncAnswer({ _tag: 'LoggedOut', reason: 'refused' }, 0)).toMatchObject({
        result: 'logged_out',
        message: expect.stringMatching(/^Garmin refused the session/u),
      })
      expect(
        syncAnswer(
          { _tag: 'Finished', joined: true, outcome: { ...outcome, ok: false, error: 'HTTP 429' } },
          30
        )
      ).toMatchObject({
        result: 'completed',
        joined: true,
        message: expect.stringMatching(
          /^The Garmin sync failed: HTTP 429\. A sync was already running/u
        ),
      })
      expect(syncAnswer({ _tag: 'TimedOut', joined: true, running: true }, 120)).toMatchObject({
        result: 'timed_out',
        message: expect.stringMatching(/^The Garmin sync is still running after 120 s/u),
      })
    })
  })

  describe('the race tools', () => {
    // A 9 km course: 3 km flat, 3 km up 300 m, 3 km down
    const course = syntheticCourse([
      [3000, 0],
      [3000, 300],
      [3000, -300],
    ])

    test.effect('adds a race, refuses its slug twice, plans it and reads it back', () =>
      Effect.gen(function* () {
        const added = yield* call('add_race', {
          name: 'Trail du Test',
          date: '2027-09-25',
          start_time: '06:00',
          cutoffs: [{ km: 6, time: '09:00' }],
          gpx: gpxText(course.points),
        })
        expect(added).toMatchObject({
          isError: false,
          data: { slug: 'trail-du-test-2027', km: 9, planned: false, prediction: null },
        })
        expect(
          yield* call('add_race', {
            name: 'Trail du Test',
            date: '2027-09-25',
            gpx: gpxText(course.points),
          })
        ).toMatchObject({ isError: true, message: expect.stringMatching(/existe déjà/u) })
        expect(yield* call('add_race', { name: 'Sans GPX', date: '2027-01-01' })).toMatchObject({
          isError: true,
          message: expect.stringMatching(/gpx is required/u),
        })
        expect(
          yield* call('add_race', { name: 'Faux', date: '2027-01-01', gpx: '<html/>' })
        ).toMatchObject({ isError: true, message: "pas un fichier GPX (pas d'élément <gpx>)" })

        const planned = yield* call('plan_race', {
          slug: 'trail-du-test-2027',
          carbs_g_per_h: 70,
          segments: [
            { segment: 2, pace: "11'00/km", hr: { low: 145, high: 158 }, fuel: '1 gel au pied' },
          ],
        })
        expect(planned).toMatchObject({
          isError: false,
          data: {
            planned: true,
            fuel: { carbs_g_per_h: 70 },
            segments: [{ plan: null }, { plan: { pace_s: 660 } }, { plan: null }],
          },
        })
        expect(
          yield* call('plan_race', { slug: 'trail-du-test-2027', segments: [{ segment: 7 }] })
        ).toMatchObject({ isError: true, message: 'segment 7 : le parcours en a 3' })

        // The facts replaced, the course and the plan kept
        expect(
          yield* call('add_race', {
            slug: 'trail-du-test-2027',
            name: 'Trail du Test',
            date: '2027-09-25',
            aid_stations: [{ km: 4.5, name: 'Refuge', offers: 'eau' }],
          })
        ).toMatchObject({
          isError: false,
          data: { planned: true, facts: { aid_stations: [{ name: 'Refuge' }] } },
        })

        expect(yield* call('list_races', {})).toMatchObject({
          isError: false,
          data: {
            races: [{ _tag: 'Race', slug: 'trail-du-test-2027', planned: true, predicted_s: null }],
          },
        })
        expect(yield* call('get_race', { slug: 'nope-2027' })).toMatchObject({
          isError: true,
          message: 'No race nope-2027.',
        })
        expect(yield* call('get_race', { slug: '../garmin' })).toMatchObject({ isError: true })
      })
    )

    test.effect('answers 404 over /api for a race it does not have', () =>
      Effect.gen(function* () {
        const missing = yield* request('/api/races/nope-2027')
        expect(missing.status).toBe(404)
        expect(yield* json(missing)).toStrictEqual({
          code: 'NOT_FOUND',
          status: 404,
          message: 'No race nope-2027.',
        })
      })
    )
  })

  describe("the body map's pains", () => {
    test.effect('logs a pain on a structure, then reads it back named, with its trend', () =>
      Effect.gen(function* () {
        yield* put('anatomy/structures.json', anatomyCatalog)
        const body = {
          structure: 'vastus_lateralis_r',
          side: 'right',
          point: [-0.12, 0.62, 0.03],
          pain: 6,
          kind: 'vive',
          when: ['descente', 'escaliers'],
          since: '2026-11-16',
        }
        const logged = yield* call('log_note', { text: 'Douleur vive 6/10 après le semi', body })
        expect(logged).toMatchObject({ isError: false, data: { body } })
        expect(
          yield* call('log_note', { text: 'x', body: { ...body, structure: 'vastus_lateralis' } })
        ).toMatchObject({
          isError: true,
          message: expect.stringMatching(
            /^Unknown structure "vastus_lateralis"; closest: vastus_lateralis_r/u
          ),
        })
        expect(yield* call('log_note', { text: 'x', body: { ...body, pain: 11 } })).toMatchObject({
          isError: true,
          message: expect.stringMatching(/\["body"\]\["pain"\]/u),
        })

        const history = yield* call('body_history', { days: 7 })
        expect(history.isError).toBe(false)
        expect(history.data).toMatchObject({
          pins: [
            {
              text: 'Douleur vive 6/10 après le semi',
              body,
              names: {
                french: 'vaste latéral (quadriceps)',
                english: 'Vastus lateralis (quadriceps)',
                latin: 'Musculus vastus lateralis',
                label: 'vaste latéral (quadriceps), côté droit',
              },
              tissue: 'muscle',
              region: 'thigh',
            },
          ],
          structures: [
            { structure: 'vastus_lateralis_r', side: 'right', count: 1, latest_pain: 6, change: 0 },
          ],
        })
        expect(yield* call('body_history', { days: 0 })).toMatchObject({ isError: true })
      })
    )

    test.effect('reads the `days` days ending today, the first one included', () =>
      Effect.gen(function* () {
        const today = yield* parisToday
        const pinned = (day: string, text: string) =>
          put(`journal/${Str.slice(day, 0, 4)}/${day}T06-00-00.000Z.json`, {
            time: `${day}T06:00:00.000Z`,
            day,
            text,
            body: { structure: 'linea_alba', side: 'midline', pain: 2, kind: 'raideur', when: [] },
          })
        yield* Effect.all([
          pinned(addDays(today, -7), 'hors période'),
          pinned(addDays(today, -6), 'premier jour'),
        ]).pipe(Effect.andThen(Ingest.use((ingest) => ingest.run())))
        const { data } = (yield* call('body_history', { days: 7 })) as {
          data: { from: string; to: string; pins: Array<{ text: string }> }
        }
        expect([data.from, data.to]).toStrictEqual([addDays(today, -6), today])
        const texts = Arr.map(data.pins, (pin) => pin.text)
        expect(texts).toContain('premier jour')
        expect(texts).not.toContain('hors période')
      })
    )
  })

  describe('the journal', () => {
    test.effect('lists the notes by kind, deletes one by its time and reads the day back', () =>
      Effect.gen(function* () {
        yield* put('anatomy/structures.json', anatomyCatalog)
        const today = yield* parisToday
        const kept = (yield* call('log_note', { text: 'Bien dormi' })).data as { time: string }
        const body = {
          structure: 'vastus_lateralis_r',
          side: 'right',
          pain: 6,
          kind: 'vive',
          when: ['effort'],
        }
        const wrong = yield* call('log_note', { text: 'Douleur 6/10 notée par erreur', body })
        const { time } = wrong.data as { time: string }

        const listed = yield* call('journal', { days: 1 })
        const list = listed.data as { from: string; to: string; notes: Array<{ time: string }> }
        expect(listed.isError).toBe(false)
        expect([list.from, list.to]).toStrictEqual([today, today])
        const times = Arr.map(list.notes, (note) => note.time)
        expect(times).toStrictEqual(expect.arrayContaining([kept.time, time]))
        // Newest first
        expect(times).toStrictEqual(Arr.reverse(Arr.sort(times, Order.String)))
        const ofKind = (kind: string) =>
          Effect.map(
            call('journal', { days: 1, kind }),
            (answer) => (answer.data as { notes: Array<{ time: string; body: unknown }> }).notes
          )
        const pains = yield* ofKind('pain')
        expect(Arr.map(pains, (note) => note.time)).toContain(time)
        expect(Arr.every(pains, (note) => note.body !== null)).toBe(true)
        const texts = yield* ofKind('text')
        expect(Arr.map(texts, (note) => note.time)).toContain(kept.time)
        expect(Arr.every(texts, (note) => note.body === null)).toBe(true)

        const deleted = yield* call('delete_note', { time })
        const answer = deleted.data as {
          deleted: unknown
          notes_that_day: Array<{ time: string }>
        }
        expect(deleted.isError).toBe(false)
        expect(answer.deleted).toStrictEqual({
          time,
          day: today,
          text: 'Douleur 6/10 notée par erreur',
          body,
        })
        const left = Arr.map(answer.notes_that_day, (note) => note.time)
        expect(left).toContain(kept.time)
        expect(left).not.toContain(time)
        expect(Arr.map(yield* ofKind('pain'), (note) => note.time)).not.toContain(time)
        expect(yield* call('delete_note', { time })).toStrictEqual({
          isError: true,
          message: `No note at ${time}.`,
        })
        expect(yield* call('delete_note', { time: '../races' })).toMatchObject(refusal)
        expect(yield* call('journal', { days: 0 })).toMatchObject(refusal)
      })
    )
  })

  describe('the sleep insights', () => {
    test.effect('reads 90 nights by default, and says what is missing on an empty history', () =>
      Effect.gen(function* () {
        const today = yield* parisToday
        const { isError, data } = yield* call('sleep_insights', {})
        expect(isError).toBe(false)
        expect(data).toMatchObject({
          from: addDays(today, -89),
          to: today,
          nights: 0,
          plan: { kind: 'too-few', missing: ['plateau', 'anchor', 'awake'], mornings: 0 },
          regularity: {
            bed_sd: { kind: 'few', nights: 0 },
            social_jetlag: { kind: 'few', weekend: 0, weekday: 0 },
          },
          tags: { nights: [], supplements: null },
        })
        expect(yield* call('sleep_insights', { days: 30 })).toMatchObject({
          data: { from: addDays(today, -29) },
        })
        expect(yield* call('sleep_insights', { days: 7 })).toMatchObject({
          isError: true,
          message: expect.stringMatching(/\["days"\]/u),
        })
      })
    )

    test.effect('takes its period as text over OpenAPI', () =>
      Effect.gen(function* () {
        const all = yield* request('/api/sleep/insights?days=all')
        expect(all.status).toBe(200)
        const ninety = yield* request('/api/sleep/insights?days=90')
        expect(ninety.status).toBe(200)
      })
    )
  })

  describe('the nutrition tools', () => {
    test.effect(
      'reads the default plan without writing it, then the one written, and says a broken one',
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const path = yield* Path.Path
          const file = path.join(yield* dataDir, PLAN_PATH)
          expect(yield* call('nutrition_plan', {})).toStrictEqual({
            isError: false,
            data: { plan: DEFAULT_PLAN, saved: false },
          })
          expect(yield* fs.exists(file)).toBe(false)
          const plan = { ...DEFAULT_PLAN, protein_g: 135 }
          expect(yield* call('set_nutrition_plan', plan)).toStrictEqual({
            isError: false,
            data: plan,
          })
          expect(yield* call('nutrition_plan', {})).toStrictEqual({
            isError: false,
            data: { plan, saved: true },
          })
          expect(
            yield* call('set_nutrition_plan', { ...plan, loss_kg_per_week: { min: 0.5, max: 0.3 } })
          ).toMatchObject(refusal)
          yield* put(PLAN_PATH, '{"protein_g": "beaucoup"')
          expect(yield* call('nutrition_today', {})).toMatchObject({
            isError: true,
            message: expect.stringMatching(/^nutrition\/plan\.json : /u),
          })
          yield* put(PLAN_PATH, DEFAULT_PLAN)
        })
    )

    test.effect(
      'writes the supplements whole, refuses a stop before its start, and reads them back',
      () =>
        Effect.gen(function* () {
          expect(yield* call('supplements', {})).toStrictEqual({
            isError: false,
            data: { supplements: [], saved: false },
          })
          const list = {
            supplements: [
              {
                name: 'Magnésium test',
                brand: 'Marque A',
                unit_name: 'gélule',
                intakes: [
                  { moment: 'lunch', units: 1 },
                  { moment: 'dinner', units: 1 },
                ],
                serving_units: 2,
                contents: [{ nutrient: 'magnesium', amount: 300, unit: 'mg' }],
                every_days: 1,
                start: '2026-01-01',
              },
            ],
          }
          expect(yield* call('set_supplements', list)).toStrictEqual({
            isError: false,
            data: list,
          })
          expect(yield* call('supplements', {})).toStrictEqual({
            isError: false,
            data: { ...list, saved: true },
          })
          const [first] = list.supplements
          expect(
            yield* call('set_supplements', { supplements: [{ ...first, stop: '2025-12-31' }] })
          ).toMatchObject(refusal)
          // Over the 250 mg of magnesium from supplements, and said so in today's answer
          const { data } = (yield* call('nutrition_today', {})) as {
            data: { supplements: { totals: { nutrients: Array<Record<string, unknown>> } } }
          }
          expect(data.supplements.totals.nutrients).toMatchObject([
            { nutrient: 'magnesium', per_day: 300, unit: 'mg', status: 'over' },
          ])
          // The Greek mu a client sends is saved as the file's micro sign
          const vitaminD = { nutrient: 'vitamin_d', amount: 25, unit: 'μg' }
          expect(
            yield* call('set_supplements', { supplements: [{ ...first, contents: [vitaminD] }] })
          ).toMatchObject({
            isError: false,
            data: { supplements: [{ contents: [{ ...vitaminD, unit: 'µg' }] }] },
          })
          yield* call('set_supplements', { supplements: [] })
        })
    )

    test.effect("answers today's target, the trend and its status", () =>
      Effect.gen(function* () {
        const today = yield* parisToday
        const { isError, data } = yield* call('nutrition_today', {})
        expect(isError).toBe(false)
        // No session in the test database: a rest day; no weigh-in: too few to say
        expect(data).toMatchObject({
          today,
          day: { type: 'rest', from: 'nothing' },
          target: { kcal: 1900, protein_g: 130, run_carbs_g_per_h: null },
          trend: { kind: 'too-few', weigh_ins: 0 },
          latest: null,
        })
        expect(Arr.sort(Rec.keys(data as object), Order.String)).toStrictEqual([
          'day',
          'ideas',
          'latest',
          'levers',
          'peak',
          'period',
          'phase',
          'status',
          'supplements',
          'target',
          'today',
          'trend',
        ])
        // Another day: as of that day
        expect(yield* call('nutrition_today', { day: addDays(today, 1) })).toMatchObject({
          isError: false,
          data: { today: addDays(today, 1), day: { type: 'rest' } },
        })
        expect(yield* call('nutrition_today', { day: 'demain' })).toMatchObject(refusal)
        // No weigh-in, no supplement file: said, not guessed; a rest day's meal ideas
        expect(data).toMatchObject({
          ideas: { kind: 'day', meals: [{ slot: 'breakfast' }, {}, {}, { slot: 'dinner' }] },
          peak: { kind: 'no-weigh-in' },
          supplements: { moments: [], items: [], totals: { nutrients: [] } },
        })
      })
    )
  })

  describe('the strength tools', () => {
    // The body tests above left the fixture's few structures as the model's catalog
    const knee = {
      ...DEFAULT_PROGRAM,
      sessions: [{ id: 'A', name: 'Genou', focus: 'Vastes', exercises: ['split_squat'] }],
      exercises: [
        {
          ...DEFAULT_PROGRAM.exercises[0],
          primary: ['vastus_lateralis_l', 'vastus_lateralis_r'],
          secondary: ['patellar_ligament_r'],
        },
      ],
    }

    test.effect(
      'reads the default programme, refuses a muscle the live model lacks, writes one it has',
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem
          const path = yield* Path.Path
          const file = path.join(yield* dataDir, PROGRAM_PATH)
          expect(yield* call('strength_program', {})).toStrictEqual({
            isError: false,
            data: { program: DEFAULT_PROGRAM, saved: false },
          })
          expect(yield* fs.exists(file)).toBe(false)
          const refused = yield* call('set_strength_program', DEFAULT_PROGRAM)
          expect(refused.isError).toBe(true)
          expect(refused.message).toContain('split_squat : vastus_medialis_l inconnu')
          expect(yield* fs.exists(file)).toBe(false)
          expect(
            yield* call('set_strength_program', {
              ...knee,
              exercises: [{ ...knee.exercises[0], primary: ['quadriceps_r'] }],
            })
          ).toMatchObject(refusal)
          expect(yield* call('set_strength_program', knee)).toStrictEqual({
            isError: false,
            data: knee,
          })
          expect(yield* call('strength_program', {})).toStrictEqual({
            isError: false,
            data: { program: knee, saved: true },
          })
          yield* put(PROGRAM_PATH, DEFAULT_PROGRAM)
        })
    )

    test.effect('says no session was done yet', () =>
      Effect.gen(function* () {
        const { isError, data } = yield* call('strength_history', {})
        expect(isError).toBe(false)
        expect(data).toMatchObject({ target: 2, total: 0, progressions: [], last: null })
        expect((data as { weeks: Array<{ sessions: number }> }).weeks).toHaveLength(12)
      })
    )

    test.effect(
      'places a week and returns its workouts in a dry run, calling nothing on Garmin',
      () =>
        Effect.gen(function* () {
          const today = yield* parisToday
          const week = addDays(mondayOf(today), 7)
          const { isError, data } = yield* call('schedule_strength', { week, dry_run: true })
          expect(isError).toBe(false)
          const answer = data as {
            dry_run: boolean
            week: string
            sessions: Array<{ day: string; session: string; workout_name: string }>
            workouts: Array<{ schedule: Array<string>; steps: Array<string>; payload: unknown }>
          }
          expect(answer).toMatchObject({ dry_run: true, week })
          expect(answer.workouts).toHaveLength(answer.sessions.length)
          // No run in the test database: an empty week, two sessions as far apart as can be (none
          // in a week no phase covers, the recovery week after the marathon, or past the
          // programme's end)
          if (phaseOn(DEFAULT_PROGRAM.phases, week) !== null) {
            expect(Arr.map(answer.sessions, (session) => session.session)).toStrictEqual(['A', 'B'])
            expect(answer.workouts[0]?.schedule).toStrictEqual([answer.sessions[0]?.day])
            expect(answer.workouts[0]?.payload).toMatchObject({
              sportType: { sportTypeKey: 'strength_training' },
            })
          }
        })
    )
  })

  describe('the status periods', () => {
    test.effect('records a period, refuses its overlap, ends and deletes it', () =>
      Effect.gen(function* () {
        const today = yield* parisToday
        const ill = { from: addDays(today, -2), kind: 'ill', note: 'Grippe' }
        expect(yield* call('status', {})).toStrictEqual({
          isError: false,
          data: { today, active: [], statuses: [] },
        })
        expect(yield* call('set_status', ill)).toStrictEqual({
          isError: false,
          data: { saved: ill, today, active: [ill], statuses: [ill] },
        })
        expect(yield* call('set_status', { ...ill, from: '2026-02-30' })).toMatchObject(refusal)
        expect(yield* call('set_status', { ...ill, to: addDays(today, -3) })).toMatchObject(refusal)
        // One period of a kind at a time: the second is refused, naming the first
        const overlap = yield* call('set_status', { ...ill, from: today })
        expect(overlap).toMatchObject(refusal)
        expect(overlap.message).toContain(`the ill period from ${ill.from} until further notice`)
        // Another kind may overlap it
        const trip = { from: today, to: addDays(today, 3), kind: 'travel', note: 'Lyon' }
        expect((yield* call('set_status', trip)).isError).toBe(false)
        // The same key again rewrites it: ended yesterday, it is no longer active
        const ended = { ...ill, to: addDays(today, -1) }
        expect(yield* call('set_status', ended)).toMatchObject({
          isError: false,
          data: { saved: ended, active: [trip], statuses: [trip, ended] },
        })
        expect(yield* call('delete_status', { from: ill.from, kind: 'ill' })).toMatchObject({
          isError: false,
          data: { deleted: ended, statuses: [trip] },
        })
        // Gone: a 404 on /api
        const missing = yield* request(`/api/status/${ill.from}/ill`, { method: 'DELETE' })
        expect(missing.status).toBe(404)
        expect(
          (yield* request(`/api/status/${trip.from}/travel`, { method: 'DELETE' })).status
        ).toBe(200)
        expect((yield* call('status', {})).data).toMatchObject({ statuses: [] })
      })
    )

    test.effect('rests the morning, types the day and keeps strength off while ill', () =>
      Effect.gen(function* () {
        const today = yield* parisToday
        const week = addDays(mondayOf(today), 7)
        const ill = { from: today, to: addDays(week, 6), kind: 'ill', note: 'Angine' }
        expect((yield* call('set_status', ill)).isError).toBe(false)
        const morning = yield* call('morning_check', {})
        expect(morning).toMatchObject({
          isError: false,
          data: { day: today, status: ill, decision: { action: 'rest' } },
        })
        const { decision } = morning.data as { decision: { why: Array<string> } }
        expect(decision.why[0]).toMatch(/^malade depuis le .+ : pas d'entraînement$/u)
        expect(yield* call('nutrition_today', {})).toMatchObject({
          isError: false,
          data: { period: ill },
        })
        expect(yield* call('nutrition_today', { day: addDays(week, 7) })).toMatchObject({
          isError: false,
          data: { period: null },
        })
        // No strength session on a day the illness covers
        const scheduled = yield* call('schedule_strength', { week, dry_run: true })
        expect(scheduled.isError).toBe(false)
        const { sessions, rejected } = scheduled.data as {
          sessions: Array<unknown>
          rejected: Array<{ day: string; why: string }>
        }
        expect(sessions).toStrictEqual([])
        if (phaseOn(DEFAULT_PROGRAM.phases, week) !== null) {
          expect(rejected).toContainEqual({ day: week, why: 'malade ce jour-là' })
        }
        yield* call('delete_status', { from: ill.from, kind: 'ill' })
      })
    )
  })

  describe('the caffeine tools', () => {
    test.effect('logs an intake, reads today, deletes it by its time over REST', () =>
      Effect.gen(function* () {
        const today = yield* parisToday
        const logged = yield* call('log_caffeine', { kind: 'double_espresso', time: '00:01' })
        expect(logged).toMatchObject({
          isError: false,
          data: { kind: 'double_espresso', mg: 126, time: expect.any(String) },
        })
        const { time } = logged.data as { time: string }
        const { data } = yield* call('caffeine_today', {})
        expect(data).toMatchObject({
          today,
          total_mg: 126,
          intakes: [{ time, day: today, clock: '00:01', mg: 126, note: null }],
          bedtime: { clock: '23:30' },
          cutoff: { clock: '13:52' },
          rule_cutoff: { clock: '14:42' },
        })
        // Yesterday's: none of today's intakes
        expect(yield* call('caffeine_today', { day: addDays(today, -1) })).toMatchObject({
          isError: false,
          data: { today: addDays(today, -1), total_mg: 0, intakes: [] },
        })
        // Tomorrow's: today's intake decayed by its bedtime
        expect(yield* call('caffeine_today', { day: addDays(today, 1) })).toMatchObject({
          data: { today: addDays(today, 1), total_mg: 0, bedtime_mg: 0 },
        })
        expect(yield* call('log_caffeine', { kind: 'custom' })).toMatchObject({
          isError: true,
          message: 'Un « autre » a besoin de ses mg de caféine.',
        })

        const deleted = yield* request(`/api/caffeine/${encodeURIComponent(time)}`, {
          method: 'DELETE',
        })
        expect(deleted.status).toBe(200)
        expect(yield* json(deleted)).toStrictEqual({ time, kind: 'double_espresso', mg: 126 })
        expect(yield* call('delete_caffeine', { time })).toMatchObject({
          isError: true,
          message: `No caffeine intake at ${time}.`,
        })
        // Refused over /api too, as a bad request with its message
        const again = yield* request(`/api/caffeine/${encodeURIComponent(time)}`, {
          method: 'DELETE',
        })
        expect(again.status).toBe(400)
        expect(yield* json(again)).toStrictEqual({
          code: 'BAD_REQUEST',
          status: 400,
          message: `No caffeine intake at ${time}.`,
        })
        expect(yield* call('delete_caffeine', { time: '../journal' })).toMatchObject({
          isError: true,
        })
        expect(yield* call('caffeine_vs_sleep', {})).toStrictEqual({
          isError: false,
          data: { comparison: { kind: 'too-few', high: 0, low: 0, needed: 10 }, nights: [] },
        })
      })
    )
  })

  describe('the meal tools', () => {
    test.effect('logs a meal, refuses what it cannot place, deletes it by its time over REST', () =>
      Effect.gen(function* () {
        const today = yield* parisToday
        const logged = yield* call('log_meal', { kind: 'breakfast', time: '00:01', note: 'café' })
        expect(logged).toMatchObject({
          isError: false,
          data: { kind: 'breakfast', note: 'café', time: expect.any(String) },
        })
        const { time } = logged.data as { time: string }
        const { data } = yield* call('sql', { query: 'SELECT day, kind, note FROM meals' })
        expect(data).toStrictEqual({ rows: [{ day: today, kind: 'breakfast', note: 'café' }] })
        expect(yield* call('log_meal', { kind: 'dinner', day: today })).toMatchObject({
          isError: true,
          message: `Le ${today} sans heure : donne aussi l’heure (HH:MM).`,
        })
        expect(
          yield* call('log_meal', { kind: 'dinner', day: addDays(today, 1), time: '20:00' })
        ).toMatchObject({
          isError: true,
          message: `Le ${addDays(today, 1)} à 20:00 est dans le futur.`,
        })
        expect(yield* call('log_meal', { kind: 'brunch' })).toMatchObject({ isError: true })

        const deleted = yield* request(`/api/meals/${encodeURIComponent(time)}`, {
          method: 'DELETE',
        })
        expect(deleted.status).toBe(200)
        expect(yield* json(deleted)).toStrictEqual({ time, kind: 'breakfast', note: 'café' })
        expect(yield* call('delete_meal', { time })).toMatchObject({
          isError: true,
          message: `No meal at ${time}.`,
        })
        expect(yield* call('delete_meal', { time: '../journal' })).toMatchObject({
          isError: true,
        })
        // The sleep analysis reads the meals: none left, no dinner night
        expect(yield* call('sleep_insights', {})).toMatchObject({
          data: { dinner: { nights: [], gap: [{ nights: 0 }, { nights: 0 }, { nights: 0 }] } },
        })
      })
    )
  })

  describe('the OpenAPI face', () => {
    test.effect('documents the public tools, not the web pages', () =>
      Effect.gen(function* () {
        const response = yield* request('/api/openapi.json')
        const document = (yield* json(response)) as {
          servers: Array<{ url: string }>
          paths: Record<string, Record<string, { operationId: string }>>
        }
        expect(document.servers).toStrictEqual([{ url: `${ORIGIN}/api` }])
        expect(document.paths['/workouts/{workout_id}']?.['delete']?.operationId).toBe(
          'delete_workout'
        )
        expect(document.paths['/activities']?.['get']?.operationId).toBe('list_activities')
        expect(Arr.some(Rec.keys(document.paths), (path) => Str.includes(path, 'web'))).toBe(false)
        // Every tool is an operation
        const operations = Arr.flatMap(Rec.values(document.paths), (path) =>
          Arr.map(Rec.values(path), (operation) => operation.operationId)
        )
        const names = Arr.map(tools, (tool) => tool.spec.name)
        expect(Arr.sort(operations, Order.String)).toStrictEqual(Arr.sort(names, Order.String))
      })
    )

    test.effect('takes query and path parameters as text', () =>
      Effect.gen(function* () {
        const list = yield* request('/api/activities?limit=5&sport=running')
        expect(list.status).toBe(200)
        expect(yield* json(list)).toStrictEqual([])
        const missing = yield* request('/api/activities/404')
        expect(missing.status).toBe(404)
        expect(yield* json(missing)).toStrictEqual({
          code: 'NOT_FOUND',
          status: 404,
          message: 'No activity 404.',
        })
        // What its schema refuses is a bad request
        const refused = yield* request('/api/activities?limit=ten')
        expect(refused.status).toBe(400)
        expect(yield* json(refused)).toMatchObject({
          code: 'BAD_REQUEST',
          status: 400,
          message: expect.stringMatching(/\["limit"\]/u),
        })
      })
    )
  })

  describe('an optional part of the app that is off', () => {
    // The tools that belong to no optional part
    const CORE = [
      'compare_runs',
      'create_workout',
      'daily_readiness',
      'delete_workout',
      'find_exercises',
      'get_activity',
      'guide',
      'list_activities',
      'list_workouts',
      'move_workout',
      'planned_workouts',
      'schedule_workout',
      'schema',
      'sql',
      'sync_now',
      'sync_status',
      'unschedule_workout',
      'weekly_load',
    ]
    const CAFFEINE = ['caffeine_today', 'caffeine_vs_sleep', 'delete_caffeine', 'log_caffeine']
    const names = Effect.map(listed, (answer) => {
      const all = Arr.map(answer.tools, (tool) => tool.name)
      return Arr.sort(all, Order.String)
    })

    test.effect('neither lists nor calls its tools on the MCP', () =>
      Effect.gen(function* () {
        yield* withFeatures(
          Arr.filter(FEATURES, (feature) => feature !== 'caffeine'),
          Effect.gen(function* () {
            const listedNames = yield* names
            expect(listedNames).toHaveLength(tools.length - CAFFEINE.length)
            expect(Arr.filter(listedNames, (name) => CAFFEINE.includes(name))).toStrictEqual([])
            const off = yield* mcp('tools/call', { name: 'caffeine_today', arguments: {} })
            expect(off.error ?? off.result?.['isError']).toBeTruthy()
            expect(yield* encodeJson(off)).not.toContain('total_mg')
            // The other parts answer as before
            expect((yield* call('nutrition_plan', {})).isError).toBe(false)
          })
        )
        // With every part off, the core alone
        yield* withFeatures(
          [],
          Effect.gen(function* () {
            expect(yield* names).toStrictEqual(CORE)
            expect((yield* call('sql', { query: 'SELECT 1 AS one' })).isError).toBe(false)
          })
        )
        // Back on: listed and called again
        expect(yield* names).toHaveLength(tools.length)
        expect((yield* call('caffeine_today', {})).isError).toBe(false)
      })
    )

    test.effect("lists and answers the guide's topics of the parts on, and only theirs", () =>
      Effect.gen(function* () {
        const guideDescription = Effect.map(listed, (answer) =>
          Arr.findFirst(answer.tools, (tool) => tool.name === 'guide')
        )
        yield* withFeatures(
          ['caffeine'],
          Effect.gen(function* () {
            const description = Option.getOrThrow(yield* guideDescription).description
            expect(description).toContain('caffeine')
            expect(description).not.toContain('sleep')
            expect((yield* call('guide', { topic: 'caffeine' })).isError).toBe(false)
            expect(yield* call('guide', { topic: 'sleep' })).toMatchObject(refusal)
            expect(yield* call('guide', { topic: 'pains' })).toMatchObject(refusal)
            // The data model names the writes that are on, and none that is off
            const writes = yield* firstLine
            expect(writes).toContain('log_caffeine')
            expect(writes).toContain('move_workout')
            expect(writes).not.toContain('log_note')
            expect(writes).not.toContain('schedule_strength')
            const { text } = (yield* call('guide', { topic: 'data_model' })).data as {
              text: string
            }
            expect(text).toContain('- caffeine:')
            expect(text).not.toContain('- journal:')
            expect(text).not.toContain('strength_history')
            // On /api too
            expect((yield* request('/api/guide/caffeine')).status).toBe(200)
            expect((yield* request('/api/guide/sleep')).status).toBe(400)
          })
        )
        // The body map without the journal: the pains' codes and body_history, no journal tool
        yield* withFeatures(
          ['body'],
          Effect.gen(function* () {
            const { text } = (yield* call('guide', { topic: 'pains' })).data as { text: string }
            expect(text).toContain('vive = sharp')
            expect(text).toContain('body_history:')
            expect(text).not.toContain('log_note')
            const model = (yield* call('guide', { topic: 'data_model' })).data as { text: string }
            expect(model.text).toContain("- journal: the user's notes: time")
          })
        )
        // Every part off: the core's topics alone
        yield* withFeatures(
          [],
          Effect.gen(function* () {
            const description = Option.getOrThrow(yield* guideDescription).description
            expect(description).toContain('data_model')
            expect(description).toContain('workouts, sync')
            expect(description).not.toContain('caffeine')
            expect(yield* call('guide', { topic: 'caffeine' })).toMatchObject(refusal)
          })
        )
        expect((yield* call('caffeine_today', {})).isError).toBe(false)
      })
    )

    test.effect('answers 404 on its /api routes, and leaves them out of the document', () =>
      Effect.gen(function* () {
        yield* withFeatures(
          Arr.filter(FEATURES, (feature) => feature !== 'caffeine'),
          Effect.gen(function* () {
            const off = yield* request('/api/caffeine/today')
            expect(off.status).toBe(404)
            expect(yield* json(off)).toMatchObject({ code: 'NOT_FOUND', status: 404 })
            expect((yield* request('/api/caffeine', { method: 'POST', body: '{}' })).status).toBe(
              404
            )
            const document = (yield* json(yield* request('/api/openapi.json'))) as {
              paths: Record<string, unknown>
            }
            expect(
              Arr.filter(Rec.keys(document.paths), (path) => Str.startsWith(path, '/caffeine'))
            ).toStrictEqual([])
            expect(document.paths['/nutrition/plan']).toBeDefined()
            expect((yield* request('/api/nutrition/plan')).status).toBe(200)
          })
        )
        expect((yield* request('/api/caffeine/today')).status).toBe(200)
      })
    )
  })
})
