import {
  Array as Arr,
  DateTime,
  Number as Num,
  Option,
  Order,
  Predicate,
  Record as Rec,
  Schema,
  String as Str,
  pipe,
} from 'effect'

import { clock, round } from './numbers.ts'
import type { ActivityRow, BodyRow, DailyRow as Day, PlannedWorkoutRow } from './tables.ts'

// Garmin Connect's JSON (the sync's files, see garmin/sync.ts) and the "Export your data"
// zip's, into rows. Both use the same names for most fields (the export dumps the same DTOs), with
// other units in the export's activity summaries. Every field is optional: Garmin leaves out what
// a day or a device does not have.

// What a summary or a day's record gives of its row: the rest comes from elsewhere, or stays NULL
export type ActivitySummary = Partial<ActivityRow> &
  Pick<ActivityRow, 'id' | 'sport' | 'start_time' | 'start_local'>
export type DailyRow = Partial<Day> & Pick<Day, 'day'>
export type { BodyRow } from './tables.ts'
export type PlannedWorkout = PlannedWorkoutRow

const Numeric = Schema.optional(Schema.NullOr(Schema.Finite))
const Text = Schema.optional(Schema.NullOr(Schema.String))
// Epoch milliseconds, or Garmin's "YYYY-MM-DD HH:MM:SS(.f)" / "YYYY-MM-DDTHH:MM:SS(.f)"
const Instant = Schema.optional(Schema.NullOr(Schema.Union([Schema.Finite, Schema.String])))

const nullable = <A>(value: A | null | undefined): A | null => value ?? null
const positive = (value: number | null | undefined) =>
  value === null || value === undefined || value <= 0 ? null : value

// A UTC instant as ISO 8601 (Garmin's strings without a zone are UTC when they say GMT)
const utcIso = (value: number | string | null | undefined): string | null => {
  if (value === null || value === undefined) {
    return null
  }
  const millis = Predicate.isNumber(value)
    ? value
    : Date.parse(`${pipe(value, Str.replace(' ', 'T'), Str.replace(/Z$/u, ''))}Z`)
  return pipe(DateTime.make(millis), Option.map(DateTime.formatIso), Option.getOrNull)
}
// A local wall time as YYYY-MM-DDTHH:MM:SS: Garmin's local epochs are the wall time read as UTC
const localIso = (value: number | string | null | undefined): string | null => {
  const iso = utcIso(value)
  return iso === null ? null : Str.slice(iso, 0, 19)
}

const Gear = Schema.Struct({ displayName: Text, customMakeModel: Text })

// The activity list's items, plus the sync's `gear` (filterGear)
const ApiActivity = Schema.Struct({
  activityId: Schema.Finite,
  activityName: Text,
  startTimeGMT: Schema.String,
  startTimeLocal: Schema.String,
  activityType: Schema.Struct({ typeKey: Schema.String }),
  distance: Numeric,
  duration: Numeric,
  elapsedDuration: Numeric,
  movingDuration: Numeric,
  elevationGain: Numeric,
  elevationLoss: Numeric,
  averageHR: Numeric,
  maxHR: Numeric,
  averageSpeed: Numeric,
  maxSpeed: Numeric,
  averageRunningCadenceInStepsPerMinute: Numeric,
  maxRunningCadenceInStepsPerMinute: Numeric,
  averageBikingCadenceInRevPerMinute: Numeric,
  maxBikingCadenceInRevPerMinute: Numeric,
  avgPower: Numeric,
  maxPower: Numeric,
  normPower: Numeric,
  calories: Numeric,
  activityTrainingLoad: Numeric,
  aerobicTrainingEffect: Numeric,
  anaerobicTrainingEffect: Numeric,
  trainingEffectLabel: Text,
  vO2MaxValue: Numeric,
  hrTimeInZone_1: Numeric,
  hrTimeInZone_2: Numeric,
  hrTimeInZone_3: Numeric,
  hrTimeInZone_4: Numeric,
  hrTimeInZone_5: Numeric,
  startLatitude: Numeric,
  startLongitude: Numeric,
  gear: Schema.optional(Schema.NullOr(Schema.Array(Gear))),
})

// The export's summarizedActivities items: milliseconds, centimetres, speeds in cm/ms (×10 for
// m/s), the type as a plain key. Only what FIT files do not hold is trusted (a FIT file's values
// win, see ingest.ts); its physical values only stand in for an activity without one.
const ExportActivity = Schema.Struct({
  activityId: Schema.Finite,
  name: Text,
  activityType: Schema.String,
  startTimeGmt: Schema.Finite,
  startTimeLocal: Schema.Finite,
  duration: Numeric,
  elapsedDuration: Numeric,
  movingDuration: Numeric,
  distance: Numeric,
  elevationGain: Numeric,
  elevationLoss: Numeric,
  avgHr: Numeric,
  maxHr: Numeric,
  avgSpeed: Numeric,
  maxSpeed: Numeric,
  avgPower: Numeric,
  maxPower: Numeric,
  normPower: Numeric,
  activityTrainingLoad: Numeric,
  aerobicTrainingEffect: Numeric,
  anaerobicTrainingEffect: Numeric,
  trainingEffectLabel: Text,
  vO2MaxValue: Numeric,
  startLatitude: Numeric,
  startLongitude: Numeric,
})

