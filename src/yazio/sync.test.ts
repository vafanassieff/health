import { expect, layer } from '@effect/vitest'
import {
  Array as Arr,
  Cause,
  Effect,
  FileSystem,
  Layer,
  Logger,
  Option,
  Path,
  Record as Rec,
  Schema,
  String as Str,
  Struct,
} from 'effect'
import { TestClock } from 'effect/testing'

import { dataDir, rows, sql, testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, json } from '../../test/garmin.ts'
import type { FakeRequest } from '../../test/garmin.ts'
import { over } from '../../test/over.ts'
import { Yazio } from '../app.ts'
import { addDays, parisToday } from '../days.ts'
import { Database } from '../db.ts'
import { Settings } from '../settings.ts'

import { foodPath } from './diary.ts'
import { YazioSession } from './session.ts'
import { loginYazio, yazioStatus, YazioSync } from './sync.ts'

const CREDENTIALS = { email: 'ada@example.com', password: 'yazio-password' }

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))
const decodeForm = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String))
)

// A day of 1,096 kcal: a product, a recipe's portions and a quick entry
const TOTALS = { energy: 1096, carb: 133, protein: 65.4, fat: 23.6, energy_goal: 2000 }
const diaryOf = (day: string) => ({
  products: [
    {
      id: `${day}-oats`,
      date: `${day} 08:05:00`,
      daytime: 'breakfast',
      type: 'product',
      product_id: 'p-oats',
      amount: 80,
      serving: 'gram',
      serving_quantity: 80,
    },
  ],
  recipe_portions: [
    {
      id: `${day}-curry`,
      date: `${day} 12:40:00`,
      daytime: 'lunch',
      type: 'recipe',
      recipe_id: 'r-curry',
      portion_count: 1.5,
    },
  ],
  simple_products: [
    {
      id: `${day}-bar`,
      date: `${day} 16:00:00`,
      daytime: 'snack',
      name: 'Barre',
      nutrients: { 'energy.energy': 200, 'nutrient.carb': 25, 'nutrient.protein': 10 },
    },
  ],
})
const OATS = {
  name: 'Flocons d’avoine',
  base_unit: 'g',
  nutrients: {
    'energy.energy': 3.7,
    'nutrient.carb': 0.6,
    'nutrient.protein': 0.13,
    'nutrient.fat': 0.07,
  },
}
const CURRY = {
  name: 'Curry de poulet',
  portion_count: 4,
  nutrients: {
    'energy.energy': 400,
    'nutrient.carb': 40,
    'nutrient.protein': 30,
    'nutrient.fat': 12,
  },
}

// A fake Yazio: its token endpoint (each refresh hands the next pair of tokens), then the diary,
// the products and the recipes for any of them but the first, refused. A test changes its `state`
// along.
const fakeYazio = () => {
  const state = {
    // By day: its totals, and its entries
    totals: new Map<string, Record<string, number>>(),
    diary: new Map<string, unknown>(),
    oats: OATS as unknown,
    down: false,
    // Every token refused, the refresh too
    revoked: false,
  }
  const token = (body: string) => {
    const form = Option.getOrThrow(decodeForm(body))
    expect(form['client_id']).toMatch(/^1_/u)
    expect(form['client_secret']).toBeTypeOf('string')
    if (form['grant_type'] === 'password') {
      return form['username'] === CREDENTIALS.email && form['password'] === CREDENTIALS.password
        ? json({ access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 172_800 })
        : // What a server may well say, to be told nowhere
          json(
            {
              error: 'invalid_grant',
              error_description: `Invalid: ${form['username']} ${form['password']}`,
            },
            { status: 400 }
          )
    }
    const next = Number(Str.split(form['refresh_token'] ?? '', '-')[1]) + 1
    return state.revoked
      ? json({ error: 'invalid_grant' }, { status: 400 })
      : json({
          access_token: `access-${next}`,
          refresh_token: `refresh-${next}`,
          expires_in: 172_800,
        })
  }
  const answer = ({ url, headers }: FakeRequest) => {
    const bearer = headers['authorization']
    if (state.revoked || bearer === undefined || bearer === 'Bearer access-1') {
      return json({ message: 'Unauthorized' }, { status: 401 })
    }
    switch (url.pathname) {
      case '/v15/user/consumed-items/nutrients-daily': {
        const [start, end] = [
          url.searchParams.get('start') ?? '',
          url.searchParams.get('end') ?? '',
        ]
        const asked = Arr.filter([...state.totals], ([day]) => start <= day && day <= end)
        return json(Arr.map(asked, ([date, totals]) => ({ date, ...totals })))
      }
      case '/v15/user/consumed-items': {
        return json(state.diary.get(url.searchParams.get('date') ?? '') ?? {})
      }
      case '/v15/products/p-oats': {
        return json(state.oats)
      }
      case '/v15/recipes/r-curry': {
        return json(CURRY)
      }
      default: {
        return json({ message: 'Not found' }, { status: 404 })
      }
    }
  }
  const http = fakeGarmin((request) => {
    expect(request.url.host).toBe('yzapi.yazio.com')
    if (state.down) {
      return json({ message: 'Service Unavailable' }, { status: 503 })
    }
    return request.url.pathname === '/v15/oauth/token' ? token(request.body) : answer(request)
  })
  return {
    state,
    log: http.log,
    // The endpoints asked since the log was last emptied, the token's aside
    asked: () =>
      Arr.filter(
        Arr.map(http.log, (request) => Str.replace(request.url.pathname, '/v15', '')),
        (path) => path !== '/oauth/token'
      ),
    layer: testLayer(Layer.provideMerge(Yazio, Settings.layer), http.layer),
  }
}

