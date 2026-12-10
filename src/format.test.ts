import { describe, expect, test } from 'vitest'

import { dayLabel, longDay, numericDay } from './format.ts'

describe('a day written in French', () => {
  test.for([
    ['2026-10-28', 'mer. 28 oct.', 'mercredi 28 octobre', '28/10/2026'],
    ['2027-01-01', 'ven. 1 janv.', 'vendredi 1 janvier', '01/01/2027'],
    ['2028-02-29', 'mar. 29 févr.', 'mardi 29 février', '29/02/2028'],
  ] as const)('%s', ([day, short, long, numeric]) => {
    expect(dayLabel(day)).toBe(short)
    expect(longDay(day)).toBe(long)
    expect(numericDay(day)).toBe(numeric)
  })

  test.for(['nope', ''])('what is no date (%j) reads as a Date writes it', (day) => {
    expect(dayLabel(day)).toBe('Invalid Date')
    expect(longDay(day)).toBe('Invalid Date')
    expect(numericDay(day)).toBe('Invalid Date')
  })
})
