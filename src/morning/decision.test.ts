import { Array as Arr, String as Str } from 'effect'
import { describe, expect, test } from 'vitest'

import { addDays } from '../days.ts'
import type { StrengthMove } from '../strength/lighter.ts'

import { decide, nextFreeDay, painZone } from './decision.ts'
import type { AheadDay, DecisionInput, PainInput, SessionInput, SessionKind } from './decision.ts'

// A Monday; the week after it free unless a case says otherwise
const DAY = '2026-12-07'
const week = (kinds: Partial<Record<number, ReadonlyArray<SessionKind>>> = {}, blocked = 0) =>
  Arr.makeBy(8, (index): AheadDay => ({
    day: addDays(DAY, index + 1),
    kinds: kinds[index + 1] ?? [],
    blocked: index < blocked,
  }))

const easy: SessionInput = { name: 'Footing', sport: 'running', kind: 'easy', minutes: 40 }
const quality: SessionInput = { name: 'Seuil 3×10', sport: 'running', kind: 'quality', minutes: 60 }
const long: SessionInput = { name: 'Sortie longue', sport: 'running', kind: 'long', minutes: 110 }
const strength: SessionInput = {
  name: 'Renfo B',
  sport: 'strength_training',
  kind: 'strength',
  minutes: 45,
}

const SPLIT_SQUAT: StrengthMove = {
  id: 'bulgarian_split_squat',
  name: 'Fente bulgare',
  sets: 3,
  tempo: '3-0-1',
  regression: 'Fente statique',
  flagged: false,
}
// Session B in the build phase (program.ts) and a split squat: Nordic curl and pogo hops are the
// heavy ones
const MOVES: ReadonlyArray<StrengthMove> = [
  {
    id: 'side_plank',
    name: 'Gainage latéral',
    sets: 3,
    tempo: '2-1-2',
    regression: 'Couché',
    flagged: false,
  },
  SPLIT_SQUAT,
  {
    id: 'copenhagen_plank',
    name: 'Copenhagen plank (progression)',
    sets: 3,
    tempo: null,
    regression: 'Ballon',
    flagged: false,
  },
  {
    id: 'nordic_curl',
    name: 'Nordic curl excentrique (progression)',
    sets: 3,
    tempo: '5-0-0',
    regression: 'Pont',
    flagged: false,
  },
  {
    id: 'pogo_hops',
    name: 'Pogo hops (pliométrie, petit volume)',
    sets: 3,
    tempo: null,
    regression: 'Mollets',
    flagged: false,
  },
]

const knee = (worst: number, latest = worst): PainInput => ({
  label: 'tendon rotulien, côté droit',
  zone: 'lower_limb',
  latest,
  worst,
})

const lowBack = (worst: number, latest = worst): PainInput => ({
  label: 'lombaires',
  zone: 'trunk',
  latest,
  worst,
})

const wrist = (worst: number, latest = worst): PainInput => ({
  label: 'scaphoïde, côté gauche',
  zone: 'unloaded',
  latest,
  worst,
})

const input = (overrides: Partial<DecisionInput>): DecisionInput => ({
  day: DAY,
  light: 'green',
  status: null,
  pains: [],
  sessions: [],
  done: 0,
  moves: MOVES,
  ahead: week(),
  strengthDaysApart: 2,
  ...overrides,
})

const LIGHTER =
  'Version allégée : 2 séries, sans Nordic curl excentrique ni Pogo hops (leurs régressions à la place)'
// The knee in pain: the split squat loads it (morning.ts flags it)
const KNEE_MOVES = MOVES.with(1, { ...SPLIT_SQUAT, flagged: true })
const KNEE_LIGHTER =
  'Version allégée : 2 séries, sans Fente bulgare, Nordic curl excentrique ni Pogo hops (leurs régressions à la place)'
const CUE = 'arrête si la douleur dépasse 3/10'