const sessionPath = Effect.gen(function* () {
  const path = yield* Path.Path
  const database = yield* Database
  return path.join(path.dirname(database.path), 'session', 'yazio.json')
})

// A day's file as written, null without one
const dayFile = Effect.fnUntraced(function* (day: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const file = path.join(yield* dataDir, foodPath(day))
  return (yield* fs.exists(file)) ? yield* decodeJson(yield* fs.readFileString(file)) : null
})

const run = YazioSync.use((sync) => sync.run)
const login = loginYazio(CREDENTIALS)

const main = fakeYazio()
layer(main.layer, { excludeTestServices: true })('YazioSync', (test) => {
  test.effect('files each day that changed, the latest first, refreshing a refused token', () =>
    Effect.gen(function* () {
      const { state, log, asked } = main
      const today = yield* parisToday
      const yesterday = addDays(today, -1)
      expect(yield* run).toMatchObject({ _tag: 'LoggedOut' })
      expect(yield* login).toBe('connected')

      // Two days logged, one empty, one before the 90 days
      state.totals.set(today, TOTALS).set(yesterday, TOTALS)
      state.totals.set(addDays(today, -3), { energy: 0 }).set(addDays(today, -90), TOTALS)
      state.diary.set(today, diaryOf(today)).set(yesterday, diaryOf(yesterday))
      log.length = 0
      expect(yield* run).toMatchObject({ _tag: 'Synced', days_written: 2 })
      // The first token refused, the totals are asked again; the product and the recipe once for
      // both days
      expect(asked()).toStrictEqual([
        '/user/consumed-items/nutrients-daily',
        '/user/consumed-items/nutrients-daily',
        '/user/consumed-items',
        '/products/p-oats',
        '/recipes/r-curry',
        '/user/consumed-items',
      ])
      expect(yield* YazioSession.use((session) => session.load)).toMatchObject(
        Option.some({ access_token: 'access-2', refresh_token: 'refresh-2' })
      )
      expect(yield* dayFile(today)).toMatchObject({
        day: today,
        totals: { kcal: 1096, carb_g: 133, protein_g: 65.4, fat_g: 23.6 },
        items: { length: 3 },
      })
      expect(yield* dayFile(addDays(today, -3))).toBeNull()
      expect(
        yield* rows(sql`
          SELECT meal, name, amount, unit, kcal, protein_g FROM food
          WHERE day = ${today} ORDER BY time`)
      ).toStrictEqual([
        {
          meal: 'breakfast',
          name: 'Flocons d’avoine',
          amount: 80,
          unit: 'g',
          kcal: 296,
          protein_g: 10.4,
        },
        {
          meal: 'lunch',
          name: 'Curry de poulet',
          amount: 1.5,
          unit: 'portion',
          kcal: 600,
          protein_g: 45,
        },
        { meal: 'snack', name: 'Barre', amount: null, unit: null, kcal: 200, protein_g: 10 },
      ])

      // Nothing changed: the totals alone
      log.length = 0
      expect(yield* run).toMatchObject({ _tag: 'Synced', days_written: 0 })
      expect(asked()).toStrictEqual(['/user/consumed-items/nutrients-daily'])

      // A dinner logged today, yesterday emptied: both again
      state.totals.set(today, { ...TOTALS, energy: 1800 }).delete(yesterday)
      state.diary.delete(yesterday)
      expect(yield* run).toMatchObject({ _tag: 'Synced', days_written: 2 })
      expect(yield* rows(sql`SELECT DISTINCT day FROM food`)).toStrictEqual([{ day: today }])
    })
  )

  test.effect('fails while Yazio is down, the session kept, and goes on once it is back', () =>
    Effect.gen(function* () {
      const { state } = main
      const today = yield* parisToday
      state.totals.set(today, { ...TOTALS, energy: 2000 })
      state.down = true
      expect(yield* run).toMatchObject({
        _tag: 'Failed',
        error: expect.stringContaining('HTTP 503'),
      })
      expect(yield* yazioStatus).toMatchObject({ logged_in: true, refused: false })
      state.down = false
      expect(yield* run).toMatchObject({ _tag: 'Synced', days_written: 1 })
    })
  )

  test.effect('leaves an entry whose product Yazio no longer knows without nutrients', () =>
    Effect.gen(function* () {
      const { state } = main
      const day = addDays(yield* parisToday, -10)
      const [oats] = diaryOf(day).products
      state.totals.set(day, TOTALS)
      state.diary.set(day, { products: [{ ...oats, product_id: 'p-gone' }] })
      expect(yield* run).toMatchObject({ _tag: 'Synced', days_written: 1 })
      expect(
        yield* rows(sql`SELECT name, amount, kcal FROM food WHERE day = ${day}`)
      ).toStrictEqual([{ name: 'Aliment inconnu de Yazio', amount: 80, kcal: null }])
    })
  )
})