const gearNames = (gear: ReadonlyArray<typeof Gear.Type> | null | undefined) =>
  gear === null || gear === undefined
    ? null
    : pipe(
        gear,
        Arr.map((item) => item.displayName ?? item.customMakeModel),
        Arr.filter((name) => Predicate.isString(name)),
        Arr.join(', ')
      )

export const apiActivity = (json: unknown): Option.Option<ActivitySummary> =>
  Schema.decodeUnknownOption(ApiActivity)(json).pipe(
    Option.flatMap((a): Option.Option<ActivitySummary> => {
      const startTime = utcIso(a.startTimeGMT)
      const startLocal = localIso(a.startTimeLocal)
      if (startTime === null || startLocal === null) {
        return Option.none()
      }
      return Option.some({
        id: a.activityId,
        name: nullable(a.activityName),
        sport: a.activityType.typeKey,
        start_time: startTime,
        start_local: startLocal,
        day: Str.slice(startLocal, 0, 10),
        elapsed_s: nullable(a.elapsedDuration ?? a.duration),
        moving_s: nullable(a.movingDuration),
        distance_m: nullable(a.distance),
        ascent_m: nullable(a.elevationGain),
        descent_m: nullable(a.elevationLoss),
        avg_hr: round(a.averageHR),
        max_hr: round(a.maxHR),
        avg_speed: nullable(a.averageSpeed),
        max_speed: nullable(a.maxSpeed),
        avg_cadence: round(
          a.averageRunningCadenceInStepsPerMinute ?? a.averageBikingCadenceInRevPerMinute,
          1
        ),
        max_cadence: round(
          a.maxRunningCadenceInStepsPerMinute ?? a.maxBikingCadenceInRevPerMinute,
          1
        ),
        avg_power: round(a.avgPower),
        max_power: round(a.maxPower),
        norm_power: round(a.normPower),
        calories: round(a.calories),
        training_load: nullable(a.activityTrainingLoad),
        aerobic_te: round(a.aerobicTrainingEffect, 1),
        anaerobic_te: round(a.anaerobicTrainingEffect, 1),
        te_label: nullable(a.trainingEffectLabel),
        vo2max: nullable(a.vO2MaxValue),
        hr_z1_s: nullable(a.hrTimeInZone_1),
        hr_z2_s: nullable(a.hrTimeInZone_2),
        hr_z3_s: nullable(a.hrTimeInZone_3),
        hr_z4_s: nullable(a.hrTimeInZone_4),
        hr_z5_s: nullable(a.hrTimeInZone_5),
        gear: gearNames(a.gear),
        start_lat: nullable(a.startLatitude),
        start_lon: nullable(a.startLongitude),
      })
    })
  )

const ms = (value: number | null | undefined) =>
  value === null || value === undefined ? null : value / 1000
const cm = (value: number | null | undefined) =>
  value === null || value === undefined ? null : value / 100
const hoursOfMinutes = (value: number | null | undefined) =>
  value === null || value === undefined ? null : Math.round(value / 60)

export const exportActivity = (json: unknown): Option.Option<ActivitySummary> =>
  Schema.decodeUnknownOption(ExportActivity)(json).pipe(
    Option.flatMap((a): Option.Option<ActivitySummary> => {
      const startTime = utcIso(a.startTimeGmt)
      const startLocal = localIso(a.startTimeLocal)
      if (startTime === null || startLocal === null) {
        return Option.none()
      }
      return Option.some({
        id: a.activityId,
        name: nullable(a.name),
        sport: a.activityType,
        start_time: startTime,
        start_local: startLocal,
        day: Str.slice(startLocal, 0, 10),
        elapsed_s: ms(a.elapsedDuration ?? a.duration),
        moving_s: ms(a.movingDuration),
        distance_m: cm(a.distance),
        ascent_m: cm(a.elevationGain),
        descent_m: cm(a.elevationLoss),
        avg_hr: round(a.avgHr),
        max_hr: round(a.maxHr),
        avg_speed: a.avgSpeed === null || a.avgSpeed === undefined ? null : a.avgSpeed * 10,
        max_speed: a.maxSpeed === null || a.maxSpeed === undefined ? null : a.maxSpeed * 10,
        avg_power: round(a.avgPower),
        max_power: round(a.maxPower),
        norm_power: round(a.normPower),
        training_load: nullable(a.activityTrainingLoad),
        aerobic_te: round(a.aerobicTrainingEffect, 1),
        anaerobic_te: round(a.anaerobicTrainingEffect, 1),
        te_label: nullable(a.trainingEffectLabel),
        vo2max: nullable(a.vO2MaxValue),
        start_lat: nullable(a.startLatitude),
        start_lon: nullable(a.startLongitude),
      })
    })
  )

