import { Array as Arr } from 'effect'
import { describe, expect, test } from 'vitest'

import { anatomyCatalog } from '../../test/fixtures.ts'
import { addDays } from '../days.ts'
import type { NoteBody } from '../journal/note.ts'
import type { StrengthToday } from '../strength/strength.ts'
import type { Reading } from '../today.ts'

import { morningOf } from './morning.ts'
import type { Morning, MorningInputs, PlannedRow } from './morning.ts'

const DAY = '2026-12-07'

// 28 nights on their normal (HRV 40, resting HR 54), then today's
const readings = (today: Partial<Reading> = {}): Array<Reading> => [
  ...Arr.makeBy(28, (index) => ({
    day: addDays(DAY, -1 - index),
    hrv: 40,
    resting_hr: 54,
    recovery_time_h: 0,
  })),
  { day: DAY, hrv: 40, resting_hr: 54, recovery_time_h: 0, ...today },
]

const row = (day: string, id: number, name: string, extra: Partial<PlannedRow> = {}) => ({
  id,
  day,
  name,
  description: null,
  sport: 'running',
  steps: null,
  minutes: 40,
  km: null,
  ...extra,
})

const proposal: StrengthToday = {
  from: 'proposal',
  title: 'Renfo B - Hanches et chaîne postérieure',
  exercises: ['Nordic curl excentrique (progression)'],
  flags: 0,
  moves: [
    {
      id: 'nordic_curl',
      name: 'Nordic curl excentrique (progression)',
      sets: 3,
      tempo: '5-0-0',
      regression: 'Pont ischios',
      flagged: false,
      primary: ['biceps_femoris_long_head_r'],
      secondary: [],
    },
    {
      id: 'pallof_press',
      name: 'Pallof press',
      sets: 3,
      tempo: '1-2-1',
      regression: 'Dead bug',
      flagged: false,
      primary: ['linea_alba'],
      secondary: [],
    },
    {
      id: 'bulgarian_split_squat',
      name: 'Fente bulgare',
      sets: 3,
      tempo: '3-0-1',
      regression: 'Fente statique',
      flagged: false,
      primary: ['vastus_lateralis_r'],
      secondary: ['quadriceps_tendon_r'],
    },
  ],
  session: 'B',
  place: null,
  min_days_apart: 2,
}

const pain = (
  day: string,
  structure: string,
  value: number,
  side: NoteBody['side'] = 'right'
): {
  time: string
  day: string
  text: string
  body: NoteBody
} => ({
  time: `${day}T08:00:00.000Z`,
  day,
  text: `${value}/10`,
  body: { structure, side, pain: value, kind: 'vive', when: ['effort'] },
})

const inputs = (overrides: Partial<MorningInputs> = {}): MorningInputs => ({
  day: DAY,
  readings: readings(),
  night: { sleep_s: 26_400, sleep_score: 80 },
  sleepPlan: { kind: 'too-few', missing: ['plateau'], mornings: 3, reason: 'Pas assez de nuits.' },
  painNotes: [],
  catalog: null,
  statuses: [],
  planned: [],
  done: [],
  z4FloorBpm: 160,
  strength: null,
  ...overrides,
})

// The exercises the morning's lighter version regresses, by id
const swappedOf = (morning: Morning) =>
  Arr.map(morning.decision.sessions[0]?.lighter?.swapped ?? [], (swap) => swap.id)

