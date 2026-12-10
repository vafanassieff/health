import { Array as Arr } from 'effect'
import { describe, expect, test } from 'vitest'

import { STAGES, stageParts } from './parts.ts'

describe('parts', () => {
  test('makes new parts per night, the stages untouched', () => {
    const one = stageParts({ deep_s: 1, light_s: 2, rem_s: 3, awake_s: 4 })
    const two = stageParts({ deep_s: 5, light_s: null, rem_s: 7, awake_s: 8 })
    expect(Arr.map(one, (part) => part.value)).toStrictEqual([1, 2, 3, 4])
    expect(Arr.map(two, (part) => part.value)).toStrictEqual([5, 0, 7, 8])
    expect(Arr.some(STAGES, (stage) => 'value' in stage)).toBe(false)
  })
})