describe('the decision table', () => {
  // light × planned kind × pains × status → action, rule, the line
  const table: ReadonlyArray<readonly [string, Partial<DecisionInput>, string, string, string]> = [
    ['green, easy', { sessions: [easy] }, 'do', 'plan', 'Fais la séance prévue'],
    ['green, quality', { sessions: [quality] }, 'do', 'plan', 'Fais la séance prévue'],
    ['green, long', { sessions: [long] }, 'do', 'plan', 'Fais la séance prévue'],
    ['green, strength', { sessions: [strength] }, 'do', 'plan', 'Fais la séance prévue'],
    ['orange, easy', { light: 'orange', sessions: [easy] }, 'do', 'plan', 'Fais la séance prévue'],
    [
      'orange, quality',
      { light: 'orange', sessions: [quality] },
      'swap_easy',
      'held-hard',
      "Remplace par 30' facile",
    ],
    [
      'orange, long',
      { light: 'orange', sessions: [long] },
      'swap_easy',
      'held-hard',
      "Remplace par 30' facile",
    ],
    [
      'orange, a quality session shorter than the swap',
      { light: 'orange', sessions: [{ ...quality, minutes: 20 }] },
      'swap_easy',
      'held-hard',
      "Remplace par 20' facile",
    ],
    [
      'orange, strength',
      { light: 'orange', sessions: [strength] },
      'lighten',
      'held-strength',
      LIGHTER,
    ],
    [
      'orange, a strength entry that is not the programme’s',
      { light: 'orange', sessions: [strength], moves: [] },
      'lighten',
      'held-strength',
      'Version allégée : moitié des séries, sans excentrique ni sauts',
    ],
    [
      'no verdict (missing night), quality',
      { light: null, sessions: [quality] },
      'swap_easy',
      'held-hard',
      "Remplace par 30' facile",
    ],
    ['no verdict, easy', { light: null, sessions: [easy] }, 'do', 'plan', 'Fais la séance prévue'],
    [
      'red, quality',
      { light: 'red', sessions: [quality] },
      'rest',
      'red',
      'Repos, décale à demain',
    ],
    [
      'red, strength',
      { light: 'red', sessions: [strength] },
      'rest',
      'red',
      'Repos, décale à demain',
    ],
    [
      'red, easy',
      { light: 'red', sessions: [easy] },
      'rest',
      'red',
      'Repos : saute cette séance facile',
    ],
    [
      'red, tomorrow taken: the day after',
      { light: 'red', sessions: [long], ahead: week({ 1: ['easy'] }) },
      'rest',
      'red',
      'Repos, décale à mercredi 9 décembre',
    ],
    [
      'red, no free day in the week',
      {
        light: 'red',
        sessions: [long],
        ahead: week({
          1: ['easy'],
          2: ['easy'],
          3: ['easy'],
          4: ['easy'],
          5: ['easy'],
          6: ['easy'],
          7: ['easy'],
        }),
      },
      'rest',
      'red',
      'Repos : pas de jour libre sûr cette semaine, saute-la',
    ],
    [
      'ill on a green night',
      {
        status: { kind: 'ill', from: DAY, to: addDays(DAY, 2) },
        sessions: [quality],
        ahead: week({}, 2),
      },
      'rest',
      'ill',
      'Repos, décale à jeudi 10 décembre',
    ],
    [
      'ill, the status ending today: the session moves to tomorrow',
      { status: { kind: 'ill', from: addDays(DAY, -2), to: DAY }, sessions: [quality] },
      'rest',
      'ill',
      'Repos, décale à demain',
    ],
    [
      'ill until further notice',
      { status: { kind: 'ill', from: DAY }, sessions: [long], ahead: week({}, 8) },
      'rest',
      'ill',
      'Repos, décale-la une fois guéri',
    ],
    [
      'injured, a run',
      { status: { kind: 'injured', from: DAY }, sessions: [easy] },
      'rest',
      'injured-run',
      "Pas de course aujourd'hui : repos",
    ],
    [
      'injured, strength, no pain noted: ask before loading',
      { status: { kind: 'injured', from: DAY }, sessions: [strength] },
      'lighten',
      'injured-strength',
      `Demande ce qu'il faut éviter avant de charger, puis v${Str.slice(LIGHTER, 1)}`,
    ],
    [
      'injured, strength, the knee in pain: its moves regressed',
      {
        status: { kind: 'injured', from: DAY },
        pains: [knee(6)],
        sessions: [strength],
        moves: KNEE_MOVES,
      },
      'lighten',
      'injured-strength',
      KNEE_LIGHTER,
    ],
    [
      'travel changes nothing',
      { status: { kind: 'travel', from: DAY }, sessions: [quality] },
      'do',
      'plan',
      'Fais la séance prévue',
    ],
    [
      'green, quality, knee 4/10 this week',
      { pains: [knee(4, 2)], sessions: [quality] },
      'swap_easy',
      'pain-cap',
      `Remplace par 30' facile, ${CUE}`,
    ],
    [
      'green, long, knee 3/10',
      { pains: [knee(3)], sessions: [long] },
      'swap_easy',
      'pain-cap',
      `Remplace par 30' facile, ${CUE}`,
    ],
    [
      'orange, quality, knee 4/10: held back, the stop cue kept',
      { light: 'orange', pains: [knee(4)], sessions: [quality] },
      'swap_easy',
      'held-hard',
      `Remplace par 30' facile, ${CUE}`,
    ],
    [
      'no verdict, long, knee 3/10: held back, the stop cue kept',
      { light: null, pains: [knee(3)], sessions: [long] },
      'swap_easy',
      'held-hard',
      `Remplace par 30' facile, ${CUE}`,
    ],
    [
      'green, easy, knee 3/10',
      { pains: [knee(3)], sessions: [easy] },
      'do',
      'pain-easy',
      'Fais la séance prévue en facile, arrête si la douleur dépasse 3/10',
    ],
    [
      'green, easy, knee 6/10 on its latest report',
      { pains: [knee(6)], sessions: [easy] },
      'rest',
      'pain-stop',
      "Pas de course aujourd'hui : repos",
    ],
    [
      'green, quality, knee down to 2/10 from 6',
      { pains: [knee(6, 2)], sessions: [quality] },
      'swap_easy',
      'pain-cap',
      `Remplace par 30' facile, ${CUE}`,
    ],
    [
      'green, quality, a low-back pain at 6/10 caps running',
      { pains: [lowBack(6)], sessions: [quality] },
      'swap_easy',
      'pain-cap',
      `Remplace par 30' facile, ${CUE}`,
    ],
    [
      'green, easy, a low-back pain at 5/10',
      { pains: [lowBack(5, 3)], sessions: [easy] },
      'do',
      'pain-easy',
      `Fais la séance prévue en facile, ${CUE}`,
    ],
    [
      'green, quality, a low-back pain at 4/10: done, with the stop cue',
      { pains: [lowBack(4)], sessions: [quality] },
      'do',
      'pain-watch',
      `Fais la séance prévue, ${CUE}`,
    ],
    [
      'green, quality, a wrist pain at 6/10: a run does not load it',
      { pains: [wrist(6)], sessions: [quality] },
      'do',
      'plan',
      'Fais la séance prévue',
    ],
    [
      'green, strength, a wrist pain at 6/10',
      { pains: [wrist(6)], sessions: [strength] },
      'lighten',
      'pain-strength',
      LIGHTER,
    ],
    [
      'green, strength, knee 6/10: lightened, the moves that load the knee regressed',
      { pains: [knee(6)], sessions: [strength], moves: KNEE_MOVES },
      'lighten',
      'pain-strength',
      KNEE_LIGHTER,
    ],
    [
      'green, strength, knee 3/10',
      { pains: [knee(3)], sessions: [strength], moves: KNEE_MOVES },
      'lighten',
      'pain-strength',
      KNEE_LIGHTER,
    ],
    [
      'green, strength, a low-back pain at 5/10',
      { pains: [lowBack(5)], sessions: [strength] },
      'lighten',
      'pain-strength',
      LIGHTER,
    ],
    [
      'orange, strength, knee 4/10: held back, the knee’s moves regressed too',
      { light: 'orange', pains: [knee(4)], sessions: [strength], moves: KNEE_MOVES },
      'lighten',
      'held-strength',
      KNEE_LIGHTER,
    ],
    [
      'green, a bike session with a knee pain',
      { pains: [knee(4)], sessions: [{ ...quality, sport: 'cycling' }] },
      'do',
      'plan',
      'Fais la séance prévue',
    ],
  ]

  test.for(table)('%s', ([, overrides, action, rule, text]) => {
    const decision = decide(input(overrides))
    expect(Arr.map(decision.sessions, (session) => [session.action, session.rule])).toStrictEqual([
      [action, rule],
    ])
    expect(decision).toMatchObject({ action, text })
  })

  test('says why: the status, the light, the pain', () => {
    expect(
      decide(
        input({ status: { kind: 'ill', from: DAY, to: addDays(DAY, 1) }, sessions: [quality] })
      ).why
    ).toStrictEqual([
      "malade depuis le lundi 7 décembre jusqu'au mardi 8 décembre : pas d'entraînement",
    ])
    expect(
      decide(input({ status: { kind: 'injured', from: DAY, to: DAY }, sessions: [quality] })).why
    ).toStrictEqual(['blessure déclarée le lundi 7 décembre : pas de course'])
    expect(decide(input({ light: 'orange', sessions: [quality] })).why).toStrictEqual([
      "jour orange : pas d'intensité (« Seuil 3×10 », séance de qualité)",
    ])
    expect(decide(input({ light: null, sessions: [strength] })).why).toStrictEqual([
      'pas de verdict ce matin, prudence : renfo allégé, sans excentrique ni pliométrie',
    ])
    expect(decide(input({ pains: [knee(4, 2)], sessions: [quality] })).why).toStrictEqual([
      'tendon rotulien, côté droit à 4/10 sur 7 jours : course plafonnée en facile',
    ])
    expect(decide(input({ sessions: [quality] })).why).toStrictEqual([])
  })

  test('shows every pain of 3/10 or more, whatever rule wins', () => {
    const KNEE = 'tendon rotulien, côté droit à 4/10 sur 7 jours : course plafonnée en facile'
    const BACK = 'lombaires à 3/10 sur 7 jours : arrête si elle dépasse 3/10'
    const pains = [knee(4), lowBack(3)]
    // Held back on an orange morning or before the sync: the light's line, then each pain
    expect(decide(input({ light: 'orange', pains, sessions: [quality] })).why).toStrictEqual([
      "jour orange : pas d'intensité (« Seuil 3×10 », séance de qualité)",
      KNEE,
      BACK,
    ])
    expect(decide(input({ light: null, pains, sessions: [long] })).why).toStrictEqual([
      "pas de verdict ce matin, prudence : pas d'intensité (« Sortie longue », sortie longue)",
      KNEE,
      BACK,
    ])
    expect(
      decide(input({ light: 'red', pains: [knee(6)], sessions: [quality] })).why
    ).toStrictEqual([
      'jour rouge (HRV et FC au repos hors de leur normale) : repos',
      'tendon rotulien, côté droit à 6/10 : pas de course au-delà de 5/10',
    ])
    expect(
      decide(input({ status: { kind: 'ill', from: DAY }, pains, sessions: [quality] })).why
    ).toStrictEqual(["malade depuis le lundi 7 décembre : pas d'entraînement", KNEE, BACK])
    // Nothing planned, a bike session: the pains still said
    expect(decide(input({ pains })).why).toStrictEqual([KNEE, BACK])
    expect(
      decide(input({ pains: [lowBack(6)], sessions: [{ ...quality, sport: 'cycling' }] })).why
    ).toStrictEqual(['lombaires à 6/10 sur 7 jours : course plafonnée en facile'])
    // A pain a run does not load is said too, and adds no stop cue to the knee's
    expect(decide(input({ pains: [wrist(6)], sessions: [quality] })).why).toStrictEqual([
      'scaphoïde, côté gauche à 6/10 sur 7 jours : sans effet sur la course',
    ])
  })

  test('places a pain by its region: what a run does to it', () => {
    expect(Arr.map(['knee', 'pelvis', 'foot'], (region) => painZone(region))).toStrictEqual([
      'lower_limb',
      'lower_limb',
      'lower_limb',
    ])
    expect(
      Arr.map(['lumbar', 'core', 'upper_back', 'neck', 'chest'], (region) => painZone(region))
    ).toStrictEqual(['trunk', 'trunk', 'trunk', 'trunk', 'trunk'])
    expect(
      Arr.map(['head', 'shoulder', 'elbow', 'wrist', 'hand'], (region) => painZone(region))
    ).toStrictEqual(['unloaded', 'unloaded', 'unloaded', 'unloaded', 'unloaded'])
    // Without the catalog a pain counts as a lower limb's, the strictest
    expect(painZone(null)).toBe('lower_limb')
  })

  test('names what strength avoids, or asks before loading an injury it cannot place', () => {
    const injured = { kind: 'injured', from: DAY, to: DAY } as const
    expect(
      decide(input({ pains: [knee(6)], sessions: [strength], moves: KNEE_MOVES })).why
    ).toStrictEqual([
      'tendon rotulien, côté droit : Fente bulgare en régression',
      'tendon rotulien, côté droit à 6/10 : pas de course au-delà de 5/10',
    ])
    expect(
      decide(input({ status: injured, pains: [knee(6)], sessions: [strength], moves: KNEE_MOVES }))
        .why
    ).toStrictEqual([
      'blessure déclarée le lundi 7 décembre : pas de course',
      'tendon rotulien, côté droit : Fente bulgare en régression',
      'tendon rotulien, côté droit à 6/10 : pas de course au-delà de 5/10',
    ])
    expect(decide(input({ status: injured, sessions: [strength] })).why).toStrictEqual([
      'blessure déclarée le lundi 7 décembre : pas de course',
      "blessure sans zone notée sur la carte du corps : demande ce qu'il faut éviter avant de charger",
    ])
    // A pain no exercise of the session loads; a calendar entry that is not the programme's
    expect(decide(input({ pains: [lowBack(5)], sessions: [strength] })).why).toStrictEqual([
      'lombaires : aucun exercice de la séance ne charge la zone',
      'lombaires à 5/10 sur 7 jours : course plafonnée en facile',
    ])
    expect(
      decide(input({ pains: [lowBack(5)], sessions: [strength], moves: [] })).why
    ).toStrictEqual([
      'lombaires : évite ce qui charge la zone',
      'lombaires à 5/10 sur 7 jours : course plafonnée en facile',
    ])
  })

  test('gives the lightened session, exercise by exercise, for the player', () => {
    const [session] = decide(
      input({ pains: [knee(4)], sessions: [strength], moves: KNEE_MOVES })
    ).sessions
    expect(session?.lighter).toStrictEqual({
      sets: [
        { id: 'side_plank', name: 'Gainage latéral', sets: 2 },
        { id: 'copenhagen_plank', name: 'Copenhagen plank (progression)', sets: 2 },
      ],
      swapped: [
        {
          id: 'bulgarian_split_squat',
          name: 'Fente bulgare',
          regression: 'Fente statique',
          why: 'pain',
        },
        {
          id: 'nordic_curl',
          name: 'Nordic curl excentrique (progression)',
          regression: 'Pont',
          why: 'eccentric',
        },
        {
          id: 'pogo_hops',
          name: 'Pogo hops (pliométrie, petit volume)',
          regression: 'Mollets',
          why: 'plyometric',
        },
      ],
    })
    expect(decide(input({ sessions: [strength] })).sessions[0]?.lighter).toBeNull()
  })

  test('names the day a moved session goes to', () => {
    expect(decide(input({ light: 'red', sessions: [quality] })).sessions[0]?.move_to).toBe(
      addDays(DAY, 1)
    )
    expect(decide(input({ light: 'orange', sessions: [quality] })).sessions[0]?.move_to).toBeNull()
  })
})

