import { Result, Schema, Array as Arr } from 'effect'
import { describe, expect, test } from 'vitest'

import { gpxText, syntheticCourse } from '../../test/races.ts'

import { courseOf, segmentCourse } from './course.ts'
import { parseGpx } from './gpx.ts'
import {
  clockOf,
  FactsInputSchema,
  HHMMSchema,
  MAX_GPX_BYTES,
  PlanInputSchema,
  planFile,
  RaceFactsJson,
  raceView,
  SlugSchema,
  slugOf,
  uploadRefusal,
} from './race.ts'

const course = (() => {
  const fixes = parseGpx(
    gpxText(
      syntheticCourse([
        [3000, 0],
        [3000, 300],
        [3000, -300],
      ]).points
    )
  )
  const made = Result.flatMap(fixes, courseOf)
  if (Result.isFailure(made)) {
    throw new TypeError(made.failure)
  }
  return made.success
})()
const segments = segmentCourse(course)

const facts = RaceFactsJson.make({
  name: 'Trail test',
  date: '2027-09-25',
  start_time: HHMMSchema.make('06:00'),
  aid_stations: [{ km: 4.5, name: 'Flégère', offers: 'eau, coca' }],
  cutoffs: [{ km: 6, time: HHMMSchema.make('07:00'), name: 'Col' }],
  elevation: { source: 'gpx' },
})
const reference = {
  id: 1,
  day: '2026-11-15',
  name: 'Semi',
  moving_s: 7200,
  distance_m: 21_000,
  equivalent_m: 21_000,
}
const slug = SlugSchema.make('trail-test-2027')

