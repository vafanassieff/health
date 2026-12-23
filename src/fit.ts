import { Decoder, Stream } from '@garmin/fitsdk'
import type { ActivityMesg, FitMessages, LapMesg, SessionMesg } from '@garmin/fitsdk'
import {
  Array as Arr,
  Effect,
  Number as Num,
  Option,
  Order,
  Predicate,
  Result,
  Schema,
  pipe,
} from 'effect'

import { round } from './numbers.ts'
import { encode, simplify } from './polyline.ts'
import type { Point } from './polyline.ts'
import { fitSets } from './strength/sets.ts'
import type { StrengthSet } from './strength/sets.ts'

// An activity's FIT file, decoded with Garmin's FIT SDK, into the columns of activities, laps,
// samples and a strength session's strength_sets (see tables.ts)

class FitError extends Schema.TaggedError<FitError>()('FitError', {
  message: Schema.String,
}) {}

// A run's stride as the watch measures it at the wrist (Garmin's running dynamics), in Garmin
// Connect's units: milliseconds on the ground per step, centimetres of bounce, the bounce over the
// step's length in %, metres per step. All four follow the speed.
export interface Stride {
  readonly ground_contact_ms: number | null
  readonly vertical_oscillation_cm: number | null
  readonly vertical_ratio_pct: number | null
  readonly step_length_m: number | null
}

// A lap's or an activity's
interface AvgStride {
  readonly avg_ground_contact_ms: number | null
  readonly avg_vertical_oscillation_cm: number | null
  readonly avg_vertical_ratio_pct: number | null
  readonly avg_step_length_m: number | null
}

interface Lap extends AvgStride {
  readonly idx: number
  readonly start_time: string
  readonly elapsed_s: number | null
  readonly moving_s: number | null
  readonly distance_m: number | null
  readonly avg_hr: number | null
  readonly max_hr: number | null
  readonly avg_speed: number | null
  readonly max_speed: number | null
  readonly avg_cadence: number | null
  readonly avg_power: number | null
  readonly ascent_m: number | null
  readonly descent_m: number | null
  readonly intensity: string | null
  readonly trigger: string | null
  readonly workout_step: number | null
}

interface Sample extends Stride {
  readonly t: number
  readonly lat: number | null
  readonly lon: number | null
  readonly alt: number | null
  readonly hr: number | null
  readonly speed: number | null
  readonly cadence: number | null
  readonly power: number | null
  readonly distance: number | null
}

export interface FitActivity extends AvgStride {
  readonly fit_sport: string | null
  readonly fit_sub_sport: string | null
  readonly start_time: string
  // Local time minus UTC, from the activity message (the watch's zone)
  readonly utc_offset_s: number | null
  readonly elapsed_s: number | null
  readonly moving_s: number | null
  readonly distance_m: number | null
  readonly ascent_m: number | null
  readonly descent_m: number | null
  readonly avg_hr: number | null
  readonly max_hr: number | null
  readonly avg_speed: number | null
  readonly max_speed: number | null
  readonly avg_cadence: number | null
  readonly max_cadence: number | null
  readonly avg_power: number | null
  readonly max_power: number | null
  readonly norm_power: number | null
  readonly calories: number | null
  readonly training_load: number | null
  readonly aerobic_te: number | null
  readonly anaerobic_te: number | null
  readonly rpe: number | null
  readonly feel: number | null
  readonly hr_z1_s: number | null
  readonly hr_z2_s: number | null
  readonly hr_z3_s: number | null
  readonly hr_z4_s: number | null
  readonly hr_z5_s: number | null
  readonly hr_zone_bounds: string | null
  readonly workout_name: string | null
  readonly device: string | null
  readonly start_lat: number | null
  readonly start_lon: number | null
  readonly polyline: string | null
  readonly laps: ReadonlyArray<Lap>
  readonly samples: ReadonlyArray<Sample>
  // A strength session's active sets (strength/sets.ts); none for a run
  readonly sets: ReadonlyArray<StrengthSet>
}

