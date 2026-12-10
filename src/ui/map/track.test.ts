import { Array as Arr } from 'effect'
import { describe, expect, test } from 'vitest'

import { flightMs, marksOf, nearest, pointAt, pointsOf, routeOf, sameTrack } from './track.ts'
import type { TrackPoint } from './track.ts'

// A made-up course: 75 m eastwards along a parallel, up then down
const track: ReadonlyArray<TrackPoint> = [
  [6.1, 45.5, 1000, 0, 0],
  [6.1003, 45.5, 1005, 25, 12],
  [6.1006, 45.5, 1005, 50, 20],
  [6.1009, 45.5, 1000, 75, 26],
]

describe('nearest', () => {
  test('finds the course point under a position', () => {
    expect(nearest(track, 6.1, 45.5)).toBe(0)
    expect(nearest(track, 6.100_55, 45.500_01)).toBe(2)
    expect(nearest(track, 7, 46)).toBe(3)
  })

  test('counts a degree of longitude shorter than one of latitude', () => {
    const corner: ReadonlyArray<TrackPoint> = [
      [6.1, 45.5, 0, 0, null],
      [6.1, 45.501, 0, 110, null],
      [6.1012, 45.5, 0, 200, null],
    ]
    // 0.001° north is 111 m away, 0.0012° east only 93 m at this latitude
    expect(nearest(corner, 6.1012, 45.501)).toBe(1)
    expect(nearest(corner, 6.1011, 45.5009)).toBe(1)
    expect(nearest(corner, 6.1011, 45.5002)).toBe(2)
  })

  test('answers the start of a course without points', () => {
    expect(nearest([], 6, 45)).toBe(0)
  })
})

describe('pointAt', () => {
  test('gives the first point at a distance or past it, the finish beyond the course', () => {
    expect(pointAt(track, 0)).toBe(0)
    expect(pointAt(track, 0.03)).toBe(2)
    expect(pointAt(track, 0.05)).toBe(2)
    expect(pointAt(track, 12)).toBe(3)
  })
})

describe('routeOf', () => {
  test('draws each step as a line carrying its grade', () => {
    const route = routeOf(track)
    expect(route.features).toHaveLength(3)
    expect(Arr.map(route.features, (feature) => feature.properties.grade)).toStrictEqual([
      20, 0, -20,
    ])
    expect(route.features[0]?.geometry.coordinates).toStrictEqual([
      [6.1, 45.5],
      [6.1003, 45.5],
    ])
  })

  test('gives a step without distance no grade', () => {
    const still: ReadonlyArray<TrackPoint> = [
      [6, 45, 100, 0, null],
      [6, 45, 130, 0, null],
    ]
    expect(routeOf(still).features[0]?.properties.grade).toBe(0)
    expect(routeOf([]).features).toStrictEqual([])
  })
})

describe('pointsOf', () => {
  test('places the points named, leaving out the ones past the course', () => {
    const points = pointsOf(track, [1, 9, 3])
    expect(Arr.map(points.features, (feature) => feature.geometry.coordinates)).toStrictEqual([
      [6.1003, 45.5],
      [6.1009, 45.5],
    ])
    expect(pointsOf(track, []).features).toStrictEqual([])
  })
})

describe('marksOf', () => {
  test('shares one mark between an aid station and its cutoff', () => {
    expect(
      marksOf(
        [
          { km: 12, name: 'Les Chapieux' },
          { km: 31.52, name: 'Col du Bonhomme' },
        ],
        [
          { km: 31.5, time: '14:30' },
          { km: 44, time: '18:00' },
        ]
      )
    ).toStrictEqual([
      { km: 12, label: 'Les Chapieux', kind: 'aid' },
      { km: 31.52, label: 'Col du Bonhomme ⏱ 14:30', kind: 'cutoff' },
      { km: 44, label: '⏱ 18:00', kind: 'cutoff' },
    ])
  })

  test('marks nothing on a race without stations or cutoffs', () => {
    expect(marksOf([], [])).toStrictEqual([])
  })
})

describe('sameTrack', () => {
  test('tells a course read again from another one', () => {
    expect(sameTrack(track, track)).toBe(true)
    expect(sameTrack(track, structuredClone(track))).toBe(true)
    expect(sameTrack(track, track.slice(0, 3))).toBe(false)
    // The same line with another predicted time
    expect(
      sameTrack(
        track,
        Arr.map(track, (point, i): TrackPoint =>
          i === 2 ? [point[0], point[1], point[2], 50, 21] : point
        )
      )
    ).toBe(false)
  })
})

describe('flightMs', () => {
  test('flies 12 s a 10 km, between 20 s and 2 min', () => {
    expect(flightMs(5)).toBe(20_000)
    expect(flightMs(42)).toBe(50_400)
    expect(flightMs(170)).toBe(120_000)
  })
})