// The export's activity summaries file: [{ summarizedActivitiesExport: [...] }]
export const exportActivities = (json: unknown): Array<ActivitySummary> =>
  Arr.flatMap(
    Predicate.isIterable(json) && !Predicate.isString(json) ? [...json] : [json],
    (wrapper) =>
      Predicate.hasProperty(wrapper, 'summarizedActivitiesExport') &&
      Arr.isArray(wrapper.summarizedActivitiesExport)
        ? Arr.flatMap(wrapper.summarizedActivitiesExport, (item) =>
            Option.toArray(exportActivity(item))
          )
        : []
  )

// --- Days. One mapper per kind of record; a record of the export goes through every mapper that
// decodes it, the API's daily file through the one of each of its parts.

const CalendarDate = Schema.Union([Schema.String, Schema.Struct({ date: Schema.String })])
const dayOf = (value: typeof CalendarDate.Type | null | undefined) => {
  const text = Predicate.isString(value) ? value : value?.date
  return text !== undefined && /^\d{4}-\d{2}-\d{2}/u.test(text) ? Str.slice(text, 0, 10) : null
}

// get_stats (the API) and the export's UDS files (the same user daily summary, stress and body
// battery nested)
const Stats = Schema.Struct({
  calendarDate: CalendarDate,
  totalSteps: Numeric,
  totalDistanceMeters: Numeric,
  activeKilocalories: Numeric,
  totalKilocalories: Numeric,
  restingHeartRate: Numeric,
  minHeartRate: Numeric,
  maxHeartRate: Numeric,
  averageStressLevel: Numeric,
  maxStressLevel: Numeric,
  moderateIntensityMinutes: Numeric,
  vigorousIntensityMinutes: Numeric,
  bodyBatteryHighestValue: Numeric,
  bodyBatteryLowestValue: Numeric,
  bodyBatteryAtWakeTime: Numeric,
  bodyBatteryChargedValue: Numeric,
  bodyBatteryDrainedValue: Numeric,
  avgWakingRespirationValue: Numeric,
  averageSpo2: Numeric,
  allDayStress: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        aggregatorList: Schema.optional(
          Schema.Array(
            Schema.Struct({ type: Text, averageStressLevel: Numeric, maxStressLevel: Numeric })
          )
        ),
      })
    )
  ),
  bodyBattery: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        chargedValue: Numeric,
        drainedValue: Numeric,
        bodyBatteryStatList: Schema.optional(
          Schema.Array(Schema.Struct({ bodyBatteryStatType: Text, statsValue: Numeric }))
        ),
      })
    )
  ),
  respiration: Schema.optional(
    Schema.NullOr(Schema.Struct({ avgWakingRespirationValue: Numeric }))
  ),
})

const statsRow = (s: typeof Stats.Type, day: string): DailyRow => {
  const stress = Option.getOrUndefined(
    Arr.findFirst(s.allDayStress?.aggregatorList ?? [], (item) => item.type === 'TOTAL')
  )
  const battery = (type: string) =>
    Option.getOrUndefined(
      Arr.findFirst(
        s.bodyBattery?.bodyBatteryStatList ?? [],
        (item) => item.bodyBatteryStatType === type
      )
    )?.statsValue
  return {
    day,
    steps: nullable(s.totalSteps),
    distance_m: nullable(s.totalDistanceMeters),
    active_kcal: round(s.activeKilocalories),
    total_kcal: round(s.totalKilocalories),
    resting_hr: positive(s.restingHeartRate),
    min_hr: positive(s.minHeartRate),
    max_hr: positive(s.maxHeartRate),
    // -1 / -2: not enough data
    stress_avg: positive(s.averageStressLevel ?? stress?.averageStressLevel),
    stress_max: positive(s.maxStressLevel ?? stress?.maxStressLevel),
    intensity_moderate_min: nullable(s.moderateIntensityMinutes),
    intensity_vigorous_min: nullable(s.vigorousIntensityMinutes),
    body_battery_high: nullable(s.bodyBatteryHighestValue ?? battery('HIGHEST')),
    body_battery_low: nullable(s.bodyBatteryLowestValue ?? battery('LOWEST')),
    body_battery_wake: nullable(s.bodyBatteryAtWakeTime ?? battery('WAKEUP')),
    body_battery_charged: nullable(s.bodyBatteryChargedValue ?? s.bodyBattery?.chargedValue),
    body_battery_drained: nullable(s.bodyBatteryDrainedValue ?? s.bodyBattery?.drainedValue),
    respiration_avg: positive(
      s.avgWakingRespirationValue ?? s.respiration?.avgWakingRespirationValue
    ),
    spo2_avg: positive(s.averageSpo2),
  }
}

