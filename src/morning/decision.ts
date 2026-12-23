import { Array as Arr, Option, String as Str, pipe } from 'effect'

import { addDays } from '../days.ts'
import { longDay } from '../format.ts'
import { lighterSession } from '../strength/lighter.ts'
import type { LighterSession, StrengthMove } from '../strength/lighter.ts'
import type { Light } from '../today.ts'

import type { StatusKind, StatusPeriod } from './status.ts'

// The morning's decision, without I/O: the night's light, today's plan, the pains and the status
// period → what to do today, in French, and why. The home page's « Ce matin » card and the MCP's
// morning_check say it alike (morning.ts). Conservative by design: when in doubt, hold back.

// What a planned session is (the nutrition plan's day types, strength apart)
const SESSION_KINDS = ['easy', 'quality', 'long', 'strength'] as const
export type SessionKind = (typeof SESSION_KINDS)[number]

// From the plan as is to no session at all: the day's action is its sessions' heaviest
const ACTIONS = ['do', 'lighten', 'swap_easy', 'rest'] as const
type Action = (typeof ACTIONS)[number]
const ACTION_RANK: Record<Action, number> = { do: 0, lighten: 1, swap_easy: 2, rest: 3 }

export interface SessionInput {
  readonly name: string
  readonly sport: string | null
  readonly kind: SessionKind
  readonly minutes: number | null
}

// What a run does to where a pain is: a lower limb carries every stride, the trunk (the back, the
// neck, the chest, the abdomen) is jarred by each, the head and the arms carry none
export type PainZone = 'lower_limb' | 'trunk' | 'unloaded'

export interface PainInput {
  // "tendon rotulien, côté droit", the id without the anatomy catalog
  readonly label: string
  readonly zone: PainZone
  // The latest pain logged, and the worst, over the last PAIN_DAYS days (0-10)
  readonly latest: number
  readonly worst: number
}

export interface AheadDay {
  readonly day: string
  readonly kinds: ReadonlyArray<SessionKind>
  // An illness or an injury covers it: no session moves there
  readonly blocked: boolean
}

export interface DecisionInput {
  readonly day: string
  // Null without a verdict: no night synced yet, or too few nights for a normal
  readonly light: Light | null
  readonly status: Pick<StatusPeriod, 'kind' | 'from' | 'to'> | null
  // The pains of PAIN_CAP/10 or more over the last PAIN_DAYS days
  readonly pains: ReadonlyArray<PainInput>
  // Today's sessions still to do (a session done replaces the planned one of its sport)
  readonly sessions: ReadonlyArray<SessionInput>
  // Today's sessions already done
  readonly done: number
  // Today's strength session as the programme prescribes it (empty: none, or not the programme's)
  readonly moves: ReadonlyArray<StrengthMove>
  // The AHEAD_DAYS days after today, in order (the 8th only says what follows the 7th)
  readonly ahead: ReadonlyArray<AheadDay>
  // The days at least between two strength sessions (the programme's min_hours_apart, rounded up)
  readonly strengthDaysApart: number
}

// The thresholds, each with its source
// A pain this high or more, the worst of the last PAIN_DAYS, lightens strength (its exercises that
// load the painful region done as their regression), caps running at easy on a lower limb, and asks
// any run to stop past it: the strength programme's pain rule (program.ts, stricter than the
// pain-monitoring model's 5/10, Silbernagel et al. 2007, Am J Sports Med 35(6):897-906)
export const PAIN_CAP = 3
// A lower-limb pain this high on its latest report stops running: the pain-monitoring model's
// ceiling (Silbernagel et al. 2007): above 5/10, the load is too much for the tissue. A back or
// trunk pain this high, the worst of the days, caps running at easy: running jars the spine at
// each stride, but the legs still carry it
export const PAIN_STOP = 5
// Over these days, ending today: a pain's worst and latest
export const PAIN_DAYS = 7
// The easy run that replaces a quality or long one: a convention (the shortest run that keeps the
// aerobic routine), not a measured threshold; never longer than the session it replaces
export const EASY_SWAP_MIN = 30
// How far a session can move: the week after today
export const MOVE_WITHIN_DAYS = 7

// The anatomy model's regions (data/anatomy/structures.json) by what a run does to them
const LOWER_LIMB_REGIONS: ReadonlySet<string> = new Set([
  'pelvis',
  'hip',
  'thigh',
  'knee',
  'leg',
  'ankle',
  'foot',
])
const UNLOADED_REGIONS: ReadonlySet<string> = new Set([
  'head',
  'shoulder',
  'arm',
  'elbow',
  'forearm',
  'wrist',
  'hand',
])