// The FIT epoch (1989-12-31T00:00:00Z) in Unix seconds: local timestamps count from it
const fitEpoch = 631_065_600

// Sports whose FIT cadence is strides (one foot) per minute: Garmin Connect shows steps per minute
const onFoot: ReadonlySet<string> = new Set(['running', 'walking', 'hiking'])

const num = (value: unknown): number | null =>
  Predicate.isNumber(value) && Number.isFinite(value) ? value : null
const int = (value: unknown) => {
  const n = num(value)
  return n === null ? null : Math.round(n)
}
const str = (value: unknown): string | null => {
  if (Predicate.isString(value)) {
    return value
  }
  return Predicate.isNumber(value) ? String(value) : null
}
const iso = (value: unknown): string | null =>
  value instanceof Date && !Number.isNaN(value.getTime()) ? value.toISOString() : null
// Positions are semicircles: 2^31 of them per 180°
const degrees = (value: unknown) => {
  const n = num(value)
  return n === null ? null : round((n * 180) / 2 ** 31, 6)
}
const cadence = (whole: unknown, fraction: unknown, footed: boolean) => {
  const n = num(whole)
  if (n === null) {
    return null
  }
  return footed ? round((n + (num(fraction) ?? 0)) * 2, 1) : n
}

// FIT's millimetres of bounce and of step, as centimetres and metres
const stride = (stance: unknown, oscillation: unknown, ratio: unknown, step: unknown): Stride => {
  const bounce = num(oscillation)
  const length = num(step)
  return {
    ground_contact_ms: round(num(stance), 1),
    vertical_oscillation_cm: bounce === null ? null : round(bounce / 10, 2),
    vertical_ratio_pct: round(num(ratio), 2),
    step_length_m: length === null ? null : round(length / 1000, 4),
  }
}

const avgStride = (mesg: SessionMesg | LapMesg): AvgStride => {
  const avg = stride(
    mesg.avgStanceTime,
    mesg.avgVerticalOscillation,
    mesg.avgVerticalRatio,
    mesg.avgStepLength
  )
  return {
    avg_ground_contact_ms: avg.ground_contact_ms,
    avg_vertical_oscillation_cm: avg.vertical_oscillation_cm,
    avg_vertical_ratio_pct: avg.vertical_ratio_pct,
    avg_step_length_m: avg.step_length_m,
  }
}

// An activity's start (UTC ISO), to match an exported file with Garmin Connect's activity; null
// for what is not a FIT activity file (monitoring, settings…)
export const activityStart = (bytes: Uint8Array): string | null => {
  const decoder = new Decoder(Stream.fromByteArray(bytes))
  if (!decoder.isFIT()) {
    return null
  }
  const { messages } = decoder.read({ convertDateTimesToDates: true })
  if (str(messages.fileIdMesgs?.[0]?.type) !== 'activity') {
    return null
  }
  return iso(messages.sessionMesgs?.[0]?.startTime) ?? iso(messages.fileIdMesgs?.[0]?.timeCreated)
}

// A FIT activity file's messages, its first session and its start; else why it is not an activity
const activityFile = (bytes: Uint8Array) => {
  const decoder = new Decoder(Stream.fromByteArray(bytes))
  if (!decoder.isFIT()) {
    return Result.fail(new FitError({ message: 'not a FIT file' }))
  }
  // A truncated file (a watch's crash) still decodes up to the cut: keep what is there
  const { messages, errors } = decoder.read({
    convertDateTimesToDates: true,
    mergeHeartRates: true,
  })
  const fileType = str(messages.fileIdMesgs?.[0]?.type)
  if (fileType !== 'activity') {
    return Result.fail(
      new FitError({ message: `a FIT file of type ${fileType ?? 'unknown'}, not an activity` })
    )
  }
  const session = messages.sessionMesgs?.[0]
  const start = iso(session?.startTime) ?? iso(messages.recordMesgs?.[0]?.timestamp)
  if (session === undefined || start === null) {
    return Result.fail(
      new FitError({
        message: errors.length > 0 ? `no session: ${errors[0]?.message ?? ''}` : 'no session',
      })
    )
  }
  return Result.succeed({ messages, session, start })
}

