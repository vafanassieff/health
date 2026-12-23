import { Array as Arr, pipe } from 'effect'

import { structureOf } from '../anatomy/catalog.ts'
import type { Catalog } from '../anatomy/catalog.ts'
import { addDays } from '../days.ts'
import { clock } from '../format.ts'
import type { Side } from '../journal/body-terms.ts'
import { bodyHistory } from '../journal/history.ts'
import type { BodyNote } from '../journal/history.ts'
import { round } from '../numbers.ts'
import { dayType, plannedType, stillPlanned } from '../nutrition/day-type.ts'
import type { DoneSession, PlannedSession } from '../nutrition/day-type.ts'
import type { DayType } from '../nutrition/plan.ts'
import type { Plan } from '../sleep-insights.ts'
import type { StrengthMove } from '../strength/lighter.ts'
import { loadsPainfulRegion } from '../strength/pain.ts'
import type { PainfulRegion } from '../strength/pain.ts'
import { DEFAULT_PROGRAM, daysApart } from '../strength/program.ts'
import type { StrengthToday } from '../strength/strength.ts'
import { verdict } from '../today.ts'
import type { Reading, Verdict } from '../today.ts'

import { PAIN_CAP, PAIN_DAYS, decide, painZone } from './decision.ts'
import type { AheadDay, Decision, PainZone, SessionKind } from './decision.ts'
import { activeOn, restingOn } from './status.ts'
import type { StatusPeriod } from './status.ts'

// The morning, without I/O: one answer to "can I train today, and what exactly do I do?", the
// same on the home page's « Ce matin » card and in the MCP's morning_check (Stats.morning reads
// its inputs). It puts together what exists: the night's verdict (today.ts), the sleep plan
// (sleep-insights.ts), the pains of the body map (journal/history.ts), the status periods
// (status.ts), the planned sessions typed as the nutrition plan types a day (day-type.ts) and
// today's strength session (strength.ts), then decides (decision.ts).

// The days read ahead: the week a session can move into, and the day after it
export const AHEAD_DAYS = 8

export interface MorningSession {
  // The Garmin calendar's entry (planned_workouts.id); null for the programme's proposal
  readonly id: number | null
  readonly from: 'calendar' | 'proposal'
  readonly name: string
  readonly sport: string | null
  readonly minutes: number | null
  readonly km: number | null
  readonly steps: string | null
  readonly kind: SessionKind
  // Why that kind, in French
  readonly why: string
  // A session done that day replaced it (the same sport)
  readonly done: boolean
}

interface MorningDay {
  readonly day: string
  // The day's type as the nutrition plan reads it (done and still planned): rest without a session
  readonly kind: DayType
  readonly why: string
  readonly sessions: ReadonlyArray<MorningSession>
}

interface MorningSleep {
  // Last night's (the night ending this morning), null until the watch syncs it
  readonly last_h: number | null
  readonly score: number | null
  // The 7 nights' deficit against the plateau sleep; null while the nights are too few for a plan
  readonly debt_h: number | null
  // Tonight's target, asleep by (Paris)
  readonly tonight: string | null
  // Tonight's advice, or why there is none
  readonly sentence: string
}

interface MorningPain {
  readonly structure: string
  readonly side: Side
  // "tendon rotulien, côté droit"; the id without the anatomy catalog
  readonly label: string
  // The model's region (knee, thigh…); null without the catalog
  readonly region: string | null
  // What a run does to its region; unknown (no catalog) counts as a lower limb
  readonly zone: PainZone
  readonly latest: number
  readonly worst: number
  // Its trend over the days: the latest minus the first
  readonly change: number
  readonly trend: 'worse' | 'steady' | 'better'
  readonly last_day: string
}