const unknown = fakeYazio()
layer(unknown.layer, { excludeTestServices: true })('YazioSync, an unknown answer', (test) => {
  test.effect('holds back the day it is for and those before it, never files half of one', () =>
    Effect.gen(function* () {
      const { state } = unknown
      const today = yield* parisToday
      const yesterday = addDays(today, -1)
      state.totals.set(today, TOTALS).set(yesterday, TOTALS)
      state.diary.set(today, Struct.pick(diaryOf(today), ['simple_products']))
      state.diary.set(yesterday, diaryOf(yesterday))
      // A product without its nutrients: another version of Yazio's API
      state.oats = { title: 'Flocons d’avoine' }
      expect(yield* login).toBe('connected')
      expect(yield* run).toMatchObject({
        _tag: 'Failed',
        error: 'products p-oats: an answer the app does not know',
      })
      expect(yield* dayFile(today)).toMatchObject({ items: { length: 1 } })
      expect(yield* dayFile(yesterday)).toBeNull()

      state.oats = OATS
      expect(yield* run).toMatchObject({ _tag: 'Synced', days_written: 1 })
      expect(yield* dayFile(yesterday)).toMatchObject({ items: { length: 3 } })
    })
  )
})

const discreet = fakeYazio()
layer(discreet.layer, { excludeTestServices: true })('loginYazio', (test) => {
  test.effect(
    'gives the password to Yazio alone: neither it nor the email is logged or kept',
    () => {
      const logged: Array<string> = []
      const logger = Logger.layer([
        Logger.make(({ cause, message }) => {
          logged.push(`${String(message)} ${Cause.pretty(cause)}`)
        }),
      ])
      return Effect.gen(function* () {
        const { state, log } = discreet
        const fs = yield* FileSystem.FileSystem
        const session = yield* YazioSession
        expect(yield* loginYazio({ ...CREDENTIALS, password: 'not-the-password' })).toBe('refused')
        state.down = true
        expect(yield* login).toBe('failed')
        expect(Option.isNone(yield* session.load)).toBe(true)
        state.down = false
        expect(yield* login).toBe('connected')

        const file = yield* sessionPath
        expect((yield* fs.stat(file)).mode & 0o777).toBe(0o600)
        const kept = yield* fs.readFileString(file)
        expect(Rec.keys(Option.getOrThrow(yield* session.load))).toStrictEqual([
          'access_token',
          'refresh_token',
          'expires_at',
          'connected_at',
          'saved_at',
        ])
        const told = Arr.join([...logged, kept], '\n')
        expect(told).toContain('token (password): HTTP 400 (invalid_grant)')
        expect(told).toContain('token (password): HTTP 503')
        expect(told).not.toContain('not-the-password')
        expect(told).not.toContain(CREDENTIALS.password)
        expect(told).not.toContain(CREDENTIALS.email)
        expect(Arr.map(log, ({ method, url }) => `${method} ${url.href}`)).toStrictEqual(
          Arr.makeBy(3, () => 'POST https://yzapi.yazio.com/v15/oauth/token')
        )
      }).pipe(over(logger))
    }
  )
})