// get_sleep_data's dailySleepDTO, and the export's sleepData records
const Sleep = Schema.Struct({
  calendarDate: CalendarDate,
  sleepStartTimestampGMT: Instant,
  sleepEndTimestampGMT: Instant,
  sleepTimeSeconds: Numeric,
  deepSleepSeconds: Numeric,
  lightSleepSeconds: Numeric,
  remSleepSeconds: Numeric,
  awakeSleepSeconds: Numeric,
  napTimeSeconds: Numeric,
  sleepScores: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        overall: Schema.optional(Schema.NullOr(Schema.Struct({ value: Numeric }))),
        overallScore: Numeric,
      })
    )
  ),
})

const sleepRow = (s: typeof Sleep.Type, day: string): DailyRow => {
  const stages = [s.deepSleepSeconds, s.lightSleepSeconds, s.remSleepSeconds]
  const staged = Arr.every(stages, (stage): stage is number => Predicate.isNumber(stage))
    ? Num.sumAll(stages)
    : null
  return {
    day,
    sleep_start: utcIso(s.sleepStartTimestampGMT),
    sleep_end: utcIso(s.sleepEndTimestampGMT),
    sleep_s: positive(s.sleepTimeSeconds ?? staged),
    deep_s: nullable(s.deepSleepSeconds),
    light_s: nullable(s.lightSleepSeconds),
    rem_s: nullable(s.remSleepSeconds),
    awake_s: nullable(s.awakeSleepSeconds),
    nap_s: nullable(s.napTimeSeconds),
    sleep_score: nullable(s.sleepScores?.overall?.value ?? s.sleepScores?.overallScore),
  }
}

// get_hrv_data's hrvSummary
const Hrv = Schema.Struct({
  calendarDate: CalendarDate,
  lastNightAvg: Numeric,
  weeklyAvg: Numeric,
  status: Text,
  baseline: Schema.optional(
    Schema.NullOr(Schema.Struct({ balancedLow: Numeric, balancedUpper: Numeric }))
  ),
})

const hrvRow = (h: typeof Hrv.Type, day: string): DailyRow => ({
  day,
  hrv: positive(h.lastNightAvg),
  hrv_weekly: positive(h.weeklyAvg),
  hrv_status: nullable(h.status),
  hrv_baseline_low: nullable(h.baseline?.balancedLow),
  hrv_baseline_high: nullable(h.baseline?.balancedUpper),
})

// get_training_readiness's items (several a day: the morning's is kept, see readinessOfDay)
const Readiness = Schema.Struct({
  calendarDate: CalendarDate,
  timestamp: Instant,
  score: Schema.Finite,
  level: Text,
  feedbackShort: Text,
  recoveryTime: Numeric,
  acuteLoad: Numeric,
  inputContext: Text,
  hrvFactorPercent: Numeric,
})
type ReadinessRecord = typeof Readiness.Type
const decodeReadiness = Schema.decodeUnknownOption(Readiness)

const readinessRow = (r: ReadinessRecord, day: string): DailyRow => ({
  day,
  readiness: r.score,
  readiness_level: nullable(r.level),
  readiness_feedback: nullable(r.feedbackShort),
  recovery_time_h: hoursOfMinutes(r.recoveryTime),
  acute_load: nullable(r.acuteLoad),
})

// The first after waking up, else the day's first
const readinessOfDay = (records: ReadonlyArray<ReadinessRecord>) => {
  const sorted = Arr.sortWith(records, (r) => utcIso(r.timestamp) ?? '', Order.String)
  return (
    Option.getOrUndefined(Arr.findFirst(sorted, (r) => r.inputContext === 'AFTER_WAKEUP_RESET')) ??
    sorted[0]
  )
}

// get_max_metrics' items ({ generic, cycling }), and the export's MaxMet records
const VO2 = Schema.Struct({
  calendarDate: CalendarDate,
  vo2MaxPreciseValue: Numeric,
  vo2MaxValue: Numeric,
})
const MaxMetrics = Schema.Struct({
  generic: Schema.optional(Schema.NullOr(VO2)),
  cycling: Schema.optional(Schema.NullOr(VO2)),
})
const ExportMaxMet = Schema.Struct({
  calendarDate: CalendarDate,
  vo2MaxValue: Schema.Finite,
  sport: Text,
})

