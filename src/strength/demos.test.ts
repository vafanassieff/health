import { expect, layer } from '@effect/vitest'
import { Array as Arr, Effect, Option, Order, Record as Rec, pipe } from 'effect'
import { describe, test } from 'vitest'

import { testLayer } from '../../test/fixtures.ts'
import { fakeGarmin, json } from '../../test/garmin.ts'

import { DemoMedia, demoFile, orderClips, rangeOf } from './demo-media.ts'
import { DEMOS, DRILL_DEMOS, demoOf, drillDemo, isAnimated } from './demos.ts'
import { runId } from './dose.ts'
import { HOME_SESSIONS } from './home.ts'
import { DEFAULT_PROGRAM, sessionPlan } from './program.ts'
import { GYM_WARMUP, HOME_WARMUP } from './steps.ts'
import { isStudioMove, STUDIO_MOVES } from './studio-moves.ts'
import { presetViews, studioPoseAt } from './studio-types.ts'

describe('the demonstrations', () => {
  test('show every exercise of the programme, at the gym and at home, and of the home sessions', () => {
    const ids = [
      ...Arr.flatMap(['gym', 'maison'], (variant) =>
        Arr.flatMap(['A', 'B'], (id) =>
          Arr.map(
            sessionPlan(DEFAULT_PROGRAM, id, '2026-12-10', variant as 'gym' | 'maison')
              ?.exercises ?? [],
            (exercise) => runId(exercise)
          )
        )
      ),
      ...Arr.flatMap(HOME_SESSIONS, (session) =>
        Arr.map(session.exercises, (exercise) => exercise.id)
      ),
    ]
    expect(Arr.filter(ids, (id) => !Rec.has(DEMOS, id))).toStrictEqual([])
    for (const [id, demo] of Rec.toEntries(DEMOS)) {
      // Garmin's animation, else the studio mannequin: never only a search
      if (demo.key === null) {
        expect(demo.move === null ? null : isStudioMove(demo.move), id).toBe(true)
      } else {
        expect(isAnimated(demo.key), id).toBe(true)
      }
    }
  })

  test('show every warm-up and stretch too, all but the bike', () => {
    const drills = [
      ...GYM_WARMUP,
      ...HOME_WARMUP,
      ...Arr.flatMap(HOME_SESSIONS, (session) => [...session.warmup, ...session.cooldown]),
    ]
    expect(
      pipe(
        drills,
        Arr.filter((drill) => drillDemo(drill.name) === null),
        Arr.map((drill) => drill.name)
      )
    ).toStrictEqual(['Vélo, rameur ou elliptique, facile'])
    for (const demo of Rec.values(DRILL_DEMOS)) {
      expect(demo.key === null ? demo.move !== null : isAnimated(demo.key)).toBe(true)
    }
  })

  test('falls back to the exercise’s own Garmin key when animated, else a search for its name', () => {
    expect(
      demoOf('new_one', 'Pompes', { category: 'PUSH_UP', exercise_name: 'PUSH_UP' })
    ).toStrictEqual({
      key: 'PUSH_UP/PUSH_UP',
      move: null,
      note: null,
      search: '',
    })
    expect(demoOf('new_one', 'Fente', { category: 'LUNGE', exercise_name: 'NOPE' })).toStrictEqual({
      key: null,
      move: null,
      note: null,
      search: 'Fente exercice',
    })
    expect(demoOf('dead_bug', 'Dead bug', null).move).toBe('dead_bug')
  })

  test('leave no studio move that nothing shows', () => {
    const used = new Set(
      Arr.flatMap([...Rec.values(DEMOS), ...Rec.values(DRILL_DEMOS)], (demo) =>
        demo.move === null ? [] : [demo.move]
      )
    )
    expect(Arr.filter(Rec.keys(STUDIO_MOVES), (id) => !used.has(id))).toStrictEqual([])
  })

  test('pose the studio mannequin at every instant of each move, five camera presets around it', () => {
    for (const [id, move] of Rec.toEntries(STUDIO_MOVES)) {
      expect(move.duration, id).toBeGreaterThan(0.5)
      expect(move.radius, id).toBeGreaterThan(0.5)
      expect(presetViews(move), id).toHaveLength(5)
      for (const fraction of [0, 0.15, 0.3, 0.5, 0.7, 0.85, 1]) {
        const pose = studioPoseAt(move, move.duration * fraction)
        const values = [
          ...pose.pelvis,
          ...pose.pelvisRot,
          ...pose.spine,
          ...pose.head,
          ...pose.legL.to,
          ...pose.legR.to,
          ...pose.armL.to,
          ...pose.armR.to,
        ]
        expect(Arr.every(values, Number.isFinite), `${id} at ${fraction}`).toBe(true)
        // The pelvis never sinks into the floor
        expect(pose.pelvis[1], `${id} at ${fraction}`).toBeGreaterThanOrEqual(0.08)
      }
    }
  })
})