// A region's zone; unknown (no catalog) counts as a lower limb, the strictest
export const painZone = (region: string | null): PainZone => {
  if (region === null || LOWER_LIMB_REGIONS.has(region)) {
    return 'lower_limb'
  }
  return UNLOADED_REGIONS.has(region) ? 'unloaded' : 'trunk'
}

// What the pains allow a run: as planned with the stop cue, easy at most, none
type PainLevel = 'none' | 'watch' | 'cap' | 'stop'
const LEVEL_RANK: Record<PainLevel, number> = { none: 0, watch: 1, cap: 2, stop: 3 }

// One session in its morning
interface Situation {
  readonly kind: SessionKind
  // A run: the impact the pain rules guard
  readonly run: boolean
  readonly light: Light | null
  readonly status: StatusKind | null
  readonly pain: PainLevel
  // A pain of PAIN_CAP/10 or more anywhere: strength spares its region
  readonly painful: boolean
}

const hard = (kind: SessionKind) => kind === 'quality' || kind === 'long'
const heldBack = (light: Light | null) => light !== 'green'

const RULE_IDS = [
  'ill',
  'red',
  'injured-run',
  'pain-stop',
  'injured-strength',
  'held-hard',
  'held-strength',
  'pain-strength',
  'pain-cap',
  'pain-easy',
  'pain-watch',
  'plan',
] as const
type RuleId = (typeof RULE_IDS)[number]

// The rules, the first that matches a session decides it. Sources:
// - ill: the IOC consensus on load and illness (Schwellnus et al. 2016, Br J Sports Med
//   50(17):1043-1052). Stricter than the "neck check" (light training with symptoms above the
//   neck only): the symptoms are not recorded, so any illness rests.
// - red (HRV and resting HR both off their normal) and held back (one off, or Garmin's recovery
//   over 12 h, or no verdict yet): HRV-guided training trains easy or rests when the morning's HRV
//   falls below its normal (Kiviniemi et al. 2007, Eur J Appl Physiol 101(6):743-751; Vesterinen
//   et al. 2016, Med Sci Sports Exerc 48(7):1347-1354). Two signs rest; one keeps the volume and
//   drops the intensity; no verdict counts as one sign.
// - injured: a declared injury stops running until a physio says otherwise; strength spares the
//   injured region when a pain places it, else waits for the athlete to say what to avoid.
// - pain: PAIN_STOP and PAIN_CAP above. A run done with a pain stops past PAIN_CAP/10.
// - strength held back or in pain: lighter.ts.
interface Rule {
  readonly id: RuleId
  readonly when: (session: Situation) => boolean
  readonly action: Action
}
// The plan as is: what every other rule leaves
const PLAN: Rule = { id: 'plan', when: () => true, action: 'do' }
const RULES: ReadonlyArray<Rule> = [
  { id: 'ill', when: (s) => s.status === 'ill', action: 'rest' },
  { id: 'red', when: (s) => s.light === 'red', action: 'rest' },
  { id: 'injured-run', when: (s) => s.status === 'injured' && s.run, action: 'rest' },
  { id: 'pain-stop', when: (s) => s.pain === 'stop' && s.run, action: 'rest' },
  {
    id: 'injured-strength',
    when: (s) => s.status === 'injured' && s.kind === 'strength',
    action: 'lighten',
  },
  { id: 'held-hard', when: (s) => heldBack(s.light) && hard(s.kind), action: 'swap_easy' },
  {
    id: 'held-strength',
    when: (s) => heldBack(s.light) && s.kind === 'strength',
    action: 'lighten',
  },
  { id: 'pain-strength', when: (s) => s.painful && s.kind === 'strength', action: 'lighten' },
  { id: 'pain-cap', when: (s) => s.pain === 'cap' && s.run && hard(s.kind), action: 'swap_easy' },
  { id: 'pain-easy', when: (s) => s.pain === 'cap' && s.run, action: 'do' },
  { id: 'pain-watch', when: (s) => s.pain === 'watch' && s.run, action: 'do' },
  PLAN,
]

export interface SessionDecision {
  readonly name: string
  readonly kind: SessionKind
  readonly action: Action
  readonly rule: RuleId
  readonly text: string
  // Where it moves to, for a rest that moves it
  readonly move_to: string | null
  // The programme's session lightened, exercise by exercise (the player's), when lighten has it
  readonly lighter: LighterSession | null
}

export interface Decision {
  readonly action: Action
  // The line the home page shows and Claude says
  readonly text: string
  readonly why: ReadonlyArray<string>
  readonly sessions: ReadonlyArray<SessionDecision>
}