describe('a day without a session to decide', () => {
  test.for([
    ['green', {}, 'rest', 'Rien de prévu : repos, ou une sortie libre facile'],
    ['orange', { light: 'orange' }, 'rest', "Rien de prévu : repos, ou 30' facile au plus"],
    ['no verdict', { light: null }, 'rest', "Rien de prévu : repos, ou 30' facile au plus"],
    [
      'a knee at 3/10',
      { pains: [knee(3)] },
      'rest',
      "Rien de prévu : repos, ou 30' facile au plus",
    ],
    ['a knee at 6/10', { pains: [knee(6)] }, 'rest', 'Rien de prévu : repos, pas de course'],
    ['red', { light: 'red' }, 'rest', "Repos complet aujourd'hui"],
    ['ill', { status: { kind: 'ill', from: DAY } }, 'rest', "Repos complet aujourd'hui"],
    [
      'the session done already',
      { done: 1 },
      'do',
      'Séance du jour faite : place à la récupération',
    ],
  ] as const)('%s', ([, overrides, action, text]) => {
    expect(decide(input(overrides as Partial<DecisionInput>))).toMatchObject({
      action,
      text,
      sessions: [],
    })
  })
})

describe('two sessions in a day', () => {
  test('takes the heavier action, and says each when they differ', () => {
    const decision = decide(input({ light: 'orange', sessions: [easy, strength] }))
    expect(decision.action).toBe('lighten')
    expect(decision.text).toBe(
      `Footing : fais la séance prévue · Renfo B : ${Str.toLowerCase(Str.slice(LIGHTER, 0, 1))}${Str.slice(LIGHTER, 1)}`
    )
  })

  test('says it once when they agree', () => {
    expect(decide(input({ sessions: [easy, strength] })).text).toBe('Fais les séances prévues')
    expect(
      decide(input({ light: 'red', sessions: [easy, { ...easy, name: 'Footing 2' }] })).text
    ).toBe('Repos : saute cette séance facile')
  })

  test('moves two sessions to two days: one workout a day', () => {
    const decision = decide(input({ light: 'red', sessions: [quality, strength] }))
    expect(Arr.map(decision.sessions, (session) => session.move_to)).toStrictEqual([
      addDays(DAY, 1),
      addDays(DAY, 2),
    ])
    expect(decision.text).toBe(
      'Seuil 3×10 : repos, décale à demain · Renfo B : repos, décale à mercredi 9 décembre'
    )
  })
})