describe('the animations’ files', () => {
  test('serve only an animated exercise’s five clips, never another path', () => {
    expect(demoFile('PUSH_UP/PUSH_UP/0.mp4')).toStrictEqual({
      key: 'PUSH_UP/PUSH_UP',
      clip: 0,
      kind: 'mp4',
    })
    expect(demoFile('PLANK/SIDE_PLANK/4.jpg')).toStrictEqual({
      key: 'PLANK/SIDE_PLANK',
      clip: 4,
      kind: 'jpg',
    })
    for (const bad of [
      'PUSH_UP/PUSH_UP/5.mp4',
      'PUSH_UP/NOT_ANIMATED/0.mp4',
      '../PUSH_UP/0.mp4',
      'PUSH_UP/PUSH_UP/0.gif',
      'PUSH_UP/PUSH_UP/detail.json',
      'push_up/push_up/0.mp4',
    ]) {
      expect(demoFile(bad), bad).toBeNull()
    }
  })

  test('puts the side view first', () => {
    const clip = (letter: string) => ({
      thumbnail: `/msn-workout/Strength/S_1-${letter}2.jpg`,
      video: `/msn-workout/Strength/S_1-${letter}2.mp4`,
    })
    expect(
      Arr.map(orderClips([clip('A'), clip('B'), clip('C'), clip('E')]), (c) => c.video)
    ).toStrictEqual([clip('C').video, clip('A').video, clip('B').video, clip('E').video])
    expect(orderClips([clip('A'), clip('B')])).toStrictEqual([clip('A'), clip('B')])
  })

  test('answers the ranges a video element asks', () => {
    expect(rangeOf(null, 100)).toBeNull()
    expect(rangeOf('bytes=0-', 100)).toStrictEqual({ start: 0, end: 99 })
    expect(rangeOf('bytes=10-19', 100)).toStrictEqual({ start: 10, end: 19 })
    expect(rangeOf('bytes=-10', 100)).toStrictEqual({ start: 90, end: 99 })
    expect(rangeOf('bytes=50-500', 100)).toStrictEqual({ start: 50, end: 99 })
    expect(rangeOf('bytes=200-', 100)).toBe('unsatisfiable')
  })
})

// A made-up Garmin: the detail page of the push-up and of the squat with three clips, each
// clip's bytes its own path
const answer = (url: URL) => {
  const detail = /^\/web-data\/exercises\/fr-FR\/(?:PUSH_UP\/PUSH_UP|SQUAT\/SQUAT)\.json$/u
  if (detail.test(url.pathname)) {
    return json({
      videos: Arr.map(['A', 'C', 'E'], (letter) => ({
        thumbnail: `/msn-workout/Strength/S_026-${letter}2.jpg`,
        video: `/msn-workout/Strength/S_026-${letter}2.mp4`,
      })),
    })
  }
  if (url.hostname === 'connectvideo.garmin.com') {
    return new Response(url.pathname)
  }
  return new Response('Not found', { status: 404 })
}
// An answer takes a moment, so requests sent together overlap
const garmin = fakeGarmin(({ url }) =>
  Effect.runPromise(Effect.as(Effect.sleep('5 millis'), answer(url)))
)

layer(testLayer(DemoMedia.layer, garmin.layer))('DemoMedia', (test) => {
  test.effect('fetches an animation once, the side view first, then serves it from data/', () =>
    Effect.gen(function* () {
      const media = yield* DemoMedia
      const text = (found: Option.Option<{ readonly bytes: Uint8Array }>) =>
        Option.map(found, ({ bytes }) => new TextDecoder().decode(bytes))
      expect(text(yield* media.file('PUSH_UP/PUSH_UP', 0, 'mp4'))).toStrictEqual(
        Option.some('/msn-workout/Strength/S_026-C2.mp4')
      )
      expect(text(yield* media.file('PUSH_UP/PUSH_UP', 1, 'jpg'))).toStrictEqual(
        Option.some('/msn-workout/Strength/S_026-A2.jpg')
      )
      const asked = garmin.log.length
      expect(text(yield* media.file('PUSH_UP/PUSH_UP', 0, 'mp4'))).toStrictEqual(
        Option.some('/msn-workout/Strength/S_026-C2.mp4')
      )
      expect(garmin.log.length).toBe(asked)
      // No fourth clip; an exercise Garmin cannot find
      expect(yield* media.file('PUSH_UP/PUSH_UP', 3, 'mp4')).toStrictEqual(Option.none())
      expect(yield* media.file('PLANK/PLANK', 0, 'mp4')).toStrictEqual(Option.none())
      // A generic client name, nothing of the user's
      expect(
        Arr.every(garmin.log, (request) => request.headers['user-agent'] === 'Health/1.0')
      ).toBe(true)
    })
  )

  // The session player asks an exercise's stills and its video together, each needing its list
  test.effect('fetches a file once however many ask for it at once', () =>
    Effect.gen(function* () {
      const media = yield* DemoMedia
      const before = garmin.log.length
      const found = yield* Effect.forEach(
        [0, 1, 2, 0, 1, 2, 0, 1] as const,
        (clip) => media.file('SQUAT/SQUAT', clip, 'jpg'),
        { concurrency: 'unbounded' }
      )
      expect(Arr.every(found, (file) => Option.isSome(file))).toBe(true)
      // The list once, each of the three stills once
      expect(
        pipe(
          garmin.log,
          Arr.drop(before),
          Arr.map((request) => request.url.pathname),
          Arr.sortBy(Order.String)
        )
      ).toStrictEqual([
        '/msn-workout/Strength/S_026-A2.jpg',
        '/msn-workout/Strength/S_026-C2.jpg',
        '/msn-workout/Strength/S_026-E2.jpg',
        '/web-data/exercises/fr-FR/SQUAT/SQUAT.json',
      ])
    })
  )
})