export interface Morning {
  readonly day: string
  readonly verdict: Verdict
  readonly sleep: MorningSleep
  // The pains of PAIN_CAP/10 or more over the PAIN_DAYS days, the worst now first
  readonly pains: ReadonlyArray<MorningPain>
  // The status period active that day, the heaviest one (an illness over a trip)
  readonly status: StatusPeriod | null
  readonly today: MorningDay
  readonly tomorrow: MorningDay
  // Today's strength session as the Renfo page has it, for its player
  readonly strength: StrengthToday | null
  readonly decision: Decision
}

// A calendar entry, from day to day + AHEAD_DAYS
export interface PlannedRow extends PlannedSession {
  readonly id: number
  readonly day: string
}

export interface MorningInputs {
  readonly day: string
  // The nights from 28 days before to the day (today.ts)
  readonly readings: ReadonlyArray<Reading>
  // The day's night
  readonly night: { readonly sleep_s: number | null; readonly sleep_score: number | null } | null
  readonly sleepPlan: Plan
  // The pains pinned, in day then time order: those of the PAIN_DAYS days ending the day count
  readonly painNotes: ReadonlyArray<BodyNote>
  readonly catalog: Catalog | null
  readonly statuses: ReadonlyArray<StatusPeriod>
  readonly planned: ReadonlyArray<PlannedRow>
  // The day's activities
  readonly done: ReadonlyArray<DoneSession>
  readonly z4FloorBpm: number | null
  readonly strength: StrengthToday | null
}

const STRENGTH = 'strength_training'

type Sourced = PlannedSession & Pick<MorningSession, 'id' | 'from'>

const sessionOf = (row: Sourced, z4FloorBpm: number | null, done: boolean): MorningSession => {
  const typed = row.sport === STRENGTH ? null : plannedType([row], z4FloorBpm)
  return {
    id: row.id,
    from: row.from,
    name: row.name,
    sport: row.sport,
    minutes: round(row.minutes),
    km: round(row.km, 1),
    steps: row.steps,
    kind: typed?.type ?? 'strength',
    why: typed?.reason ?? 'séance de renfo',
    done,
  }
}

// The programme's proposal as a planned session: on the morning's list, never on the watch
const proposalOf = (proposal: StrengthToday | null): Array<Sourced> =>
  proposal?.from === 'proposal'
    ? [
        {
          id: null,
          from: 'proposal',
          name: proposal.title,
          description: null,
          sport: STRENGTH,
          steps: null,
          minutes: null,
          km: null,
        },
      ]
    : []

// A day's sessions: the calendar's, then the programme's strength proposal (today only, when the
// calendar has no strength session), each marked done when a session done replaced it
const dayOf = (
  day: string,
  rows: ReadonlyArray<PlannedRow>,
  done: ReadonlyArray<DoneSession>,
  proposal: StrengthToday | null,
  z4FloorBpm: number | null
): MorningDay => {
  const planned: Array<Sourced> = [
    ...Arr.map(rows, (row): Sourced => ({ ...row, from: 'calendar' })),
    ...proposalOf(proposal),
  ]
  const pending: ReadonlySet<Sourced> = new Set(stillPlanned(done, planned))
  // The calendar's alone, as nutrition_today types the day: the proposal is not on the watch
  const type = dayType(done, rows, z4FloorBpm)
  return {
    day,
    kind: type.type,
    why: type.reason,
    sessions: Arr.map(planned, (row) => sessionOf(row, z4FloorBpm, !pending.has(row))),
  }
}

const trendOf = (change: number): MorningPain['trend'] => {
  if (change > 0) {
    return 'worse'
  }
  return change < 0 ? 'better' : 'steady'
}

const painsOf = (
  day: string,
  notes: ReadonlyArray<BodyNote>,
  catalog: Catalog | null
): Array<MorningPain> => {
  const from = addDays(day, 1 - PAIN_DAYS)
  const within = Arr.filter(notes, (note) => note.day >= from && note.day <= day)
  return pipe(
    bodyHistory({ from, to: day }, within, catalog).structures,
    Arr.filter((trend) => trend.max_pain >= PAIN_CAP),
    Arr.map((trend): MorningPain => {
      const region = structureOf(catalog, trend.structure)?.region ?? null
      return {
        structure: trend.structure,
        side: trend.side,
        label: trend.names?.label ?? trend.structure,
        region,
        zone: painZone(region),
        latest: trend.latest_pain,
        worst: trend.max_pain,
        change: trend.change,
        trend: trendOf(trend.change),
        last_day: trend.last_day,
      }
    })
  )
}

