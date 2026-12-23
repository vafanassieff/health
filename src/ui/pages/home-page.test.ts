// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { DashboardView, RacesView } from '../../api/views.ts'
import { FEATURES } from '../../features.ts'
import type { Feature } from '../../features.ts'
import { decide } from '../../morning/decision.ts'
import type { Morning, MorningSession } from '../../morning/morning.ts'
import type { StatusPeriod } from '../../morning/status.ts'
import { SlugSchema } from '../../races/slug.ts'
import type { Dashboard, HomeDay, Night } from '../../stats.ts'
import type { StrengthToday } from '../../strength/strength.ts'
import type { Verdict } from '../../today.ts'
import { intakeOf, todayOf, trackerOf } from '../caffeine/testing.ts'
import { apiOf } from '../testing.ts'

import { HomePage } from './home-page.ts'

// The home page on a test host, over a made-up dashboard

const night: Night = {
  day: '2026-03-10',
  sleep_s: 27_000,
  sleep_score: 82,
  hrv: 61,
  hrv_status: 'BALANCED',
  resting_hr: 47,
  readiness: 74,
  body_battery_wake: 88,
  vo2max: 55,
}

const homeDay: HomeDay = {
  planned: [
    {
      id: 11,
      name: 'Footing en aisance',
      sport: 'running',
      minutes: 45,
      steps: 'Échauffement 10 min\nFooting 30 min\nRetour au calme 5 min',
      kcal: 520,
    },
    {
      id: 12,
      name: 'Renfo bas du corps',
      sport: 'strength_training',
      minutes: 30,
      steps: null,
      kcal: null,
    },
  ],
  burn: { kind: 'known', rest: 2100, sessions: 450, total: 2550 },
  protein_g: 150,
  weighed: true,
  notes: [
    {
      time: '2026-03-09T18:00:00.000Z',
      day: '2026-03-09',
      text: 'tiraillement en descente',
      where: 'tendon rotulien, côté droit',
    },
    { time: '2026-03-08T07:30:00.000Z', day: '2026-03-08', text: 'jambes lourdes', where: null },
  ],
}

const VERDICT: Verdict = {
  kind: 'judged',
  light: 'orange',
  reasons: ['FC au repos 52 (normale 48)'],
  hrv: { value: 61, normal: 58, limit: 54 },
  resting_hr: { value: 52, normal: 48, limit: 51 },
  recovery_h: 6,
}

// The squat as prescribed, the bridge eccentric: the lighter version regresses it
const STRENGTH: StrengthToday = {
  from: 'calendar',
  title: 'Renfo bas du corps',
  exercises: ['Squat bulgare', 'Pont fessier'],
  flags: 2,
  moves: [
    {
      id: 'split_squat',
      name: 'Squat bulgare',
      sets: 3,
      tempo: '2-0-1',
      regression: 'Fente statique',
      flagged: false,
      primary: [],
      secondary: [],
    },
    {
      id: 'glute_bridge',
      name: 'Pont fessier',
      sets: 3,
      tempo: '4-0-1',
      regression: 'Pont fessier au sol',
      flagged: false,
      primary: [],
      secondary: [],
    },
  ],
  session: 'B',
  place: { best: 'home', why: 'rien de lourd à charger' },
  min_days_apart: 2,
}

const sessionOf = (
  over: Partial<MorningSession> & Pick<MorningSession, 'name'>
): MorningSession => ({
  id: null,
  from: 'calendar',
  sport: 'running',
  minutes: null,
  km: null,
  steps: null,
  kind: 'easy',
  why: 'séance prévue sans intensité',
  done: false,
  ...over,
})

const SESSIONS: Arr.NonEmptyReadonlyArray<MorningSession> = [
  sessionOf({
    id: 11,
    name: 'Footing en aisance',
    minutes: 45,
    km: 8,
    steps: 'Échauffement 10 min\nFooting 30 min\nRetour au calme 5 min',
  }),
  sessionOf({
    id: 12,
    name: 'Renfo bas du corps',
    sport: 'strength_training',
    minutes: 30,
    kind: 'strength',
    why: 'séance de renfo',
  }),
]

// The morning as morning.ts puts it together, its decision the rule's own (decision.ts)
const morningWith = (
  over: {
    readonly verdict?: Verdict
    readonly sessions?: ReadonlyArray<MorningSession>
    readonly status?: StatusPeriod | null
    readonly strength?: StrengthToday | null
  } = {}
): Morning => {
  const verdict = over.verdict ?? VERDICT
  const sessions = over.sessions ?? SESSIONS
  const status = over.status ?? null
  const strength = over.strength === undefined ? STRENGTH : over.strength
  return {
    day: '2026-03-10',
    verdict,
    sleep: {
      last_h: 7.5,
      score: 82,
      debt_h: 1.2,
      tonight: '22:45',
      sentence: 'Couche-toi vers 22:45.',
    },
    pains: [],
    status,
    today: { day: '2026-03-10', kind: 'easy', why: 'séance prévue sans intensité', sessions },
    tomorrow: { day: '2026-03-11', kind: 'rest', why: 'rien de prévu ni de fait', sessions: [] },
    strength,
    decision: decide({
      day: '2026-03-10',
      light: verdict.kind === 'judged' ? verdict.light : null,
      status,
      pains: [],
      sessions: Arr.filter(sessions, (session) => !session.done),
      done: 0,
      moves: strength?.moves ?? [],
      ahead: [],
      strengthDaysApart: 2,
    }),
  }
}

