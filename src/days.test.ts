import { describe, expect, test } from 'vitest'

import { addDays, isDay, mondayOf, monthEnd, months, parisMinutesFromNoon } from './days.ts'

describe('addDays', () => {
  test.for([
    ['2026-11-30', 1, '2026-12-01'],
    ['2026-01-01', -1, '2025-12-31'],
    // A leap day, and a summer-time night: a day is a UTC day
    ['2028-02-28', 2, '2028-03-01'],
    ['2026-03-28', 2, '2026-03-30'],
    ['2026-11-23', 0, '2026-11-23'],
    ['2026-11-23', -365, '2025-11-23'],
  ] as const)('moves %s by %i days to %s', ([day, days, moved]) => {
    expect(addDays(day, days)).toBe(moved)
  })
})

describe('the months', () => {
  test('lists the first day of each, across a new year', () => {
    expect(months('2026-11-15', '2027-02-01')).toStrictEqual([
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
      '2027-02-01',
    ])
    expect(months('2026-11-15', '2026-10-31')).toStrictEqual([])
  })

  test.for([
    ['2026-12-01', '2026-12-31'],
    ['2027-02-01', '2027-02-28'],
    ['2028-02-01', '2028-02-29'],
    ['2026-04-01', '2026-04-30'],
  ] as const)('ends the month of %s on %s', ([month, end]) => {
    expect(monthEnd(month)).toBe(end)
  })
})

describe('mondayOf', () => {
  test('keeps a Monday and takes a Sunday back six days', () => {
    expect(mondayOf('2026-11-23')).toBe('2026-11-23')
    expect(mondayOf('2026-11-29')).toBe('2026-11-23')
    expect(mondayOf('2026-11-30')).toBe('2026-11-30')
  })
})

describe('parisMinutesFromNoon', () => {
  test.for([
    // Winter, UTC+1: 23:30Z is 00:30 in Paris
    ['2026-11-23T23:30:00.000Z', 750],
    ['2026-11-23T23:31:00.000Z', 751],
    // Summer, UTC+2: 22:30Z is 00:30 in Paris
    ['2026-07-01T22:30:00.000Z', 750],
    ['2026-07-01T22:31:00.000Z', 751],
    // Before midnight sorts before it
    ['2026-11-23T22:00:00.000Z', 660],
    // A wake time: 06:15 in Paris
    ['2026-12-02T05:15:00.000Z', 1095],
  ] as const)('reads %s in Paris time as %i', ([iso, minutes]) => {
    expect(parisMinutesFromNoon(iso)).toBe(minutes)
  })

  test('has nothing to say of no instant or an unreadable one', () => {
    expect(parisMinutesFromNoon(null)).toBeNull()
    expect(parisMinutesFromNoon('hier soir')).toBeNull()
  })
})

describe('isDay', () => {
  test('is a real calendar day, nothing that parses as another', () => {
    expect(isDay('2026-02-28')).toBe(true)
    expect(isDay('2028-02-29')).toBe(true)
    expect(isDay('2026-02-30')).toBe(false)
    expect(isDay('2026-13-01')).toBe(false)
    expect(isDay('2026-2-1')).toBe(false)
  })
})