const sleepOf = (night: MorningInputs['night'], plan: Plan): MorningSleep => {
  const last_h =
    night === null ? null : round(night.sleep_s === null ? null : night.sleep_s / 3600, 1)
  const score = night?.sleep_score ?? null
  if (plan.kind === 'plan') {
    return {
      last_h,
      score,
      debt_h: round(plan.debt.debt_s / 3600, 1),
      tonight: clock(plan.tonight.bed_min),
      sentence: plan.tonight.sentence,
    }
  }
  return { last_h, score, debt_h: null, tonight: null, sentence: plan.reason }
}

// Today's strength moves, those that load a painful region flagged too (the programme's pain rule
// flags the structures in pain only)
const sparedMoves = (
  strength: StrengthToday | null,
  pains: ReadonlyArray<MorningPain>,
  catalog: Catalog | null
): Array<StrengthMove> => {
  const placeOf = (id: string): PainfulRegion | null => {
    const structure = structureOf(catalog, id)
    return structure === undefined ? null : { region: structure.region, side: structure.side }
  }
  const painful = {
    structures: new Set(Arr.map(pains, (pain) => pain.structure)),
    regions: Arr.flatMap(pains, (pain): Array<PainfulRegion> => {
      const place = placeOf(pain.structure)
      if (place === null) {
        return []
      }
      // A midline structure in pain is the region's on both sides, whatever side the note says
      return [place.side === 'midline' ? place : { region: place.region, side: pain.side }]
    }),
  }
  return Arr.map(strength?.moves ?? [], (move): StrengthMove => ({
    id: move.id,
    name: move.name,
    sets: move.sets,
    tempo: move.tempo,
    regression: move.regression,
    flagged: move.flagged || loadsPainfulRegion(move, painful, placeOf),
  }))
}

export const morningOf = (inputs: MorningInputs): Morning => {
  const { day, z4FloorBpm } = inputs
  const tomorrowDay = addDays(day, 1)
  const on = (date: string) => Arr.filter(inputs.planned, (row) => row.day === date)
  const today = dayOf(day, on(day), inputs.done, inputs.strength, z4FloorBpm)
  const tomorrow = dayOf(tomorrowDay, on(tomorrowDay), [], null, z4FloorBpm)
  const judged = verdict(day, inputs.readings)
  const pains = painsOf(day, inputs.painNotes, inputs.catalog)
  const status = activeOn(inputs.statuses, day)
  const ahead = Arr.map(Arr.range(1, AHEAD_DAYS), (offset): AheadDay => {
    const date = addDays(day, offset)
    return {
      day: date,
      kinds: Arr.map(
        on(date),
        (row) => sessionOf({ ...row, from: 'calendar' }, z4FloorBpm, false).kind
      ),
      // An illness or an injury keeps a day from taking a moved session
      blocked: restingOn(inputs.statuses, date) !== null,
    }
  })
  return {
    day,
    verdict: judged,
    sleep: sleepOf(inputs.night, inputs.sleepPlan),
    pains,
    status,
    today,
    tomorrow,
    strength: inputs.strength,
    decision: decide({
      day,
      light: judged.kind === 'judged' ? judged.light : null,
      status,
      pains,
      sessions: Arr.filter(today.sessions, (session) => !session.done),
      done: inputs.done.length,
      moves: sparedMoves(inputs.strength, pains, inputs.catalog),
      ahead,
      // The default programme's while the programme cannot be read
      strengthDaysApart: inputs.strength?.min_days_apart ?? daysApart(DEFAULT_PROGRAM),
    }),
  }
}
