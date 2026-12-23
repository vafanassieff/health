import { Array as Arr, Option, Order, Schema, pipe } from 'effect'

import { isDay } from '../days.ts'

// The athlete's status periods, without I/O: ill, injured, travelling or on holiday from one day
// to another (or until further notice). One file each in data/status/ (the source of truth, as
// every file of data/), named by its first day and its kind, its key: the same period set twice
// is one file, rewritten. A kind has one period at a time (see overlapping).

// A real day (not 2026-02-30)
export const StatusDay = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u),
  Schema.makeFilter((day) => isDay(day) || 'a real day, YYYY-MM-DD')
)

// The order of precedence: an illness outweighs an injury, which outweighs a trip
const STATUS_KINDS = ['ill', 'injured', 'travel', 'holiday'] as const
export type StatusKind = (typeof STATUS_KINDS)[number]
export const StatusKindSchema = Schema.Literals(STATUS_KINDS)

export const StatusJson = Schema.Struct({
  // Its first day
  from: StatusDay,
  // Its last day, included; none while it lasts
  to: Schema.optionalKey(StatusDay),
  kind: StatusKindSchema,
  note: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(500)),
}).check(
  Schema.makeFilter(
    (status) => status.to === undefined || status.from <= status.to || 'to: on or after from'
  )
)
export type StatusPeriod = typeof StatusJson.Type

// A period's key: its first day and its kind
export type StatusKey = Pick<StatusPeriod, 'from' | 'kind'>

// Its file, relative to data/
export const statusPath = ({ from, kind }: StatusKey) => `status/${from}.${kind}.json`

export const isActiveOn = (status: StatusPeriod, day: string) =>
  status.from <= day && (status.to === undefined || day <= status.to)

const KIND_RANK: Record<StatusKind, number> = { ill: 0, injured: 1, travel: 2, holiday: 3 }
const heaviestFirst = Order.mapInput(Order.Number, (status: StatusPeriod) => KIND_RANK[status.kind])

const heaviest = <S extends StatusPeriod>(statuses: ReadonlyArray<S>): S | null =>
  pipe(Arr.sort(statuses, heaviestFirst), Arr.head, Option.getOrNull)

// The period that weighs most on `day` (STATUS_KINDS' order), null on a day none covers
export const activeOn = (statuses: ReadonlyArray<StatusPeriod>, day: string): StatusPeriod | null =>
  heaviest(Arr.filter(statuses, (status) => isActiveOn(status, day)))

// The periods of its kind it overlaps, itself (its key) aside. Two of a kind never overlap: the
// store refuses the second rather than closing the first, since a period sets rest days and only
// the athlete knows where the first one ended
export const overlapping = (
  statuses: ReadonlyArray<StatusPeriod>,
  status: StatusPeriod
): Array<StatusPeriod> =>
  Arr.filter(
    statuses,
    (other) =>
      other.kind === status.kind &&
      other.from !== status.from &&
      (other.to === undefined || status.from <= other.to) &&
      (status.to === undefined || other.from <= status.to)
  )

// The kinds that keep sessions off a day
export type RestingKind = 'ill' | 'injured'
type Resting = StatusPeriod & { readonly kind: RestingKind }

const isResting = (status: StatusPeriod): status is Resting =>
  status.kind === 'ill' || status.kind === 'injured'

// The illness or the injury that covers a day (no session goes there), the heaviest
export const restingOn = (statuses: ReadonlyArray<StatusPeriod>, day: string): Resting | null =>
  heaviest(
    Arr.filter(
      statuses,
      (status): status is Resting => isResting(status) && isActiveOn(status, day)
    )
  )