describe('the race files', () => {
  test('names a race by its name and year', () => {
    expect(slugOf('Marathon du Mont-Blanc', '2027-06-27')).toBe('marathon-du-mont-blanc-2027')
    expect(slugOf('Trail des Aiguilles Rouges 2027', '2027-09-25')).toBe(
      'trail-des-aiguilles-rouges-2027'
    )
    expect(slugOf('  Écotrail — Paris!  ', '2027-03-20')).toBe('ecotrail-paris-2027')
    expect(slugOf('—', '2027-03-20')).toBeNull()
    // A long name keeps its year: next year's edition is another race
    const long = 'Trail International des Aiguilles Rouges et du Massif du Mont-Blanc'
    expect(slugOf(long, '2027-09-25')).toMatch(/^trail-international-des-aiguilles-.*-2027$/u)
    expect(slugOf(long, '2028-09-25')).toMatch(/-2028$/u)
    expect(slugOf(long, '2028-09-25')?.length).toBeLessThanOrEqual(64)
    // ...and when the name says its year too
    const named = (year: string) => slugOf(`${long} ${year}`, `${year}-09-25`)
    expect(named('2027')).toMatch(/^trail-international-.*-2027$/u)
    expect(named('2028')).toMatch(/^trail-international-.*-2028$/u)
    expect(slugOf('2027', '2027-01-01')).toBe('2027')
    expect(Schema.decodeExit(FactsInputSchema)({ name: '東京', date: '2027-03-01' })._tag).toBe(
      'Failure'
    )
  })

  test('refuses a facts file whose DEM has no attribution', () => {
    const decode = Schema.decodeUnknownExit(RaceFactsJson)
    const base = { name: 'X', date: '2027-01-01' }
    expect(decode({ ...base, elevation: { source: 'dem' } })._tag).toBe('Failure')
    expect(decode({ ...base, elevation: { source: 'dem', attribution: 'IGN' } })._tag).toBe(
      'Success'
    )
  })

  test("stamps the plan's entries with their segment's km, and refuses a wrong one", () => {
    const plan = planFile(
      { carbs_g_per_h: 70, segments: [{ segment: 2, pace: "9'30/km", notes: 'marche active' }] },
      segments
    )
    expect(plan).toStrictEqual(
      Result.succeed({
        carbs_g_per_h: 70,
        segments: [
          {
            segment: 2,
            notes: 'marche active',
            from_km: Number(segments[1]?.from_km.toFixed(3)),
            to_km: Number(segments[1]?.to_km.toFixed(3)),
            pace_s: 570,
          },
        ],
      })
    )
    expect(planFile({ segments: [{ segment: 9 }] }, segments)).toStrictEqual(
      Result.fail('segment 9 : le parcours en a 3')
    )
    expect(planFile({ segments: [{ segment: 1 }, { segment: 1 }] }, segments)).toStrictEqual(
      Result.fail('segment 1 donné deux fois')
    )
    // A steep climb walked: slower than a watch's 20'00
    expect(planFile({ segments: [{ segment: 2, pace: "25'00/km" }] }, segments)).toMatchObject(
      Result.succeed({ segments: [{ segment: 2, pace_s: 1500 }] })
    )
    expect(planFile({ segments: [{ segment: 2, pace: "61'00/km" }] }, segments)).toStrictEqual(
      Result.fail('segment 2 : allure "61\'00/km" illisible')
    )
    expect(planFile({ segments: [{ segment: 1, pace: 'vite' }] }, segments)).toStrictEqual(
      Result.fail('segment 1 : allure "vite" illisible')
    )
    // The pace as given, a text quoted as JSON
    expect(planFile({ segments: [{ segment: 1, pace: 100 }] }, segments)).toStrictEqual(
      Result.fail('segment 1 : allure 100 illisible')
    )
    expect(planFile({ segments: [{ segment: 1, pace: 'a "b"\n' }] }, segments)).toStrictEqual(
      Result.fail(String.raw`segment 1 : allure "a \"b\"\n" illisible`)
    )
  })

  test('takes only a GPX of 20 MB at most', () => {
    expect(uploadRefusal({ name: 'tar.gpx', type: '', size: 1000 })).toBeNull()
    expect(uploadRefusal({ name: 'course', type: 'application/gpx+xml', size: 1000 })).toBeNull()
    expect(uploadRefusal({ name: 'course.GPX', type: 'text/plain', size: 1000 })).toBeNull()
    expect(uploadRefusal({ name: 'photo.jpg', type: 'image/jpeg', size: 1000 })).toBe('gpx')
    expect(uploadRefusal({ name: 'tar.gpx', type: '', size: MAX_GPX_BYTES + 1 })).toBe('size')
    expect(uploadRefusal({ name: 'tar.gpx', type: '', size: MAX_GPX_BYTES })).toBeNull()
    // Too big comes first
    expect(uploadRefusal({ name: 'photo.jpg', type: 'image/jpeg', size: MAX_GPX_BYTES + 1 })).toBe(
      'size'
    )
  })

  test('refuses a heart-rate band upside down', () => {
    const plan = (hr: object) =>
      Schema.decodeUnknownExit(PlanInputSchema)({ segments: [{ segment: 1, hr }] })._tag
    expect(plan({ low: 150, high: 160 })).toBe('Success')
    expect(plan({ low: 160, high: 150 })).toBe('Failure')
  })

  test('writes clock times, past midnight too', () => {
    const at = HHMMSchema.make('22:30')
    expect(clockOf(at, 3600)).toBe('23:30')
    expect(clockOf(at, 7200)).toBe('00:30 +1 j')
  })
})