// get_race_predictions' daily items, and the export's RunRacePredictions records
const RacePredictions = Schema.Struct({
  calendarDate: CalendarDate,
  time5K: Numeric,
  time10K: Numeric,
  timeHalfMarathon: Numeric,
  timeMarathon: Numeric,
  raceTime5K: Numeric,
  raceTime10K: Numeric,
  raceTimeHalf: Numeric,
  raceTimeMarathon: Numeric,
})

const raceRow = (r: typeof RacePredictions.Type, day: string): DailyRow => ({
  day,
  race_5k_s: round(r.time5K ?? r.raceTime5K),
  race_10k_s: round(r.time10K ?? r.raceTime10K),
  race_half_s: round(r.timeHalfMarathon ?? r.raceTimeHalf),
  race_marathon_s: round(r.timeMarathon ?? r.raceTimeMarathon),
})

// get_training_status: its latest status by device, kept only when it is this day's
const TrainingStatus = Schema.Struct({
  mostRecentTrainingStatus: Schema.optional(
    Schema.NullOr(
      Schema.Struct({
        latestTrainingStatusData: Schema.optional(
          Schema.NullOr(
            Schema.Record(
              Schema.String,
              Schema.Struct({
                calendarDate: Text,
                primaryTrainingDevice: Schema.optional(Schema.NullOr(Schema.Boolean)),
                trainingStatusFeedbackPhrase: Text,
                acuteTrainingLoadDTO: Schema.optional(
                  Schema.NullOr(
                    Schema.Struct({
                      dailyTrainingLoadAcute: Numeric,
                      dailyTrainingLoadChronic: Numeric,
                    })
                  )
                ),
              })
            )
          )
        ),
      })
    )
  ),
})

const statusRow = (s: typeof TrainingStatus.Type, day: string): DailyRow | null => {
  const devices = Rec.values(s.mostRecentTrainingStatus?.latestTrainingStatusData ?? {})
  const status =
    Option.getOrUndefined(Arr.findFirst(devices, (d) => d.primaryTrainingDevice === true)) ??
    devices[0]
  if (status?.calendarDate !== day) {
    return null
  }
  return {
    day,
    training_status: nullable(status.trainingStatusFeedbackPhrase),
    chronic_load: positive(status.acuteTrainingLoadDTO?.dailyTrainingLoadChronic),
  }
}

// Fields set by later rows win, nulls never erase
const mergeDaily = (rows: ReadonlyArray<DailyRow | null>): DailyRow | null => {
  let merged: DailyRow | null = null
  for (const row of rows) {
    if (row !== null) {
      merged = {
        ...(merged ?? { day: row.day }),
        ...Rec.filter<string, unknown>(row, Predicate.isNotNullish),
      }
    }
  }
  return merged
}

const decode =
  <S extends Schema.Codec<unknown, unknown>>(schema: S) =>
  (json: unknown) =>
    Option.getOrNull(Schema.decodeUnknownOption(schema)(json))

// The sync's connect/daily/YYYY/<date>.json
const DailyFile = Schema.Struct({
  date: Schema.String,
  stats: Schema.optional(Schema.Unknown),
  sleep: Schema.optional(Schema.Unknown),
  hrv: Schema.optional(Schema.Unknown),
  training_readiness: Schema.optional(Schema.Unknown),
  training_status: Schema.optional(Schema.Unknown),
  max_metrics: Schema.optional(Schema.Unknown),
  race_predictions: Schema.optional(Schema.Unknown),
})
const SleepFile = Schema.Struct({
  dailySleepDTO: Schema.optional(Schema.NullOr(Schema.Unknown)),
  avgOvernightHrv: Numeric,
  hrvStatus: Text,
  restingHeartRate: Numeric,
})
const HrvFile = Schema.Struct({ hrvSummary: Schema.optional(Schema.NullOr(Schema.Unknown)) })

