// A course on the race map, without a map: its points and its marks, the point under a pointer
// or at a distance, and the course as the GeoJSON MapLibre draws.

// A course point: longitude, latitude, altitude (m), metres from the start, predicted seconds
export type TrackPoint = readonly [number, number, number, number, number | null]

export interface MapMark {
  readonly km: number
  readonly label: string
  readonly kind: 'aid' | 'cutoff'
}

// The flight: 12 s a 10 km, between 20 s and 2 min
export const flightMs = (km: number) => Math.min(120_000, Math.max(20_000, km * 1200))

// The index of the course point nearest a position (a few thousand points: a scan is enough)
export const nearest = (track: ReadonlyArray<TrackPoint>, lon: number, lat: number) => {
  const scale = Math.cos((lat * Math.PI) / 180)
  let best = 0
  let bestDistance = Number.POSITIVE_INFINITY
  for (const [i, [x, y]] of track.entries()) {
    const distance = ((x - lon) * scale) ** 2 + (y - lat) ** 2
    if (distance < bestDistance) {
      best = i
      bestDistance = distance
    }
  }
  return best
}

// The course point at a distance (km): the finish past it
export const pointAt = (track: ReadonlyArray<TrackPoint>, km: number) => {
  const i = track.findIndex((point) => point[3] >= km * 1000)
  return i === -1 ? track.length - 1 : i
}

// Each step of the course as a line with its grade (%), for the color
export const routeOf = (track: ReadonlyArray<TrackPoint>) => ({
  type: 'FeatureCollection' as const,
  features: track.slice(1).map((point, i) => {
    const previous = track[i] ?? point
    const run = point[3] - previous[3]
    return {
      type: 'Feature' as const,
      properties: { grade: run > 0 ? (100 * (point[2] - previous[2])) / run : 0 },
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [previous[0], previous[1]],
          [point[0], point[1]],
        ],
      },
    }
  }),
})

export const pointsOf = (track: ReadonlyArray<TrackPoint>, indices: ReadonlyArray<number>) => ({
  type: 'FeatureCollection' as const,
  features: indices.flatMap((i) => {
    const point = track[i]
    return point === undefined
      ? []
      : [
          {
            type: 'Feature' as const,
            properties: {},
            geometry: { type: 'Point' as const, coordinates: [point[0], point[1]] },
          },
        ]
  }),
})

// A race's marks, one a place: an aid station and its cutoff at the same km share it
export const marksOf = (
  aids: ReadonlyArray<{ readonly km: number; readonly name: string }>,
  cutoffs: ReadonlyArray<{ readonly km: number; readonly time: string }>
): ReadonlyArray<MapMark> => {
  const at = (km: number) => (other: { readonly km: number }) => Math.abs(other.km - km) < 0.05
  return [
    ...aids.map((aid): MapMark => {
      const cutoff = cutoffs.find(at(aid.km))
      return cutoff === undefined
        ? { km: aid.km, label: aid.name, kind: 'aid' }
        : { km: aid.km, label: `${aid.name} ⏱ ${cutoff.time}`, kind: 'cutoff' }
    }),
    ...cutoffs
      .filter((cutoff) => !aids.some(at(cutoff.km)))
      .map((cutoff): MapMark => ({ km: cutoff.km, label: `⏱ ${cutoff.time}`, kind: 'cutoff' })),
  ]
}

// Whether two courses are the same, point for point (a page's data read again is a new array)
export const sameTrack = (a: ReadonlyArray<TrackPoint>, b: ReadonlyArray<TrackPoint>) =>
  a === b ||
  (a.length === b.length &&
    a.every((point, i) => {
      const other = b[i]
      return other !== undefined && point.every((value, k) => value === other[k])
    }))