const KIND_LABEL: Record<SessionKind, string> = {
  easy: 'séance facile',
  quality: 'séance de qualité',
  long: 'sortie longue',
  strength: 'renfo',
}

const isRun = (sport: string | null) => sport !== null && /running/u.test(sport)

// A name without its trailing note: "Nordic curl excentrique (progression)" → "Nordic curl
// excentrique"
const shortName = (name: string) => Str.replace(name, /\s*\([^)]*\)$/u, '')

// "a, b et c"
const listFr = (items: ReadonlyArray<string>, last: string) => {
  if (!Arr.isReadonlyArrayNonEmpty(items) || items.length === 1) {
    return Arr.join(items, '')
  }
  return `${Arr.join(Arr.dropRight(items, 1), ', ')} ${last} ${Arr.lastNonEmpty(items)}`
}

const lowerFirst = (text: string) =>
  `${Str.toLowerCase(Str.slice(text, 0, 1))}${Str.slice(text, 1)}`

// A run's stop cue, whenever a pain runs with it
const STOP_CUE = `arrête si la douleur dépasse ${PAIN_CAP}/10`

// What a pain does to a run: a lower limb's stops it past PAIN_STOP on its latest report and caps it
// from PAIN_CAP; a back or trunk pain caps it from PAIN_STOP and is watched under; a head or arm
// pain changes none
const painLevel = (pain: PainInput): PainLevel => {
  switch (pain.zone) {
    case 'lower_limb': {
      return pain.latest >= PAIN_STOP ? 'stop' : 'cap'
    }
    case 'trunk': {
      return pain.worst >= PAIN_STOP ? 'cap' : 'watch'
    }
    case 'unloaded': {
      return 'none'
    }
  }
}

// The pains that count (PAIN_CAP/10 or more over the days), and the run level the worst sets
const painOf = (input: ReadonlyArray<PainInput>) => {
  const pains = Arr.filter(input, (pain) => pain.worst >= PAIN_CAP)
  const level = Arr.reduce(pains, 'none', (worst: PainLevel, pain) => {
    const next = painLevel(pain)
    return LEVEL_RANK[next] > LEVEL_RANK[worst] ? next : worst
  })
  return { pains, level }
}

// A pain in words, and what it does to a run
const painWhy = (pain: PainInput): string => {
  switch (painLevel(pain)) {
    case 'stop': {
      return `${pain.label} à ${pain.latest}/10 : pas de course au-delà de ${PAIN_STOP}/10`
    }
    case 'cap': {
      return `${pain.label} à ${pain.worst}/10 sur ${PAIN_DAYS} jours : course plafonnée en facile`
    }
    case 'watch': {
      return `${pain.label} à ${pain.worst}/10 sur ${PAIN_DAYS} jours : arrête si elle dépasse ${PAIN_CAP}/10`
    }
    case 'none': {
      return `${pain.label} à ${pain.worst}/10 sur ${PAIN_DAYS} jours : sans effet sur la course`
    }
  }
}

// The first day of the week ahead a session of `kind` can move to: nothing planned (one workout a
// day), no illness or injury, never the day before a quality session or a long run (the strength
// placement's rule, schedule.ts: hard days stay apart), a hard session never the day after a hard
// day either, and strength `strengthDaysApart` days at least from another strength session (the
// programme's min_hours_apart, as schedule.ts places it). Today counts as neither: what it held
// rests.
export const nextFreeDay = (
  ahead: ReadonlyArray<AheadDay>,
  kind: SessionKind,
  strengthDaysApart: number
): string | null => {
  const kindsOn = (index: number) =>
    pipe(Arr.get(ahead, index), Option.match({ onNone: () => [], onSome: (day) => day.kinds }))
  const hardOn = (index: number) => Arr.some(kindsOn(index), hard)
  const strengthNear = (index: number) =>
    strengthDaysApart > 1 &&
    Arr.some(
      Arr.range(1, strengthDaysApart - 1),
      (offset) =>
        Arr.contains(kindsOn(index - offset), 'strength') ||
        Arr.contains(kindsOn(index + offset), 'strength')
    )
  return pipe(
    Arr.take(ahead, MOVE_WITHIN_DAYS),
    Arr.findFirst(
      (candidate, index) =>
        !candidate.blocked &&
        candidate.kinds.length === 0 &&
        !hardOn(index + 1) &&
        !(hard(kind) && hardOn(index - 1)) &&
        !(kind === 'strength' && strengthNear(index))
    ),
    Option.match({ onNone: () => null, onSome: (day) => day.day })
  )
}

const dayWord = (today: string, day: string) =>
  day === addDays(today, 1) ? 'demain' : longDay(day)