export const apiDaily = (json: unknown): DailyRow | null => {
  const file = decode(DailyFile)(json)
  if (file === null) {
    return null
  }
  const { date: day } = file
  const stats = decode(Stats)(file.stats)
  const sleepFile = decode(SleepFile)(file.sleep)
  const sleep = decode(Sleep)(sleepFile?.dailySleepDTO)
  const hrv = decode(Hrv)(decode(HrvFile)(file.hrv)?.hrvSummary)
  const readiness = readinessOfDay(
    Arr.isArray(file.training_readiness)
      ? Arr.flatMap(file.training_readiness, (item) => Option.toArray(decodeReadiness(item)))
      : []
  )
  const maxMetrics = Arr.isArray(file.max_metrics)
    ? pipe(
        file.max_metrics,
        Arr.map((item) => decode(MaxMetrics)(item)),
        Arr.findFirst((item) => item !== null),
        Option.getOrUndefined
      )
    : null
  const races = decode(RacePredictions)(file.race_predictions)
  const status = decode(TrainingStatus)(file.training_status)
  return mergeDaily([
    { day },
    stats === null ? null : statsRow(stats, day),
    sleep === null ? null : sleepRow(sleep, day),
    sleepFile === null
      ? null
      : {
          day,
          hrv: positive(sleepFile.avgOvernightHrv),
          hrv_status: nullable(sleepFile.hrvStatus),
          resting_hr: positive(sleepFile.restingHeartRate),
        },
    hrv === null ? null : hrvRow(hrv, day),
    readiness === undefined ? null : readinessRow(readiness, day),
    {
      day,
      vo2max: nullable(maxMetrics?.generic?.vo2MaxPreciseValue ?? maxMetrics?.generic?.vo2MaxValue),
      vo2max_cycling: nullable(
        maxMetrics?.cycling?.vo2MaxPreciseValue ?? maxMetrics?.cycling?.vo2MaxValue
      ),
    },
    races === null ? null : raceRow(races, day),
    status === null ? null : statusRow(status, day),
  ])
}

// Every object with a calendarDate, wherever it is in the export's file (arrays, wrappers)
const records = (json: unknown): Array<Record<string, unknown>> => {
  if (Arr.isArray(json)) {
    return Arr.flatMap(json, (item) => records(item))
  }
  if (!Predicate.isObject(json) || Arr.isArray(json)) {
    return []
  }
  if ('calendarDate' in json) {
    return [json]
  }
  return Arr.flatMap(Rec.values(json), (item) => records(item))
}

// The export's wellness files (UDS, sleep, HRV, readiness, max metrics, race predictions), as
// rows by day
export const exportDaily = (json: unknown): Array<DailyRow> => {
  const byDay = new Map<string, Array<DailyRow | null>>()
  const readiness = new Map<string, Array<ReadinessRecord>>()
  for (const record of records(json)) {
    const day = dayOf(decode(Schema.Struct({ calendarDate: CalendarDate }))(record)?.calendarDate)
    if (day === null) {
      continue
    }
    const rows = byDay.get(day) ?? []
    byDay.set(day, rows)
    const stats = decode(Stats)(record)
    if (stats !== null && ('totalSteps' in record || 'restingHeartRate' in record)) {
      rows.push(statsRow(stats, day))
    }
    const sleep = decode(Sleep)(record)
    if (sleep !== null && 'sleepStartTimestampGMT' in record) {
      rows.push(sleepRow(sleep, day))
    }
    const hrv = decode(Hrv)(record)
    if (hrv !== null && 'lastNightAvg' in record) {
      rows.push(hrvRow(hrv, day))
    }
    const ready = decode(Readiness)(record)
    if (ready !== null && 'hrvFactorPercent' in record) {
      readiness.set(day, [...(readiness.get(day) ?? []), ready])
    }
    const maxMet = decode(ExportMaxMet)(record)
    if (maxMet !== null) {
      rows.push(
        Str.toUpperCase(maxMet.sport ?? '') === 'CYCLING'
          ? { day, vo2max_cycling: maxMet.vo2MaxValue }
          : { day, vo2max: maxMet.vo2MaxValue }
      )
    }
    const races = decode(RacePredictions)(record)
    if (races !== null && ('raceTime5K' in record || 'time5K' in record)) {
      rows.push(raceRow(races, day))
    }
  }
  for (const [day, items] of readiness) {
    const morning = readinessOfDay(items)
    if (morning !== undefined) {
      byDay.get(day)?.push(readinessRow(morning, day))
    }
  }
  return pipe(
    [...byDay.values()],
    Arr.map((items) => mergeDaily(items)),
    Arr.filter((row) => row !== null)
  )
}

// --- Weigh-ins: get_body_composition's month (grams, zeros for what the scale does not measure),
// the export's biometrics

const WeightRecord = Schema.Struct({
  samplePk: Numeric,
  timestampGMT: Instant,
  date: Instant,
  calendarDate: Schema.optional(Schema.NullOr(CalendarDate)),
  weight: Schema.Finite,
  bmi: Numeric,
  bodyFat: Numeric,
  bodyWater: Numeric,
  boneMass: Numeric,
  muscleMass: Numeric,
  visceralFat: Numeric,
  sourceType: Text,
  metaData: Schema.optional(
    Schema.NullOr(Schema.Struct({ calendarDate: Schema.optional(Schema.NullOr(CalendarDate)) }))
  ),
})

// Grams in the API, kilograms or grams in the export
const kg = (value: number | null | undefined) => {
  const n = positive(value)
  return n === null ? null : round(n > 1000 ? n / 1000 : n, 2)
}