describe('nextFreeDay', () => {
  test('skips a day with a session, a day an illness covers, and the eve of a hard day', () => {
    expect(nextFreeDay(week(), 'quality', 2)).toBe(addDays(DAY, 1))
    expect(nextFreeDay(week({ 1: ['easy'] }), 'quality', 2)).toBe(addDays(DAY, 2))
    expect(nextFreeDay(week({}, 3), 'quality', 2)).toBe(addDays(DAY, 4))
    // Wednesday free, but Thursday's long run: Friday after it
    expect(nextFreeDay(week({ 1: ['easy'], 3: ['long'], 4: ['easy'] }), 'strength', 2)).toBe(
      addDays(DAY, 5)
    )
    // Only within the week: the 8th day says what follows the 7th
    expect(
      nextFreeDay(
        week({
          1: ['easy'],
          2: ['easy'],
          3: ['easy'],
          4: ['easy'],
          5: ['easy'],
          6: ['easy'],
          7: ['easy'],
        }),
        'quality',
        2
      )
    ).toBeNull()
  })

  test('never puts a hard session the day after a hard day', () => {
    // Tuesday's long run: Wednesday is its day after, Thursday takes the quality session
    expect(nextFreeDay(week({ 1: ['long'] }), 'quality', 2)).toBe(addDays(DAY, 3))
    expect(nextFreeDay(week({ 1: ['quality'] }), 'long', 2)).toBe(addDays(DAY, 3))
    // Strength the day after a hard day is the programme's own choice (hard days hard)
    expect(nextFreeDay(week({ 1: ['long'] }), 'strength', 2)).toBe(addDays(DAY, 2))
  })

  test('keeps strength 48 h from strength, the programme’s spacing', () => {
    // Wednesday's strength: neither Tuesday nor Thursday, Friday
    expect(nextFreeDay(week({ 2: ['strength'] }), 'strength', 2)).toBe(addDays(DAY, 4))
    // 72 h apart: Saturday
    expect(nextFreeDay(week({ 2: ['strength'] }), 'strength', 3)).toBe(addDays(DAY, 5))
    // A run is not held to it
    expect(nextFreeDay(week({ 2: ['strength'] }), 'quality', 2)).toBe(addDays(DAY, 1))
  })
})
