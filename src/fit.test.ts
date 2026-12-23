import { expect, it as test } from '@effect/vitest'
import { Effect, Array as Arr } from 'effect'

import { fitRun, noStride } from '../test/fixtures.ts'

import { activityStart, parseFit } from './fit.ts'

test.effect('reads an activity: summary, zones, laps, a sample a second', () =>
  Effect.gen(function* () {
    const fit = yield* parseFit(fitRun({ seconds: 1200, lapSeconds: 500 }))
    expect(fit).toMatchObject({
      fit_sport: 'running',
      start_time: '2026-10-31T06:12:40.000Z',
      utc_offset_s: 3600,
      moving_s: 1200,
      distance_m: 3600,
      avg_hr: 140,
      // Strides of one foot ×2, as Garmin Connect shows them
      avg_cadence: 161,
      training_load: 80.5,
      aerobic_te: 3.1,
      rpe: 5,
      feel: 75,
      hr_z1_s: 20,
      hr_z5_s: 240,
      hr_zone_bounds: '[100,120,140,155,170,185]',
      workout_name: 'Easy 20',
      device: 'fr230',
      start_lat: 48.8556,
      // The stride: FIT's millimetres as Connect's centimetres and metres
      avg_ground_contact_ms: 272.9,
      avg_vertical_oscillation_cm: 9.42,
      avg_vertical_ratio_pct: 9.14,
      avg_step_length_m: 1.0326,
    })
    expect(Arr.map(fit.laps, (lap) => lap.moving_s)).toStrictEqual([500, 500, 200])
    expect(fit.laps[0]).toMatchObject({
      avg_ground_contact_ms: 272.9,
      avg_vertical_oscillation_cm: 9.42,
      avg_vertical_ratio_pct: 9.14,
      avg_step_length_m: 1.0326,
    })
    expect(fit.samples).toHaveLength(1201)
    expect(fit.samples[600]).toMatchObject({
      t: 600,
      hr: 140,
      speed: 3,
      cadence: 161,
      distance: 1800,
      ground_contact_ms: 272,
      vertical_oscillation_cm: 9.42,
      vertical_ratio_pct: 9.14,
      step_length_m: 1.032,
    })
    // A second the watch measured no stride on
    expect(fit.samples[0]).toMatchObject({ t: 0, ...noStride })
    expect(fit.polyline?.length).toBeGreaterThan(4)
  })
)

test.effect('refuses what is not an activity, says what it is', () =>
  Effect.gen(function* () {
    const settings = fitRun({ type: 'settings' })
    expect(activityStart(settings)).toBeNull()
    expect((yield* Effect.flip(parseFit(settings))).message).toBe(
      'a FIT file of type settings, not an activity'
    )
    expect((yield* Effect.flip(parseFit(new Uint8Array([1, 2, 3])))).message).toBe('not a FIT file')
    expect(activityStart(fitRun())).toBe('2026-10-31T06:12:40.000Z')
  })
)