const morning = morningWith()

const dashboardOf = (over: Partial<Dashboard> = {}): Dashboard => ({
  today: '2026-03-10',
  morning,
  day: homeDay,
  totals: { activities: 312, first_day: '2023-01-02', days: 900, distance_km: 5400 },
  last7: { activities: 4, distance_km: 42.5, moving_h: 5.2, training_load: 410 },
  previous7: { activities: 3, distance_km: 40, moving_h: 5.2, training_load: 380 },
  night,
  nights: [{ ...night, day: '2026-03-09', hrv: 57, sleep_s: null }, night],
  weeks: [
    { week: '2026-03-02', run_h: 3, bike_h: 1, other_h: 0.5, moving_h: 4.5, training_load: 300 },
    { week: '2026-03-09', run_h: 1.5, bike_h: 0, other_h: 0, moving_h: 1.5, training_load: 110 },
  ],
  recent: [
    {
      id: 77,
      day: '2026-03-09',
      sport: 'trail_running',
      name: 'Sortie des crêtes',
      distance_km: 18.4,
      moving_min: 125,
      pace_s: 408,
      avg_hr: 148,
      training_load: 210,
    },
    {
      id: 76,
      day: '2026-03-08',
      sport: 'indoor_cycling',
      name: null,
      distance_km: null,
      moving_min: null,
      pace_s: null,
      avg_hr: null,
      training_load: null,
    },
  ],
  ...over,
})

type Garmin = DashboardView['garmin']
type Run = Garmin['runs'][number]

const runOf = (over: Partial<Run> = {}): Run => ({
  started_at: '2026-03-10T06:04:00.000Z',
  finished_at: '2026-03-10T06:05:00.000Z',
  ok: true,
  logged_out: false,
  account: 'Camille',
  files_written: 12,
  warnings: [],
  error: null,
  ...over,
})

const garminOf = (over: Partial<Garmin> = {}): Garmin => ({
  session: {
    logged_in: true,
    account: null,
    expires_at: null,
    saved_at: null,
    refreshable: true,
  },
  syncing: false,
  backfilling: false,
  runs: [runOf()],
  ...over,
})

const races: RacesView = [
  {
    _tag: 'Race',
    slug: SlugSchema.make('trail-des-cretes'),
    name: 'Trail des Crêtes',
    date: '2026-03-22',
    km: 42.3,
    d_plus: 2150,
    d_minus: 2150,
    km_effort: 63.8,
    planned: true,
    predicted_s: 19_500,
  },
  {
    _tag: 'Race',
    slug: SlugSchema.make('dix-km-du-parc'),
    name: '10 km du parc',
    date: '2026-03-10',
    km: 10,
    d_plus: 40,
    d_minus: 40,
    km_effort: 10.4,
    planned: false,
    predicted_s: null,
  },
  {
    _tag: 'Race',
    slug: SlugSchema.make('semi-passe'),
    name: 'Semi déjà couru',
    date: '2026-02-01',
    km: 21.1,
    d_plus: 120,
    d_minus: 120,
    km_effort: 22.3,
    planned: false,
    predicted_s: 5400,
  },
  { _tag: 'Broken', slug: SlugSchema.make('casse'), problem: 'facts.json illisible' },
]

const espresso = intakeOf('07:12', 'espresso', 63)

// The page over the parts that are on; the races are answered only while theirs is
const home = (
  features: ReadonlyArray<Feature>,
  options: {
    readonly dashboard?: Dashboard
    readonly garmin?: Garmin
    readonly calls?: Parameters<typeof apiOf>[0]
  } = {}
) => {
  const tracker = trackerOf([espresso])
  return {
    tracker,
    layer: apiOf({
      Settings: () => Effect.succeed({ theme: 'classic', features }),
      Dashboard: () =>
        Effect.sync(() => ({
          dashboard: options.dashboard ?? dashboardOf(),
          garmin: options.garmin ?? garminOf(),
          caffeine: tracker.today(),
        })),
      ...(features.includes('races') ? { Races: () => Effect.succeed(races) } : {}),
      ...tracker.calls,
      ...options.calls,
    }).pipe(Layer.provideMerge(TestHost.layer())),
  }
}