const bodyRow = (w: typeof WeightRecord.Type): BodyRow | null => {
  const day = dayOf(w.calendarDate ?? w.metaData?.calendarDate)
  const time = utcIso(w.timestampGMT) ?? (day === null ? null : `${day}T00:00:00.000Z`)
  if (day === null || time === null) {
    return null
  }
  return {
    time,
    day,
    weight_kg: kg(w.weight),
    bmi: positive(w.bmi),
    body_fat_pct: positive(w.bodyFat),
    body_water_pct: positive(w.bodyWater),
    muscle_mass_kg: kg(w.muscleMass),
    bone_mass_kg: kg(w.boneMass),
    visceral_fat: positive(w.visceralFat),
    source: nullable(w.sourceType),
  }
}

const BodyFile = Schema.Struct({
  startDate: Schema.String,
  endDate: Schema.String,
  dateWeightList: Schema.Array(Schema.Unknown),
})

// The month's weigh-ins and its days: the rows of those days are replaced (one deleted in
// Garmin Connect goes away)
export const apiBody = (json: unknown) => {
  const file = decode(BodyFile)(json)
  return file === null
    ? null
    : {
        start: file.startDate,
        end: file.endDate,
        rows: Arr.flatMap(file.dateWeightList, (item) => {
          const weight = decode(WeightRecord)(item)
          const row = weight === null ? null : bodyRow(weight)
          return row === null ? [] : [row]
        }),
      }
}

export const exportBody = (json: unknown): Array<BodyRow> => {
  const found: Array<BodyRow> = []
  const visit = (value: unknown): void => {
    if (Arr.isArray(value)) {
      for (const item of value) {
        visit(item)
      }
      return
    }
    if (!Predicate.isObject(value)) {
      return
    }
    const weight = 'weight' in value ? decode(WeightRecord)(value) : null
    const row = weight === null ? null : bodyRow(weight)
    if (row === null) {
      for (const item of Rec.values(value)) {
        visit(item)
      }
    } else {
      found.push(row)
    }
  }
  visit(json)
  return found
}

// --- The calendar's workouts, and their steps in one readable line each

// One item at a time: naps, weigh-ins and activities share the list with other shapes
const Calendar = Schema.Struct({ calendarItems: Schema.Array(Schema.Unknown) })
const CalendarWorkout = Schema.Struct({
  id: Schema.Finite,
  itemType: Schema.Literal('workout'),
  title: Text,
  date: Schema.String,
  workoutId: Numeric,
  sportTypeKey: Text,
})

const Target = Schema.optional(Schema.NullOr(Schema.Struct({ workoutTargetTypeKey: Text })))
export interface Step {
  readonly type?: string | null | undefined
  readonly stepType?: { readonly stepTypeKey?: string | null | undefined } | null | undefined
  readonly endCondition?:
    | { readonly conditionTypeKey?: string | null | undefined }
    | null
    | undefined
  readonly endConditionValue?: number | null | undefined
  readonly targetType?: typeof Target.Type
  readonly targetValueOne?: number | null | undefined
  readonly targetValueTwo?: number | null | undefined
  readonly zoneNumber?: number | null | undefined
  readonly description?: string | null | undefined
  readonly exerciseName?: string | null | undefined
  readonly numberOfIterations?: number | null | undefined
  readonly workoutSteps?: ReadonlyArray<Step> | null | undefined
}
const StepSchema: Schema.Codec<Step> = Schema.Struct({
  type: Text,
  stepType: Schema.optional(Schema.NullOr(Schema.Struct({ stepTypeKey: Text }))),
  endCondition: Schema.optional(Schema.NullOr(Schema.Struct({ conditionTypeKey: Text }))),
  endConditionValue: Numeric,
  targetType: Target,
  targetValueOne: Numeric,
  targetValueTwo: Numeric,
  zoneNumber: Numeric,
  description: Text,
  exerciseName: Text,
  numberOfIterations: Numeric,
  workoutSteps: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.suspend((): Schema.Codec<Step> => StepSchema)))
  ),
})

const Workout = Schema.Struct({
  workoutId: Schema.Union([Schema.Finite, Schema.String]),
  workoutName: Text,
  description: Text,
  sportType: Schema.optional(Schema.NullOr(Schema.Struct({ sportTypeKey: Text }))),
  estimatedDurationInSecs: Numeric,
  estimatedDistanceInMeters: Numeric,
  workoutSegments: Schema.optional(
    Schema.NullOr(Schema.Array(Schema.Struct({ workoutSteps: Schema.Array(StepSchema) })))
  ),
})

// m/s → min/km
const pace = (speed: number) => `${clock(1000 / speed)}/km`