const lightenText = (moves: ReadonlyArray<StrengthMove>) => {
  if (moves.length === 0) {
    return 'Version allégée : moitié des séries, sans excentrique ni sauts'
  }
  const lighter = lighterSession(moves)
  const counts = Arr.dedupe(Arr.map(lighter.sets, (kept) => kept.sets))
  const [only] = counts
  const sets =
    counts.length === 1 && only !== undefined
      ? `${only} série${only > 1 ? 's' : ''}`
      : 'moitié des séries'
  const swapped = Arr.map(lighter.swapped, (swap) => shortName(swap.name))
  const instead =
    swapped.length === 0
      ? ''
      : `, sans ${listFr(swapped, 'ni')} (${swapped.length > 1 ? 'leurs régressions' : 'sa régression'} à la place)`
  return `Version allégée : ${sets}${instead}`
}

// Asked before loading an injury no pain places
const ASK_FIRST = "Demande ce qu'il faut éviter avant de charger"

const said = (text: string, moveTo: string | null = null) => ({ text, move_to: moveTo })

// A rest: when no run is allowed, nothing to move it to yet; an easy session is skipped; a hard
// one moves to the next safe free day (an illness without an end waits for it)
const restText = (
  input: DecisionInput,
  session: SessionInput,
  rule: RuleId,
  ahead: ReadonlyArray<AheadDay>
) => {
  if (rule === 'pain-stop' || rule === 'injured-run') {
    return said("Pas de course aujourd'hui : repos")
  }
  if (session.kind === 'easy') {
    return said('Repos : saute cette séance facile')
  }
  if (rule === 'ill' && input.status?.to === undefined) {
    return said('Repos, décale-la une fois guéri')
  }
  const to = nextFreeDay(ahead, session.kind, input.strengthDaysApart)
  return to === null
    ? said('Repos : pas de jour libre sûr cette semaine, saute-la')
    : said(`Repos, décale à ${dayWord(input.day, to)}`, to)
}

const sessionText = (
  input: DecisionInput,
  session: SessionInput,
  rule: Rule,
  pains: ReadonlyArray<PainInput>,
  ahead: ReadonlyArray<AheadDay>
): { readonly text: string; readonly move_to: string | null } => {
  // A run done with a pain it loads stops past PAIN_CAP/10
  const cue =
    isRun(session.sport) && Arr.some(pains, (pain) => painLevel(pain) !== 'none')
      ? `, ${STOP_CUE}`
      : ''
  switch (rule.action) {
    case 'rest': {
      return restText(input, session, rule.id, ahead)
    }
    case 'swap_easy': {
      return said(
        `Remplace par ${Math.round(Math.min(session.minutes ?? EASY_SWAP_MIN, EASY_SWAP_MIN))}' facile${cue}`
      )
    }
    case 'lighten': {
      const lighter = lightenText(input.moves)
      return said(
        rule.id === 'injured-strength' && pains.length === 0
          ? `${ASK_FIRST}, puis ${lowerFirst(lighter)}`
          : lighter
      )
    }
    case 'do': {
      return said(`Fais la séance prévue${rule.id === 'pain-easy' ? ' en facile' : ''}${cue}`)
    }
  }
}

// What strength spares for the pains: the exercises that load their region, by name
const sparedWhy = (input: DecisionInput, pains: ReadonlyArray<PainInput>): string => {
  if (pains.length === 0) {
    return `blessure sans zone notée sur la carte du corps : ${lowerFirst(ASK_FIRST)}`
  }
  const sites = listFr(
    Arr.map(pains, (pain) => pain.label),
    'et'
  )
  if (input.moves.length === 0) {
    return `${sites} : évite ce qui charge la zone`
  }
  const spared = pipe(
    input.moves,
    Arr.filter((move) => move.flagged),
    Arr.map((move) => shortName(move.name))
  )
  return spared.length === 0
    ? `${sites} : aucun exercice de la séance ne charge la zone`
    : `${sites} : ${listFr(spared, 'et')} en régression`
}

const statusWhy = (status: NonNullable<DecisionInput['status']>) => {
  const until = status.to === undefined ? '' : ` jusqu'au ${longDay(status.to)}`
  // A one-day period says its day once
  const span =
    status.to === status.from
      ? `le ${longDay(status.from)}`
      : `depuis le ${longDay(status.from)}${until}`
  switch (status.kind) {
    case 'ill': {
      return `malade ${span} : pas d'entraînement`
    }
    case 'injured': {
      return `blessure déclarée ${span} : pas de course`
    }
    case 'travel': {
      return `en voyage${until} : la séance se fait où tu es`
    }
    case 'holiday': {
      return `en vacances${until} : la séance se fait où tu es`
    }
  }
}

