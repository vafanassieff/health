import { Array as Arr, String as Str } from 'effect'
import { describe, expect, test } from 'vitest'

import { verdict } from '../../today.ts'

import { isOff, measureFraction, shownLimit, shownReasons } from './gauge.ts'

// HRV: worse below its normal; resting HR: worse above it
const hrv = (value: number) => ({ value, normal: 40, limit: 36 })
const resting = (value: number) => ({ value, normal: 54, limit: 57 })

describe('measureFraction', () => {
  test('puts the normal at the middle and the limit at a quarter', () => {
    expect(measureFraction(hrv(40))).toBe(0.5)
    expect(measureFraction(hrv(36))).toBe(0.25)
    expect(measureFraction(resting(54))).toBe(0.5)
    expect(measureFraction(resting(57))).toBe(0.25)
  })

  test('runs toward 0 when worse and toward 1 when better, clamped', () => {
    expect(measureFraction(hrv(32))).toBe(0)
    expect(measureFraction(hrv(28))).toBe(0)
    expect(measureFraction(hrv(44))).toBe(0.75)
    expect(measureFraction(hrv(52))).toBe(1)
    expect(measureFraction(resting(60))).toBe(0)
    expect(measureFraction(resting(63))).toBe(0)
    expect(measureFraction(resting(51))).toBe(0.75)
    expect(measureFraction(resting(45))).toBe(1)
  })
})

describe('shownLimit', () => {
  test('rounds to 0.1 away from the normal, an exact limit kept', () => {
    expect(shownLimit({ limit: 54.036, normal: 51 })).toBe(54.1)
    expect(shownLimit({ limit: 36.964, normal: 40 })).toBe(36.9)
    expect(shownLimit({ limit: 57, normal: 54 })).toBe(57)
  })
})

describe('isOff', () => {
  test('is past the limit on the worse side, the limit included', () => {
    expect(isOff(hrv(36))).toBe(true)
    expect(isOff(hrv(37))).toBe(false)
    expect(isOff(resting(57))).toBe(true)
    expect(isOff(resting(56))).toBe(false)
  })
})

describe('shownReasons', () => {
  const nights = Arr.makeBy(28, (index) => ({
    day: `2026-11-${Str.padStart(String(index + 1), 2, '0')}`,
    hrv: 40,
    resting_hr: 54,
    recovery_time_h: 0,
  }))
  const judged = (tonight: { hrv: number | null; recovery_time_h: number }) => {
    const answer = verdict('2026-11-29', [
      ...nights,
      { day: '2026-11-29', resting_hr: 54, ...tonight },
    ])
    if (answer.kind !== 'judged') {
      throw new Error('not judged')
    }
    return answer
  }

  test('leaves out an off measure, which its legend line gives, and keeps the rest', () => {
    const off = judged({ hrv: 33, recovery_time_h: 20 })
    expect(off.reasons).toStrictEqual(['HRV 33 (normale 40)', 'récupération Garmin : encore 20 h'])
    expect(shownReasons(off)).toStrictEqual(['récupération Garmin : encore 20 h'])
    // A missing measure has no legend line to say why
    expect(shownReasons(judged({ hrv: null, recovery_time_h: 0 }))).toStrictEqual([
      'HRV non mesurée cette nuit',
    ])
  })
})