// What ends a step: a time, a distance, a number of repetitions, else the lap button
const endOf = (step: Step) => {
  const value = step.endConditionValue
  if (value === null || value === undefined) {
    return 'lap button'
  }
  const condition = step.endCondition?.conditionTypeKey
  if (condition === 'time') {
    return clock(value)
  }
  if (condition === 'distance') {
    return value >= 1000 ? `${value / 1000} km` : `${value} m`
  }
  return condition === 'reps' ? `${value} reps` : 'lap button'
}

// A speed a pace can be told from
const moving = (speed: number | null | undefined): speed is number =>
  speed !== null && speed !== undefined && speed !== 0 && !Number.isNaN(speed)

// A step's target, a space before it: a heart rate range or zone, a pace range
const targetOf = (step: Step) => {
  const { targetValueOne: one, targetValueTwo: two } = step
  const key = step.targetType?.workoutTargetTypeKey
  if (key === 'heart.rate.zone') {
    return one !== null && one !== undefined && two !== null && two !== undefined
      ? ` HR ${Math.round(one)}-${Math.round(two)}`
      : ` HR zone ${step.zoneNumber ?? '?'}`
  }
  return key === 'pace.zone' && moving(one) && moving(two) ? ` pace ${pace(two)}-${pace(one)}` : ''
}

export const describeStep = (step: Step): string => {
  if (step.type === 'RepeatGroupDTO' || step.stepType?.stepTypeKey === 'repeat') {
    const inner = pipe(
      step.workoutSteps ?? [],
      Arr.map((inner) => describeStep(inner)),
      Arr.join(', ')
    )
    return `${step.numberOfIterations ?? '?'}× [${inner}]`
  }
  const kind = step.stepType?.stepTypeKey ?? 'step'
  const exerciseName = step.exerciseName ?? ''
  const exercise = exerciseName === '' ? '' : ` ${exerciseName}`
  const description = step.description ?? ''
  const note = description === '' ? '' : ` (${description})`
  return `${kind}${exercise} ${endOf(step)}${targetOf(step)}${note}`
}

const workoutSteps = (json: unknown) => {
  const workout = decode(Workout)(json)
  if (workout === null) {
    return null
  }
  const steps = pipe(
    workout.workoutSegments ?? [],
    Arr.flatMap((segment) => Arr.map(segment.workoutSteps, describeStep)),
    Arr.join('\n')
  )
  return {
    description: nullable(workout.description),
    sport: nullable(workout.sportType?.sportTypeKey),
    estimated_duration_s: positive(workout.estimatedDurationInSecs),
    estimated_distance_m: positive(workout.estimatedDistanceInMeters),
    steps: steps === '' ? null : steps,
  }
}

// The month's scheduled workouts, with their steps from the workout files
export const plannedFromCalendar = (
  json: unknown,
  workout: (id: number) => unknown
): Array<PlannedWorkout> => {
  const calendar = decode(Calendar)(json)
  return Arr.flatMap(calendar?.calendarItems ?? [], (raw): Array<PlannedWorkout> => {
    const item = decode(CalendarWorkout)(raw)
    if (item === null) {
      return []
    }
    const workoutId = nullable(item.workoutId)
    const details = workoutId === null ? null : workoutSteps(workout(workoutId))
    return [
      {
        id: item.id,
        day: Str.slice(item.date, 0, 10),
        workout_id: workoutId,
        name: item.title ?? 'Workout',
        sport: details?.sport ?? nullable(item.sportTypeKey),
        description: details?.description ?? null,
        estimated_duration_s: details?.estimated_duration_s ?? null,
        estimated_distance_m: details?.estimated_distance_m ?? null,
        steps: details?.steps ?? null,
      },
    ]
  })
}

// A calendar month's file as the ingest read it: its month (YYYY-MM, from its path) and its JSON
export interface CalendarMonth {
  readonly month: string
  readonly json: unknown
}

// shortcut: a day's own month wins even when a neighbour's file is newer; upgrade if the sync ever
// stops covering every month a tool wrote
const owns = (month: string, day: string, filed: ReadonlySet<string>) =>
  Str.slice(day, 0, 7) === month || !filed.has(Str.slice(day, 0, 7))

// The calendar's scheduled workouts from its month files. Garmin answers a month with its grid, the
// weeks around it too: a day's entries come from its own month's file (what a refresh of that month
// fetched), from a neighbour's only when its month has no file
export const plannedFromMonths = (
  months: ReadonlyArray<CalendarMonth>,
  workout: (id: number) => unknown
): Array<PlannedWorkout> => {
  const filed = new Set(Arr.map(months, (file) => file.month))
  const rows = Arr.flatMap(months, ({ month, json }) =>
    Arr.filter(plannedFromCalendar(json, workout), (row) => owns(month, row.day, filed))
  )
  return [...new Map(Arr.map(rows, (row) => [row.id, row])).values()]
}