describe('the morning', () => {
  test('types the sessions as the nutrition plan types a day, and decides on them', () => {
    const morning = morningOf(
      inputs({
        planned: [
          row(DAY, 1, 'Seuil 3×10', { steps: 'warmup 15:00\n3× [interval 10:00 HR zone 4]' }),
          row(addDays(DAY, 1), 2, 'Sortie longue', { minutes: 100 }),
          row(addDays(DAY, 1), 3, 'Renfo A', { sport: 'strength_training' }),
        ],
        readings: readings({ hrv: 33 }),
      })
    )
    expect(morning.verdict).toMatchObject({ kind: 'judged', light: 'orange' })
    expect(morning.today).toMatchObject({
      day: DAY,
      kind: 'quality',
      sessions: [{ id: 1, kind: 'quality', why: '« Seuil » dans la séance', done: false }],
    })
    expect(morning.tomorrow).toMatchObject({
      kind: 'long',
      sessions: [
        { id: 2, kind: 'long' },
        { id: 3, kind: 'strength' },
      ],
    })
    expect(morning.decision).toMatchObject({ action: 'swap_easy', text: "Remplace par 30' facile" })
    expect(morning.sleep).toStrictEqual({
      last_h: 7.3,
      score: 80,
      debt_h: null,
      tonight: null,
      sentence: 'Pas assez de nuits.',
    })
  })

  test('holds back on a missing HRV, and before the night is synced', () => {
    const planned = [row(DAY, 1, 'Seuil 3×10')]
    const missing = morningOf(inputs({ planned, readings: readings({ hrv: null }) }))
    expect(missing.verdict).toMatchObject({ kind: 'judged', light: 'orange', hrv: null })
    expect(missing.decision.action).toBe('swap_easy')
    const unsynced = morningOf(inputs({ planned, readings: Arr.dropRight(readings(), 1) }))
    expect(unsynced.verdict).toStrictEqual({ kind: 'no-night' })
    expect(unsynced.decision).toMatchObject({
      action: 'swap_easy',
      why: [
        "pas de verdict ce matin, prudence : pas d'intensité (« Seuil 3×10 », séance de qualité)",
      ],
    })
  })

  test('adds the programme’s strength proposal to today, and lightens it on an orange morning', () => {
    const morning = morningOf(
      inputs({
        planned: [row(DAY, 1, 'Footing')],
        strength: proposal,
        readings: readings({ resting_hr: 60 }),
      })
    )
    expect(
      Arr.map(morning.today.sessions, (session) => [session.from, session.kind])
    ).toStrictEqual([
      ['calendar', 'easy'],
      ['proposal', 'strength'],
    ])
    // The proposal is not on the watch: the day's type is the calendar's, as nutrition_today's
    expect(morning.today.kind).toBe('easy')
    expect(morning.decision).toMatchObject({
      action: 'lighten',
      text: 'Footing : fais la séance prévue · Renfo B - Hanches et chaîne postérieure : version allégée : 2 séries, sans Nordic curl excentrique (sa régression à la place)',
    })
  })

  test('regresses the strength moves that load a painful region, its side or the midline', () => {
    // The quadriceps tendon is the knee's too: the patellar tendon's pain spares it
    const catalog = {
      ...anatomyCatalog,
      quadriceps_tendon_r: {
        ...anatomyCatalog.patellar_ligament_r,
        french: 'tendon quadricipital',
      },
    }
    const knee = morningOf(
      inputs({
        catalog,
        painNotes: [pain(addDays(DAY, -1), 'patellar_ligament_r', 4)],
        strength: proposal,
      })
    )
    expect(knee.decision.sessions).toMatchObject([
      {
        action: 'lighten',
        rule: 'pain-strength',
        text: 'Version allégée : 2 séries, sans Nordic curl excentrique ni Fente bulgare (leurs régressions à la place)',
      },
    ])
    expect(knee.decision.why).toStrictEqual([
      'tendon rotulien, côté droit : Fente bulgare en régression',
      'tendon rotulien, côté droit à 4/10 sur 7 jours : course plafonnée en facile',
    ])
    // The other knee: its own region, not this one
    const left = morningOf(
      inputs({
        catalog: {
          ...catalog,
          patellar_ligament_l: { ...catalog.patellar_ligament_r, side: 'left' },
        },
        painNotes: [pain(addDays(DAY, -1), 'patellar_ligament_l', 4, 'left')],
        strength: proposal,
      })
    )
    expect(swappedOf(left)).toStrictEqual(['nordic_curl'])
    // A midline pain (the linea alba, the core) spares what loads the core
    const core = morningOf(
      inputs({
        catalog,
        painNotes: [pain(addDays(DAY, -1), 'linea_alba', 5)],
        strength: proposal,
      })
    )
    expect(core.pains[0]).toMatchObject({ region: 'core', zone: 'trunk' })
    expect(swappedOf(core)).toStrictEqual(['nordic_curl', 'pallof_press'])
  })

  test('moves a rested strength session clear of the next one, as the programme spaces them', () => {
    // A red morning; Wednesday's strength in the calendar: neither Tuesday nor Thursday
    const planned = [row(addDays(DAY, 2), 5, 'Renfo A', { sport: 'strength_training' })]
    const red = readings({ hrv: 30, resting_hr: 62 })
    const spaced = morningOf(inputs({ planned, strength: proposal, readings: red }))
    expect(spaced.decision.sessions).toMatchObject([
      { rule: 'red', move_to: addDays(DAY, 4), text: 'Repos, décale à vendredi 11 décembre' },
    ])
    const wider = morningOf(
      inputs({ planned, strength: { ...proposal, min_days_apart: 3 }, readings: red })
    )
    expect(wider.decision.sessions[0]?.move_to).toBe(addDays(DAY, 5))
  })

  test('leaves a session done out of the decision', () => {
    const morning = morningOf(
      inputs({
        planned: [row(DAY, 1, 'Seuil 3×10')],
        done: [{ sport: 'running', minutes: 50, km: 10, z45_minutes: 22 }],
        readings: readings({ hrv: 33 }),
      })
    )
    expect(morning.today.sessions[0]?.done).toBe(true)
    expect(morning.decision).toMatchObject({
      action: 'do',
      text: 'Séance du jour faite : place à la récupération',
    })
  })

  test('rests on a day without a plan, and reads tomorrow as rest too', () => {
    const morning = morningOf(inputs())
    expect(morning.today).toStrictEqual({
      day: DAY,
      kind: 'rest',
      why: 'rien de prévu ni de fait',
      sessions: [],
    })
    expect(morning.tomorrow.kind).toBe('rest')
    expect(morning.decision).toMatchObject({
      action: 'rest',
      text: 'Rien de prévu : repos, ou une sortie libre facile',
    })
  })

  test('keeps the pains of 3/10 or more over 7 days, the knee a lower limb, with their trend', () => {
    const morning = morningOf(
      inputs({
        catalog: anatomyCatalog,
        painNotes: [
          // 8 days ago: out of the window
          pain(addDays(DAY, -7), 'linea_alba', 8),
          pain(addDays(DAY, -3), 'patellar_ligament_r', 5),
          pain(addDays(DAY, -1), 'patellar_ligament_r', 3),
          pain(DAY, 'vastus_lateralis_r', 2),
        ],
        planned: [row(DAY, 1, 'Seuil 3×10')],
      })
    )
    expect(morning.pains).toStrictEqual([
      {
        structure: 'patellar_ligament_r',
        side: 'right',
        label: 'tendon rotulien, côté droit',
        region: 'knee',
        zone: 'lower_limb',
        latest: 3,
        worst: 5,
        change: -2,
        trend: 'better',
        last_day: addDays(DAY, -1),
      },
    ])
    expect(morning.decision).toMatchObject({
      action: 'swap_easy',
      why: ['tendon rotulien, côté droit à 5/10 sur 7 jours : course plafonnée en facile'],
    })
  })

  test('reads the status period active that day, ending today included, and moves past it', () => {
    const ill = { from: addDays(DAY, -2), to: DAY, kind: 'ill' as const, note: 'Rhume' }
    const travel = { from: addDays(DAY, -1), kind: 'travel' as const, note: 'Lyon' }
    const morning = morningOf(
      inputs({ statuses: [travel, ill], planned: [row(DAY, 1, 'Seuil 3×10')] })
    )
    // The illness weighs more than the trip
    expect(morning.status).toStrictEqual(ill)
    expect(morning.decision).toMatchObject({ action: 'rest', text: 'Repos, décale à demain' })
    const next = morningOf(inputs({ day: addDays(DAY, 1), statuses: [travel, ill] }))
    expect(next.status).toStrictEqual(travel)
  })
})