describe('raceView', () => {
  test('stands without a reference run: segments and plan, no times', () => {
    const view = raceView({ slug, facts, plan: null, course, reference: null })
    expect(view).toMatchObject({
      km: 9,
      d_plus: expect.any(Number),
      planned: false,
      prediction: null,
    })
    expect(Arr.map(view.segments, (s) => s.kind)).toStrictEqual(['flat', 'climb', 'descent'])
  })

  test('times the segments, the aid station and the cutoff with its margin', () => {
    const plan = planFile(
      { segments: [{ segment: 1, pace: 300, hr: { low: 150, high: 160 } }] },
      segments
    )
    if (Result.isFailure(plan)) {
      throw new Error(plan.failure)
    }
    const view = raceView({ slug, facts, plan: plan.success, course, reference })
    const prediction = view.prediction
    if (prediction === null) {
      throw new Error('no prediction')
    }
    expect(view.segments[0]?.plan?.pace_s).toBe(300)
    // The planned 5'00/km over the flat (3 km, its end a step early for the smoothing)
    expect(
      Math.abs((prediction.segments[0]?.time_s ?? 0) - 300 * (view.segments[0]?.km ?? 0))
    ).toBeLessThanOrEqual(1)
    expect(prediction.segments[0]?.clock).toStrictEqual({ start: '06:00', end: '06:15' })
    expect(prediction.total_s).toBe(Arr.reduce(prediction.segments, 0, (sum, s) => sum + s.time_s))
    const [aid, cutoff] = prediction.passings
    expect(aid).toMatchObject({ kind: 'aid', km: 4.5, name: 'Flégère', offers: 'eau, coca' })
    if (cutoff?.kind !== 'cutoff' || cutoff.timing === null) {
      throw new Error('no cutoff timing')
    }
    expect(cutoff.timing.margin_s).toBe(3600 - cutoff.at_s)
    expect(prediction.gels.length).toBe(Math.ceil(prediction.total_s / 1500) - 1)
  })

  test('times a cutoff past midnight on the next day', () => {
    const night = RaceFactsJson.make({
      ...facts,
      start_time: HHMMSchema.make('22:00'),
      aid_stations: [],
      cutoffs: [{ km: 6, time: HHMMSchema.make('01:00') }],
    })
    const prediction = raceView({ slug, facts: night, plan: null, course, reference }).prediction
    const [cutoff] = prediction?.passings ?? []
    if (cutoff?.kind !== 'cutoff' || cutoff.timing === null) {
      throw new Error('no cutoff timing')
    }
    expect(cutoff.timing.margin_s).toBe(3 * 3600 - cutoff.at_s)
  })

  test('lists the passings by km, those at the same km as the facts give them', () => {
    const crowded = RaceFactsJson.make({
      ...facts,
      aid_stations: [
        { km: 6, name: 'Col' },
        { km: 1, name: 'Départ' },
      ],
      cutoffs: [
        { km: 6, time: HHMMSchema.make('08:00'), name: 'Seconde' },
        { km: 4.5, time: HHMMSchema.make('07:00') },
        { km: 6, time: HHMMSchema.make('07:30'), name: 'Première' },
      ],
    })
    const prediction = raceView({ slug, facts: crowded, plan: null, course, reference }).prediction
    expect(Arr.map(prediction?.passings ?? [], (p) => [p.kind, p.km, p.name])).toStrictEqual([
      ['aid', 1, 'Départ'],
      ['cutoff', 4.5, null],
      ['aid', 6, 'Col'],
      ['cutoff', 6, 'Seconde'],
      ['cutoff', 6, 'Première'],
    ])
  })

  test('says how often a gel goes, and none without carbs', () => {
    expect(raceView({ slug, facts, plan: null, course, reference: null }).gel_every_s).toBe(1500)
    const view = raceView({
      slug,
      facts,
      plan: { carbs_g_per_h: 0, segments: [] },
      course,
      reference,
    })
    expect(view.gel_every_s).toBeNull()
    expect(view.prediction?.gels).toStrictEqual([])
  })

  test("warns of a plan entry whose segment moved, and doesn't apply it", () => {
    const view = raceView({
      slug,
      facts,
      plan: { segments: [{ segment: 1, from_km: 0, to_km: 2.5, pace_s: 300 }] },
      course,
      reference,
    })
    expect(view.segments[0]?.plan).toBeNull()
    expect(view.warnings).toStrictEqual([
      'Plan du segment 1 (km 0–2.5) : le parcours a changé, non appliqué.',
    ])
  })
})