const shown = fakeYazio()
layer(shown.layer, { excludeTestServices: true })('yazioStatus', (test) => {
  test.effect('is nothing until the nutrition part is on or a session is saved', () =>
    Effect.gen(function* () {
      const settings = yield* Settings
      const session = yield* YazioSession
      expect(yield* yazioStatus).toBeNull()
      const loggedOut = {
        logged_in: false,
        refused: false,
        connected_at: null,
        saved_at: null,
        last: null,
      }
      const { theme } = yield* settings.set({ theme: 'paper', features: ['nutrition'] })
      expect(yield* yazioStatus).toStrictEqual(loggedOut)

      yield* login
      yield* settings.set({ theme, features: [] })
      expect(yield* yazioStatus).toMatchObject({ logged_in: true, refused: false, last: null })
      yield* session.clear
      expect(yield* yazioStatus).toBeNull()
    })
  )

  test.effect('says a session is refused, and no longer once logged in again', () =>
    Effect.gen(function* () {
      yield* login
      shown.state.revoked = true
      expect(yield* run).toMatchObject({
        _tag: 'LoggedOut',
        error: expect.stringContaining('log in to Yazio on the web app (/garmin)'),
      })
      expect(yield* yazioStatus).toMatchObject({ logged_in: true, refused: true })
      shown.state.revoked = false
      // The login's instant is another than the refusal's
      yield* Effect.sleep('2 millis')
      yield* login
      expect(yield* yazioStatus).toMatchObject({
        logged_in: true,
        refused: false,
        last: { _tag: 'LoggedOut' },
      })
    })
  )
})

const looping = fakeYazio()
layer(looping.layer)('YazioSync.loop', (test) => {
  test.effect(
    'leaves a refused session alone, takes a new one at once, then every 30 minutes',
    () =>
      Effect.gen(function* () {
        const { state, log } = looping
        const sync = yield* YazioSync
        // The run's files and fake calls are real I/O, not the test clock's
        const pause = TestClock.withLive(Effect.sleep('20 millis'))
        const after = (step: '1 minute' | '29 minutes' | '3 hours') =>
          Effect.andThen(pause, Effect.andThen(TestClock.adjust(step), pause))
        const ended = Effect.fnUntraced(function* (tag: 'Synced' | 'LoggedOut') {
          while ((yield* sync.last)?._tag !== tag) {
            yield* pause
          }
        })

        state.revoked = true
        yield* login
        yield* Effect.forkScoped(sync.loop)
        yield* ended('LoggedOut')
        log.length = 0
        yield* after('1 minute')
        yield* after('3 hours')
        yield* after('1 minute')
        expect(log).toStrictEqual([])

        state.revoked = false
        yield* login
        yield* ended('Synced')
        log.length = 0
        yield* after('29 minutes')
        expect(log).toStrictEqual([])
        yield* TestClock.adjust('1 minute')
        while (log.length === 0) {
          yield* pause
        }
        expect(looping.asked()).toStrictEqual(['/user/consumed-items/nutrients-daily'])
      })
  )
})