// A multisport activity has one session per leg: they are summed, the first one's sport kept
const total = (
  sessions: ReadonlyArray<SessionMesg>,
  field: (session: SessionMesg) => unknown
): number | null => {
  const values = pipe(
    sessions,
    Arr.map((session) => num(field(session))),
    Arr.filter((value) => value !== null)
  )
  return values.length === 0 ? null : Num.sumAll(values)
}

// Local time minus UTC, to the quarter of an hour
const utcOffsetOf = (activity: ActivityMesg | undefined) => {
  const localTimestamp = num(activity?.localTimestamp)
  const timestamp = activity?.timestamp instanceof Date ? activity.timestamp.getTime() / 1000 : null
  return localTimestamp === null || timestamp === null
    ? null
    : Math.round((localTimestamp + fitEpoch - timestamp) / 900) * 900
}

const encodeBounds = Schema.encodeOption(Schema.fromJsonString(Schema.Array(Schema.Finite)))

// The first session's seconds in each HR zone, and the zones' upper bounds
const zonesOf = (messages: FitMessages) => {
  const zones = Option.getOrUndefined(
    Arr.findFirst(
      messages.timeInZoneMesgs ?? [],
      (zone) => zone.referenceMesg === 'session' && zone.referenceIndex === 0
    )
  )
  const inZone = (index: number) => round(num(zones?.timeInHrZone?.[index]), 1)
  const bounds = Arr.filter(zones?.hrZoneHighBoundary ?? [], Predicate.isNumber)
  return {
    hr_z1_s: inZone(1),
    hr_z2_s: inZone(2),
    hr_z3_s: inZone(3),
    hr_z4_s: inZone(4),
    hr_z5_s: inZone(5),
    hr_zone_bounds: bounds.length === 0 ? null : Option.getOrNull(encodeBounds(bounds)),
  }
}

// One per second, the last of a second wins
const samplesOf = (messages: FitMessages, start: string, footed: boolean): Array<Sample> => {
  const startMs = Date.parse(start)
  const bySecond = new Map<number, Sample>()
  for (const record of messages.recordMesgs ?? []) {
    if (!(record.timestamp instanceof Date)) {
      continue
    }
    const t = Math.round((record.timestamp.getTime() - startMs) / 1000)
    const lat = degrees(record.positionLat)
    const lon = degrees(record.positionLong)
    bySecond.set(t, {
      t,
      lat: lon === null ? null : lat,
      lon: lat === null ? null : lon,
      alt: round(num(record.enhancedAltitude) ?? num(record.altitude), 1),
      hr: int(record.heartRate),
      speed: round(num(record.enhancedSpeed) ?? num(record.speed), 3),
      cadence: cadence(record.cadence, record.fractionalCadence, footed),
      power: int(record.power),
      distance: round(num(record.distance), 1),
      ...stride(
        record.stanceTime,
        record.verticalOscillation,
        record.verticalRatio,
        record.stepLength
      ),
    })
  }
  return Arr.sortWith([...bySecond.values()], (sample) => sample.t, Order.Number)
}