// The winning rule's own line; the status and every pain say theirs apart (decide)
const ruleWhy = (
  input: DecisionInput,
  session: SessionInput,
  rule: RuleId,
  pains: ReadonlyArray<PainInput>
): ReadonlyArray<string> => {
  const night = input.light === null ? 'pas de verdict ce matin, prudence' : 'jour orange'
  switch (rule) {
    case 'red': {
      return ['jour rouge (HRV et FC au repos hors de leur normale) : repos']
    }
    case 'held-hard': {
      return [`${night} : pas d'intensité (« ${session.name} », ${KIND_LABEL[session.kind]})`]
    }
    case 'held-strength': {
      return [
        `${night} : renfo allégé, sans excentrique ni pliométrie`,
        ...(pains.length > 0 ? [sparedWhy(input, pains)] : []),
      ]
    }
    case 'injured-strength':
    case 'pain-strength': {
      return [sparedWhy(input, pains)]
    }
    case 'ill':
    case 'injured-run':
    case 'pain-stop':
    case 'pain-cap':
    case 'pain-easy':
    case 'pain-watch':
    case 'plan': {
      return []
    }
  }
}

// Nothing (left) to do today: what the day is
const freeDayText = (input: DecisionInput, pain: PainLevel): string => {
  if (input.done > 0) {
    return 'Séance du jour faite : place à la récupération'
  }
  if (input.status?.kind === 'ill' || input.light === 'red') {
    return "Repos complet aujourd'hui"
  }
  if (input.status?.kind === 'injured' || pain === 'stop') {
    return 'Rien de prévu : repos, pas de course'
  }
  if (heldBack(input.light) || pain === 'cap') {
    return `Rien de prévu : repos, ou ${EASY_SWAP_MIN}' facile au plus`
  }
  return 'Rien de prévu : repos, ou une sortie libre facile'
}

// The day's line: one text for every session, else each session's own
const dayText = (sessions: ReadonlyArray<SessionDecision>) => {
  const texts = Arr.dedupe(Arr.map(sessions, (session) => session.text))
  const [only] = texts
  if (texts.length > 1 || only === undefined) {
    return Arr.join(
      Arr.map(sessions, (session) => `${session.name} : ${lowerFirst(session.text)}`),
      ' · '
    )
  }
  return only === 'Fais la séance prévue' && sessions.length > 1 ? 'Fais les séances prévues' : only
}

export const decide = (input: DecisionInput): Decision => {
  const { pains, level } = painOf(input.pains)
  // The week as the moves fill it: a second session moved never lands on the first's day
  let ahead = input.ahead
  const decided = Arr.map(input.sessions, (session) => {
    const situation: Situation = {
      kind: session.kind,
      run: isRun(session.sport),
      light: input.light,
      status: input.status?.kind ?? null,
      pain: level,
      painful: pains.length > 0,
    }
    const rule = Option.getOrElse(
      Arr.findFirst(RULES, (candidate) => candidate.when(situation)),
      () => PLAN
    )
    const text = sessionText(input, session, rule, pains, ahead)
    const to = text.move_to
    // nextFreeDay picked it from the week: a free day, now this session's
    if (to !== null) {
      ahead = Arr.map(ahead, (day) =>
        day.day === to ? { day: to, kinds: [session.kind], blocked: false } : day
      )
    }
    return {
      session: {
        name: session.name,
        kind: session.kind,
        action: rule.action,
        rule: rule.id,
        ...text,
        lighter:
          rule.action === 'lighten' && input.moves.length > 0 ? lighterSession(input.moves) : null,
      } satisfies SessionDecision,
      why: ruleWhy(input, session, rule.id, pains),
    }
  })
  const sessions = Arr.map(decided, ({ session }) => session)
  // The status, each session's rule, then every pain whatever rule won: none is ever hidden
  const why = Arr.dedupe([
    ...(input.status === null ? [] : [statusWhy(input.status)]),
    ...Arr.flatMap(decided, (one) => one.why),
    ...Arr.map(pains, painWhy),
  ])
  if (sessions.length === 0) {
    return {
      action: input.done > 0 ? 'do' : 'rest',
      text: freeDayText(input, level),
      why,
      sessions,
    }
  }
  const action = Arr.reduce(sessions, 'do', (heaviest: Action, { action: next }) =>
    ACTION_RANK[next] > ACTION_RANK[heaviest] ? next : heaviest
  )
  return { action, text: dayText(sessions), why, sessions }
}