const without = (...off: ReadonlyArray<Feature>) =>
  Arr.filter(FEATURES, (feature) => !off.includes(feature))

const heading = (name: string) => HtmlLocator.role('heading', { name })
const link = (name: string | RegExp) => HtmlLocator.role('link', { name })
const text = (part: string) => Locator.text(part, { exact: false })
const drinks = HtmlLocator.role('list', { name: "Aujourd'hui" })

describe('HomePage', () => {
  test.effect('says how to start when there is no data yet', () =>
    Effect.gen(function* () {
      const emptyWith = (features: ReadonlyArray<Feature>) =>
        HtmlPlay.make(HomePage, {}).pipe(
          over(
            home(features, {
              dashboard: dashboardOf({
                totals: { activities: 0, first_day: null, days: 0, distance_km: 0 },
                night: null,
                nights: [],
                recent: [],
              }),
              garmin: garminOf({
                session: { ...garminOf().session, logged_in: false },
                runs: [],
              }),
            }).layer
          )
        )

      // The core's page
      const play = yield* emptyWith([])
      assert.strictEqual(play.root.head().title, 'Stats')
      yield* play.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('Stats')
      yield* play
        .expect(text('0 activités et 0 jours en base'))
        .toHaveText('0 activités et 0 jours en base · 0 km au total')
      yield* play
        .expect(Locator.className('stats-garmin'))
        .toHaveText('Garmin non connectéDernière synchro réussie : –Connecter mon compte →')
      yield* play.expect(link('Connecter mon compte →')).toHaveAttribute('href', '/garmin')
      yield* play.expect(heading("Aucune donnée pour l'instant")).toExist()
      yield* play.expect(link('Connexion Garmin')).toHaveAttribute('href', '/garmin')
      yield* play.expect(text('Pas encore de nuit enregistrée')).toExist()

      // The day's
      const day = yield* emptyWith(['today'])
      assert.strictEqual(day.root.head().title, 'Aujourd’hui')
      yield* day.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('mardi 10 mars')
      yield* day.expect(text('Ta journée, ta forme')).toExist()
      yield* day
        .expect(Locator.className('home-garmin'))
        .toHaveText('Garmin non connectédernière synchro –Reconnecter →')
      yield* day.expect(link('Reconnecter →')).toHaveAttribute('href', '/garmin')
      yield* day.expect(heading("Aucune donnée pour l'instant")).toExist()
      yield* day.expect(text('Pas encore de séance enregistrée.')).toExist()
      yield* day.expect(text('jours en base')).toBeAbsent()
    })
  )

  test.effect('shows the whole dashboard with every part on', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play
        .expect(Locator.className('home-sub'))
        .toHaveText(/^Garmin connecté · dernière synchro mar\. 10 mars.*07:05$/u)
      yield* play.expect(heading("Aucune donnée pour l'instant")).toBeAbsent()

      // This morning: the verdict and the decision, its gauge and legend, the night's figures
      yield* play.expect(heading('Ce matin')).toExist()
      yield* play.expect(text('nuit du mardi 10 mars')).toExist()
      yield* play.expect(link('tout le sommeil →')).toHaveAttribute('href', '/sleep')
      // The off measure's reason is its legend line, marked
      yield* play
        .expect(Locator.className('verdict-text'))
        .toHaveText(
          'Facile seulement' +
            'Footing en aisance : fais la séance prévue · Renfo bas du corps : version allégée : 2 séries, sans Pont fessier (sa régression à la place)' +
            'jour orange : renfo allégé, sans excentrique ni pliométrie' +
            'HRV 61 ms (normale 58, seuil 54)' +
            'FC au repos 52 bpm, hors normale (normale 48, seuil 51)' +
            'récupération Garmin : encore 6 h, sous les 12 h qui retiennent'
        )
      yield* play.expect(Locator.className('status-period')).toBeAbsent()
      yield* play.expect(Locator.className('gauge')).toHaveAttribute('class', 'gauge status wait')
      // The ring, then a track and an arc per measure
      yield* play
        .expect(Locator.inside(Locator.className('gauge'), Locator.tag('circle')))
        .toHaveCount(5)
      yield* play
        .expect(Locator.inside(Locator.className('gauge'), Locator.tag('line')))
        .toHaveCount(4)
      yield* play
        .expect(Locator.inside(Locator.className('home-morning'), Locator.className('tile')))
        .toHaveCount(4)
      yield* play.expect(text('Body Battery 88')).toExist()
      // Garmin's codes in words
      yield* play.expect(text('statut équilibré')).toExist()
      yield* play.expect(text('Disponibilité')).toExist()

      // Today: the plan with the strength session's player, lightened as decided, the energy, the
      // caffeine in one line
      yield* play.expect(heading("Aujourd'hui")).toExist()
      yield* play
        .expect(text('Footing en aisance ·'))
        .toHaveText('Footing en aisance · 45 min · ~520 kcal')
      yield* play
        .expect(text('Renfo : Renfo bas du corps'))
        .toHaveText('Renfo : Renfo bas du corps · 30 min')
      yield* play.expect(text('Squat bulgare')).toHaveText('Squat bulgare · Pont fessier')
      yield* play
        .expect(text('Règle des 3/10'))
        .toHaveText('Règle des 3/10 : 2 exercices à régresser')
      yield* play
        .expect(Locator.className('place'))
        .toHaveText('Mieux à la maison · rien de lourd à charger')
      yield* play
        .expect(Locator.className('starts'))
        .toHaveText('▶ À la maison, allégée▶ À la salle, allégée')
      yield* play.expect(link('▶ À la maison, allégée')).toHaveAttributes({
        href: '/renfo/seance?id=B&variant=maison&light=true&regress=glute_bridge',
        class: 'cta',
      })
      yield* play.expect(link('▶ À la salle, allégée')).toHaveAttributes({
        href: '/renfo/seance?id=B&light=true&regress=glute_bridge',
        class: 'cta quiet',
      })
      yield* play.expect(link('Les charges et les régressions →')).toHaveAttribute('href', '/renfo')
      yield* play
        .expect(text('kcal dépensées'))
        .toHaveText(
          '~2 550 kcal dépensées (repos 2 100 + séances 450) · 150 g de protéines · pesée faite'
        )
      yield* play
        .expect(link('La cible du jour et la tendance du poids →'))
        .toHaveAttribute('href', '/nutrition')
      yield* play
        .expect(Locator.className('cafe-line-row'))
        .toHaveText('Café · 63 mg, 1 boisson · le dernier avant 13:52+ café')
      yield* play.expect(link('Café')).toHaveAttribute('href', '/cafe')
      // One line: the drinks folded, neither the list, the method's note nor the custom drink
      yield* play.expect(Locator.className('cafe-quick')).toBeAbsent()
      yield* play.expect(drinks).toBeAbsent()
      yield* play.expect(text('Estimations')).toBeAbsent()
      yield* play.expect(text('Autre…')).toBeAbsent()

      // The races to come, the nearest first; the past and the broken ones left out
      yield* play.expect(heading('Objectifs')).toExist()
      yield* play.expect(link('tous les objectifs →')).toHaveAttribute('href', '/races')
      yield* play.expect(Locator.className('race-ahead')).toHaveCount(2)
      yield* play
        .expect(link(/Trail des Crêtes/u))
        .toHaveAttribute('href', '/races/trail-des-cretes')
      yield* play
        .expect(link(/Trail des Crêtes/u))
        .toHaveText(
          'J−12Trail des Crêtesdimanche 22 mars · 42,3 km · 2 150 m D+prédit 5 h 25 · plan prêt'
        )
      yield* play
        .expect(link(/10 km du parc/u))
        .toHaveText("aujourd'hui10 km du parcmardi 10 mars · 10 kmpas encore de prédiction")

      yield* play.expect(heading('Journal, 14 jours')).toExist()
      yield* play
        .expect(text('tiraillement en descente'))
        .toHaveText('lun. 9 mars · tendon rotulien, côté droit : tiraillement en descente')
      yield* play.expect(link('tendon rotulien, côté droit')).toHaveAttribute('href', '/body')
      yield* play.expect(text('jambes lourdes')).toHaveText('dim. 8 mars : jambes lourdes')

      // The last session, then the week against the one before over 12 weeks; the trends on their
      // own pages
      yield* play.expect(heading('Dernière séance')).toExist()
      yield* play.expect(link('toutes les séances →')).toHaveAttribute('href', '/activities')
      yield* play.expect(link(/Sortie des crêtes/u)).toHaveAttribute('href', '/activities/77')
      yield* play
        .expect(link(/Sortie des crêtes/u))
        .toHaveText('lun. 9 marsSortie des crêtesTrail18,4 km2 h 056:48 /km148 bpm')
      yield* play.expect(link(/Home trainer/u)).toBeAbsent()
      yield* play.expect(heading('Cette semaine')).toExist()
      yield* play
        .expect(text('face aux 7 jours'))
        .toHaveText(
          "Du 04/03/2026 à aujourd'hui, face aux 7 jours d'avant · les tendances des sorties →"
        )
      yield* play.expect(link('les tendances des sorties →')).toHaveAttribute('href', '/runs')
      yield* play.expect(text("▲ 2,5 km vs les 7 jours d'avant")).toExist()
      yield* play.expect(text("= les 7 jours d'avant")).toExist()
      yield* play
        .expect(HtmlLocator.role('img', { name: /^Heures en mouvement par semaine et par sport/u }))
        .toExist()
      yield* play.expect(heading('Récupération, 28 jours')).toBeAbsent()
      yield* play.expect(text('jours en base')).toBeAbsent()
      // In its order: the four questions, then the races and the journal
      yield* play
        .expect(Locator.tag('main'))
        .toHaveText(
          /Ce matin.*Aujourd'hui.*Dernière séance.*Cette semaine.*Objectifs.*Journal, 14 jours/su
        )
    }).pipe(over(home(FEATURES).layer))
  )

  test.effect('keeps to the core while every part is off', () =>
    // No Races call is answered: the page does not read them
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play.expect(heading('Ce matin')).toBeAbsent()
      yield* play.expect(heading("Aujourd'hui")).toBeAbsent()
      yield* play.expect(heading('Au programme')).toBeAbsent()
      yield* play.expect(heading('Énergie')).toBeAbsent()
      yield* play.expect(heading('Café')).toBeAbsent()
      yield* play.expect(heading('Objectifs')).toBeAbsent()
      yield* play.expect(heading('Journal, 14 jours')).toBeAbsent()
      for (const href of ['/cafe', '/races', '/renfo', '/body', '/nutrition']) {
        yield* play.expect(Locator.attr('href', new RegExp(`^${href}`, 'u'))).toBeAbsent()
      }

      // The core's page: what the database holds, the Garmin connection in its card
      yield* play.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('Stats')
      yield* play
        .expect(text('jours en base'))
        .toHaveText('312 activités et 900 jours en base depuis le 02/01/2023 · 5 400 km au total')
      yield* play
        .expect(Locator.className('stats-garmin'))
        .toHaveText(
          /^Garmin connectéDernière synchro réussie : mar\. 10 mars.*Gérer la connexion$/u
        )
      yield* play.expect(link('Gérer la connexion')).toHaveAttribute('href', '/garmin')
      yield* play.expect(text('Ta journée, ta forme')).toBeAbsent()

      // In its order: the week, the night, the volume, the recovery, the latest activities
      yield* play
        .expect(Locator.tag('main'))
        .toHaveText(
          /7 derniers jours.*Dernière nuit.*Volume par semaine.*Récupération, 28 jours.*Dernières activités/su
        )
      yield* play.expect(text('Du 04/03/2026')).toHaveText("Du 04/03/2026 à aujourd'hui")
      yield* play.expect(text('Temps en mouvement')).toExist()
      yield* play.expect(text("Charge d'entraînement")).toExist()
      yield* play.expect(text("▲ 2,5 km vs les 7 jours d'avant")).toExist()

      yield* play.expect(text('mardi 10 mars ·')).toHaveText('mardi 10 mars · tout le sommeil →')
      yield* play.expect(text('HRV de la nuit')).toExist()
      yield* play.expect(text('Body Battery au réveil 88')).toExist()
      yield* play.expect(text('Disponibilité')).toExist()

      // The latest activities in a table, a row an activity
      yield* play.expect(link('toutes les séances →')).toHaveAttribute('href', '/activities')
      const recent = Locator.className('table-wrap')
      yield* play.expect(Locator.inside(recent, Locator.tag('th'))).toHaveCount(8)
      yield* play
        .expect(Locator.inside(recent, Locator.tag('tr')))
        .toHaveCount(1 + dashboardOf().recent.length)
      yield* play.expect(link('Sortie des crêtes')).toHaveAttribute('href', '/activities/77')
      yield* play.expect(Locator.className('recent')).toBeAbsent()
    }).pipe(over(home([]).layer))
  )

  test.effect('opens on the day alone, without the parts it borrows from', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play.expect(HtmlLocator.role('heading', { level: 1 })).toHaveText('mardi 10 mars')
      yield* play
        .expect(Locator.className('home-sub'))
        .toHaveText(/^Garmin connecté · dernière synchro mar\. 10 mars/u)
      yield* play.expect(heading('Ce matin')).toExist()
      yield* play
        .expect(Locator.className('decision'))
        .toHaveText(
          'Footing en aisance : fais la séance prévue · Renfo bas du corps : version allégée : moitié des séries, sans excentrique ni sauts'
        )
      yield* play.expect(heading('Dernière nuit')).toBeAbsent()
      yield* play.expect(Locator.className('table-wrap')).toBeAbsent()
      yield* play.expect(link('toutes les séances →')).toHaveAttribute('href', '/activities')
      // The calendar's strength workout is a workout like any other
      yield* play.expect(text('Renfo bas du corps ·')).toHaveText('Renfo bas du corps · 30 min')
      yield* play.expect(text('Squat bulgare')).toBeAbsent()
      yield* play.expect(Locator.className('starts')).toBeAbsent()
      yield* play
        .expect(text('kcal dépensées'))
        .toHaveText('~2 550 kcal dépensées (repos 2 100 + séances 450) · pesée faite')
      yield* play.expect(Locator.className('cafe')).toBeAbsent()
      for (const href of ['/cafe', '/races', '/renfo', '/body', '/nutrition']) {
        yield* play.expect(Locator.attr('href', new RegExp(`^${href}`, 'u'))).toBeAbsent()
      }
    }).pipe(
      // The server reads no strength session while that part is off
      over(
        home(['today'], { dashboard: dashboardOf({ morning: morningWith({ strength: null }) }) })
          .layer
      )
    )
  )

  test.effect('leaves the strength session out while that part is off', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play.expect(text('Renfo proposé')).toBeAbsent()
      yield* play.expect(text('Squat bulgare')).toBeAbsent()
      yield* play.expect(Locator.attr('href', /^\/renfo/u)).toBeAbsent()
      yield* play.expect(text('Footing en aisance ·')).toExist()
      yield* play.expect(Locator.className('cafe-line-row')).toExist()
    }).pipe(
      over(
        home(without('strength'), {
          dashboard: dashboardOf({
            morning: morningWith({
              sessions: [
                Arr.headNonEmpty(SESSIONS),
                sessionOf({
                  name: 'Renfo B',
                  from: 'proposal',
                  sport: 'strength_training',
                  kind: 'strength',
                }),
              ],
              strength: { ...STRENGTH, from: 'proposal' },
            }),
            day: { ...homeDay, planned: Arr.take(homeDay.planned, 1) },
          }),
        }).layer
      )
    )
  )

  test.effect('leaves each other part out while it is off', () =>
    Effect.gen(function* () {
      const off = (feature: Feature) =>
        HtmlPlay.make(HomePage, {}).pipe(over(home(without(feature)).layer))

      const noJournal = yield* off('journal')
      yield* noJournal.expect(heading('Journal, 14 jours')).toBeAbsent()
      yield* noJournal.expect(heading('Objectifs')).toExist()

      const noRaces = yield* off('races')
      yield* noRaces.expect(heading('Objectifs')).toBeAbsent()
      yield* noRaces.expect(Locator.attr('href', /^\/races/u)).toBeAbsent()
      yield* noRaces.expect(heading('Journal, 14 jours')).toExist()

      const noCaffeine = yield* off('caffeine')
      yield* noCaffeine.expect(Locator.className('cafe')).toBeAbsent()
      yield* noCaffeine.expect(Locator.attr('href', /^\/cafe/u)).toBeAbsent()
      yield* noCaffeine.expect(heading('Énergie')).toExist()

      const noNutrition = yield* off('nutrition')
      yield* noNutrition.expect(Locator.attr('href', /^\/nutrition/u)).toBeAbsent()
      yield* noNutrition.expect(text('g de protéines')).toBeAbsent()
      yield* noNutrition.expect(heading('Énergie')).toExist()

      // The pinned pain stays a word, without its link to the body map
      const noBody = yield* off('body')
      yield* noBody.expect(Locator.attr('href', /^\/body/u)).toBeAbsent()
      yield* noBody
        .expect(text('tiraillement en descente'))
        .toHaveText('lun. 9 mars · tendon rotulien, côté droit : tiraillement en descente')

      const noToday = yield* off('today')
      yield* noToday.expect(heading('Ce matin')).toBeAbsent()
      yield* noToday.expect(Locator.className('cafe')).toBeAbsent()
      yield* noToday.expect(heading('Dernière nuit')).toExist()
      yield* noToday.expect(heading('Objectifs')).toExist()
      yield* noToday.expect(heading('Journal, 14 jours')).toExist()
    })
  )

  test.effect('proposes a strength session that is not on the watch yet', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play.expect(heading('Au programme')).toExist()
      yield* play.expect(text('Rien de prévu')).toBeAbsent()
      yield* play
        .expect(Locator.className('home-plan-title'))
        .toHaveText('Renfo proposé : Séance A · pas encore sur la montre')
      // No place said: the gym first, both as loud
      yield* play.expect(Locator.className('starts')).toHaveText('▶ À la salle▶ À la maison')
      yield* play
        .expect(link('▶ À la maison'))
        .toHaveAttributes({ href: '/renfo/seance?variant=maison', class: 'cta' })
      yield* play.expect(text('Règle des 3/10')).toBeAbsent()
      yield* play
        .expect(text('kcal au repos'))
        .toHaveText(
          '~2 100 kcal au repos, plus la séance · plan nutrition illisible · pesée pas encore faite'
        )
    }).pipe(
      over(
        home(FEATURES, {
          dashboard: dashboardOf({
            // A green night: the session as planned
            morning: morningWith({
              verdict: { ...VERDICT, light: 'green', reasons: [] },
              sessions: [
                sessionOf({
                  name: 'Séance A',
                  from: 'proposal',
                  sport: 'strength_training',
                  kind: 'strength',
                }),
              ],
              strength: {
                from: 'proposal',
                title: 'Séance A',
                exercises: ['Squat'],
                flags: 0,
                moves: [],
                session: 'A',
                place: null,
                min_days_apart: 2,
              },
            }),
            day: {
              ...homeDay,
              planned: [],
              burn: { kind: 'session-unknown', rest: 2100 },
              protein_g: null,
              weighed: false,
            },
          }),
        }).layer
      )
    )
  )

  test.effect("shows the status period, and « C'est fini » ends it today", () => {
    const ended: Array<{ readonly from: string; readonly kind: string }> = []
    let status: StatusPeriod = { from: '2026-03-09', kind: 'ill', note: 'grippe' }
    const { layer } = home(['today'], {
      calls: {
        Dashboard: () =>
          Effect.sync(() => ({
            dashboard: dashboardOf({ morning: morningWith({ status, strength: null }) }),
            garmin: garminOf(),
            caffeine: todayOf([]),
          })),
        EndStatus: (key) =>
          Effect.sync(() => {
            ended.push(key)
            status = { ...status, to: '2026-03-10' }
            return status
          }),
      },
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play.expect(Locator.className('status-period')).toHaveText("Malade · grippeC'est fini")
      // An illness rests every session, and says why first
      yield* play
        .expect(Locator.className('decision'))
        .toHaveText(
          'Footing en aisance : repos : saute cette séance facile · Renfo bas du corps : repos, décale-la une fois guéri'
        )
      yield* play
        .expect(Locator.className('decision-why'))
        .toHaveText(/^malade depuis le lundi 9 mars : pas d'entraînement/u)

      yield* play.click(HtmlLocator.role('button', { name: "C'est fini" }))
      assert.deepStrictEqual(ended, [{ from: '2026-03-09', kind: 'ill' }])
      // The morning is read again: today is its last day
      yield* play
        .expect(Locator.className('status-period'))
        .toHaveText("Malade · grippeDernier jour aujourd'hui.")
      yield* play.expect(HtmlLocator.role('button', { name: "C'est fini" })).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('starts no strength session the morning rests', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play.expect(Locator.className('gauge')).toHaveAttribute('class', 'gauge status bad')
      yield* play.expect(Locator.className('starts')).toBeAbsent()
      yield* play
        .expect(text('Repos : pas de jour libre'))
        .toHaveText('Repos : pas de jour libre sûr cette semaine, saute-la')
      yield* play.expect(link('Les charges et les régressions →')).toHaveAttribute('href', '/renfo')
    }).pipe(
      over(
        home(FEATURES, {
          dashboard: dashboardOf({
            morning: morningWith({
              verdict: {
                ...VERDICT,
                light: 'red',
                reasons: ['HRV 50 (normale 58)', 'FC au repos 52 (normale 48)'],
                hrv: { value: 50, normal: 58, limit: 54 },
              },
            }),
          }),
        }).layer
      )
    )
  )

  test.effect('says so when the night is missing or the normal unknown', () =>
    Effect.gen(function* () {
      const verdictOf = (verdict: Verdict) =>
        HtmlPlay.make(HomePage, {}).pipe(
          over(
            home(['today'], {
              dashboard: dashboardOf({
                morning: morningWith({ verdict, sessions: [] }),
                day: { ...homeDay, planned: [], burn: { kind: 'no-rest' } },
              }),
            }).layer
          )
        )

      const noNight = yield* verdictOf({ kind: 'no-night' })
      yield* noNight.expect(text('Nuit pas encore synchronisée')).toExist()
      yield* noNight
        .expect(text('Synchronise ta montre'))
        .toHaveText('Synchronise ta montre : la décision se fera sur ta nuit.')
      yield* noNight.expect(Locator.className('gauge')).toBeAbsent()
      // No verdict holds back as one sign would; the plan card says the same
      yield* noNight
        .expect(Locator.className('decision'))
        .toHaveText("Rien de prévu : repos, ou 30' facile au plus")
      yield* noNight
        .expect(Locator.inside(Locator.className('home-day'), text('Rien de prévu')))
        .toHaveText("Rien de prévu : repos, ou 30' facile au plus")
      yield* noNight
        .expect(text('Dépense'))
        .toHaveText('Dépense : pas encore de jour de repos mesuré · pesée faite')

      const tooFew = yield* verdictOf({ kind: 'too-few', nights: { hrv: 3, resting_hr: 5 } })
      yield* tooFew.expect(text('Pas assez de données')).toExist()
      yield* tooFew
        .expect(text('Il faut 7 nuits'))
        .toHaveText(
          'Il faut 7 nuits sur les 28 derniers jours pour connaître ta normale : HRV 3, FC au repos 5.'
        )

      // A measure without its normal draws no ring
      const partial = yield* verdictOf({
        kind: 'judged',
        light: 'green',
        reasons: [],
        hrv: null,
        resting_hr: { value: 47, normal: 48, limit: 51 },
        recovery_h: null,
      })
      yield* partial
        .expect(Locator.className('verdict-text'))
        .toHaveText(
          'Feu vertRien de prévu : repos, ou une sortie libre facileHRV –FC au repos 47 bpm (normale 48, seuil 51)'
        )
      yield* partial
        .expect(Locator.inside(Locator.className('gauge'), Locator.tag('circle')))
        .toHaveCount(3)
    })
  )

  test.effect("says the Garmin connection's state in the core's card", () =>
    Effect.gen(function* () {
      const garminAs = (garmin: Garmin) =>
        HtmlPlay.make(HomePage, {}).pipe(over(home([], { garmin }).layer))
      const card = Locator.className('stats-garmin')

      const refused = yield* garminAs(garminOf({ runs: [runOf({ ok: false, logged_out: true })] }))
      yield* refused
        .expect(card)
        .toHaveText('Session Garmin refuséeDernière synchro réussie : –Gérer la connexion')

      const failed = yield* garminAs(garminOf({ runs: [runOf({ ok: false }), runOf()] }))
      yield* failed
        .expect(card)
        .toHaveText(
          /^Dernière synchro en échecDernière synchro réussie : mar\. 10 mars.*07:05Gérer la connexion$/u
        )

      const syncing = yield* garminAs(garminOf({ syncing: true }))
      yield* syncing.expect(card).toHaveText('Garmin connectéSynchro en cours…Gérer la connexion')

      const named = yield* garminAs(
        garminOf({
          session: {
            ...garminOf().session,
            account: { display_name: 'runner', full_name: 'A Runner' },
          },
        })
      )
      yield* named.expect(card).toHaveText(/^Garmin connecté : A RunnerDernière synchro réussie/u)
    })
  )

  test.effect('asks for a hand when the Garmin connection needs one', () =>
    Effect.gen(function* () {
      const garminAs = (garmin: Garmin) =>
        HtmlPlay.make(HomePage, {}).pipe(over(home(['today'], { garmin }).layer))

      const refused = yield* garminAs(garminOf({ runs: [runOf({ ok: false, logged_out: true })] }))
      yield* refused
        .expect(Locator.className('home-garmin'))
        .toHaveText(/^Session Garmin refuséedernière synchro –Reconnecter →$/u)

      const failed = yield* garminAs(garminOf({ runs: [runOf({ ok: false }), runOf()] }))
      yield* failed
        .expect(Locator.className('home-garmin'))
        .toHaveText(
          /^Dernière synchro en échecdernière synchro mar\. 10 mars.*07:05Reconnecter →$/u
        )
      yield* failed.expect(text('Ta journée, ta forme')).toExist()

      const syncing = yield* garminAs(garminOf({ syncing: true }))
      yield* syncing
        .expect(Locator.className('home-sub'))
        .toHaveText('Garmin connecté · synchro en cours…')
      yield* syncing.expect(Locator.className('home-garmin')).toBeAbsent()
    })
  )

  test.effect('logs a coffee from the card, then undoes it', () => {
    const { layer, tracker } = home(['today', 'caffeine'])
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      const add = HtmlLocator.role('button', { name: '+ café' })
      yield* play.expect(add).toHaveAttribute('aria-expanded', 'false')
      yield* play.click(add)
      yield* play.expect(add).toHaveAttribute('aria-expanded', 'true')
      yield* play.click(HtmlLocator.role('button', { name: /^Double long/u }))
      assert.deepStrictEqual(tracker.logged, [{ kind: 'double_long' }])
      // The dashboard is read again: the line says the day with it, its drinks folded back
      yield* play.expect(text('213 mg')).toExist()
      yield* play.expect(text('2 boissons')).toExist()
      yield* play.expect(Locator.className('cafe-quick')).toBeAbsent()

      yield* play.click('Annuler : Double long de 09:20')
      assert.deepStrictEqual(tracker.deleted, ['2026-03-10T09:20:00.000Z'])
      yield* play.expect(text('63 mg')).toExist()
      yield* play.expect(text('1 boisson')).toExist()
      // One line: never the list of the day
      yield* play.expect(drinks).toBeAbsent()
    }).pipe(over(layer))
  })

  test.effect('says so when the dashboard cannot be read', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(HomePage, {})
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('Le tableau de bord ne se charge pas.')
    }).pipe(
      over(
        home([], {
          calls: {
            Dashboard: () =>
              Effect.fail(new Refused({ status: 500, message: 'The server could not answer.' })),
          },
        }).layer
      )
    )
  )

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(HomePage, {})
      assert.include(result.html, 'Trail des Crêtes')
      assert.include(result.html, 'Journal, 14 jours')
      assert.include(result.adopted, '/HomePage/CafeCard[]')
      assert.include(result.adopted, '/HomePage/StackedColumns[weeks]')
    }).pipe(over(home(FEATURES).layer))
  )
})