const lapsOf = (messages: FitMessages, footed: boolean) =>
  Arr.flatMap(messages.lapMesgs ?? [], (lap, idx): Array<Lap> => {
    const lapStart = iso(lap.startTime)
    return lapStart === null
      ? []
      : [
          {
            idx,
            start_time: lapStart,
            elapsed_s: round(num(lap.totalElapsedTime), 3),
            moving_s: round(num(lap.totalTimerTime), 3),
            distance_m: round(num(lap.totalDistance), 2),
            avg_hr: int(lap.avgHeartRate),
            max_hr: int(lap.maxHeartRate),
            avg_speed: num(lap.enhancedAvgSpeed) ?? num(lap.avgSpeed),
            max_speed: num(lap.enhancedMaxSpeed) ?? num(lap.maxSpeed),
            avg_cadence: cadence(lap.avgCadence, lap.avgFractionalCadence, footed),
            avg_power: int(lap.avgPower),
            ...avgStride(lap),
            ascent_m: num(lap.totalAscent),
            descent_m: num(lap.totalDescent),
            intensity: str(lap.intensity),
            trigger: str(lap.lapTrigger),
            workout_step: int(lap.wktStepIndex),
          },
        ]
  })

// Where it started (the session's position, else the first sample's) and its route
const placeOf = (session: SessionMesg, samples: ReadonlyArray<Sample>) => {
  const route = Arr.flatMap(samples, (sample): Array<Point> =>
    sample.lat === null || sample.lon === null ? [] : [[sample.lat, sample.lon]]
  )
  return {
    start_lat: degrees(session.startPositionLat) ?? route[0]?.[0] ?? null,
    start_lon: degrees(session.startPositionLong) ?? route[0]?.[1] ?? null,
    polyline: route.length < 2 ? null : encode(simplify(route)),
  }
}

const activityOf = (messages: FitMessages, session: SessionMesg, start: string): FitActivity => {
  const sessions = messages.sessionMesgs ?? []
  const sport = str(session.sport)
  const footed = sport !== null && onFoot.has(sport)
  const samples = samplesOf(messages, start, footed)
  const fileId = messages.fileIdMesgs?.[0]
  const rpe = num(session.workoutRpe)
  return {
    fit_sport: sport,
    fit_sub_sport: str(session.subSport),
    start_time: start,
    utc_offset_s: utcOffsetOf(messages.activityMesgs?.[0]),
    elapsed_s: total(sessions, (s) => s.totalElapsedTime),
    moving_s: total(sessions, (s) => s.totalTimerTime),
    distance_m: total(sessions, (s) => s.totalDistance),
    ascent_m: total(sessions, (s) => s.totalAscent),
    descent_m: total(sessions, (s) => s.totalDescent),
    avg_hr: int(session.avgHeartRate),
    max_hr: int(session.maxHeartRate),
    avg_speed: num(session.enhancedAvgSpeed) ?? num(session.avgSpeed),
    max_speed: num(session.enhancedMaxSpeed) ?? num(session.maxSpeed),
    avg_cadence: cadence(session.avgCadence, session.avgFractionalCadence, footed),
    max_cadence: cadence(session.maxCadence, session.maxFractionalCadence, footed),
    avg_power: int(session.avgPower),
    max_power: int(session.maxPower),
    norm_power: int(session.normalizedPower),
    ...avgStride(session),
    calories: total(sessions, (s) => s.totalCalories),
    training_load: num(session.trainingLoadPeak),
    aerobic_te: num(session.totalTrainingEffect),
    anaerobic_te: num(session.totalAnaerobicTrainingEffect),
    rpe: rpe === null ? null : rpe / 10,
    feel: int(session.workoutFeel),
    ...zonesOf(messages),
    workout_name: str(messages.workoutMesgs?.[0]?.wktName),
    device: str(fileId?.garminProduct) ?? str(fileId?.product),
    ...placeOf(session, samples),
    laps: lapsOf(messages, footed),
    samples,
    sets: fitSets(messages.setMesgs ?? []),
  }
}

export const parseFit = (bytes: Uint8Array) =>
  Effect.try({
    try: () =>
      Result.map(activityFile(bytes), ({ messages, session, start }) =>
        activityOf(messages, session, start)
      ),
    catch: (error) =>
      new FitError({ message: error instanceof Error ? error.message : String(error) }),
  }).pipe(Effect.flatMap(Effect.fromResult))
