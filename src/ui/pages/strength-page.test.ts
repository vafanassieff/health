// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr, pipe, Option, Record as Rec } from 'effect'
import { Component } from 'effect/ui'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import type { Catalog } from '../../anatomy/catalog.ts'
import { Refused } from '../../api/rpcs.ts'
import type { Feature } from '../../features.ts'
import { painFlags, workedStructures } from '../../strength/pain.ts'
import { DEFAULT_PROGRAM, phaseOn, placeOf, sessionPlan } from '../../strength/program.ts'
import type { Variant } from '../../strength/program.ts'
import { homeViews, nextOf, proposeWeek } from '../../strength/strength.ts'
import type { LoggedView, StrengthHistory, StrengthView } from '../../strength/strength.ts'
import { AttachBodyScene, BodySceneMessage } from '../body/body-scene.ts'
import { GetCatalog } from '../catalog.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { GetStrength } from '../queries/get-strength.ts'
import { AppRoute } from '../routes.ts'
import { Device } from '../strength/device.ts'
import { apiOf } from '../testing.ts'

import { DeleteSession, StrengthPageNoDeps } from './strength-page.ts'

// The Renfo page on a test host, over the default programme and made-up sessions and pains

const TODAY = '2026-12-10'
const PROGRAM = DEFAULT_PROGRAM

const CATALOG: Catalog = {
  rectus_femoris_r: {
    latin: 'Musculus rectus femoris',
    english: 'Rectus femoris',
    french: 'droit fémoral',
    french_alt: null,
    kind: 'muscle',
    side: 'right',
    region: 'thigh',
  },
}

const LABELS = { rectus_femoris_r: 'droit fémoral, côté droit' }

const KNEE_PAIN = { structure: 'rectus_femoris_r', day: '2026-12-08', pain: 4 }

const NO_HISTORY: StrengthHistory = {
  target: PROGRAM.sessions_per_week,
  weeks: [],
  total: 0,
  progressions: [],
  last: null,
  logged: [],
}

const HISTORY: StrengthHistory = {
  target: PROGRAM.sessions_per_week,
  weeks: [
    { week: '2026-11-30', sessions: 2 },
    { week: '2026-12-07', sessions: 1 },
  ],
  total: 3,
  progressions: [
    {
      key: 'LUNGE/DUMBBELL_BULGARIAN_SPLIT_SQUAT',
      name: 'Fente bulgare',
      points: [
        {
          day: '2026-12-01',
          activity_id: 1,
          sets: 3,
          reps: 30,
          top_kg: 10,
          e1rm_kg: 13.3,
          volume_kg: 300,
          seconds: 0,
        },
        {
          day: '2026-12-08',
          activity_id: 3,
          sets: 3,
          reps: 30,
          top_kg: 12,
          e1rm_kg: 16,
          volume_kg: 360,
          seconds: 0,
        },
      ],
    },
    {
      key: 'PLANK/SIDE_PLANK',
      name: 'Gainage latéral',
      points: [
        {
          day: '2026-12-04',
          activity_id: 2,
          sets: 2,
          reps: 0,
          top_kg: null,
          e1rm_kg: null,
          volume_kg: 0,
          seconds: 60,
        },
      ],
    },
  ],
  last: {
    activity: {
      id: 3,
      day: '2026-12-08',
      name: 'Musculation',
      workout_name: 'Renfo A - mar 08/12 - Lourd et lent',
      minutes: 42,
    },
    exercises: [
      {
        key: 'LUNGE/DUMBBELL_BULGARIAN_SPLIT_SQUAT',
        name: 'Fente bulgare',
        sets: [
          { reps: 10, weight_kg: 12, duration_s: 40 },
          { reps: 10, weight_kg: 12.5, duration_s: 42 },
        ],
      },
      { key: null, name: 'Gainage', sets: [{ reps: null, weight_kg: null, duration_s: 30 }] },
    ],
  },
  logged: [],
}

const LOGGED: ReadonlyArray<LoggedView> = [
  {
    time: '2026-12-08T18:00:00.000Z',
    day: '2026-12-08',
    title: 'Séance A · Lourd et lent',
    minutes: 41,
    source: 'program',
    exercises: [{ name: 'Fente bulgare', summary: '3 × 10 à 12 kg par côté' }],
    volume_kg: 720,
  },
  {
    time: '2026-12-05T09:30:00.000Z',
    day: '2026-12-05',
    title: 'Jambes à la chaise',
    minutes: 25,
    source: 'home',
    exercises: [{ name: 'Squat sur chaise', summary: '3 × 15' }],
    volume_kg: 0,
  },
]

// The page's answer as the server builds it, from the programme's own helpers
const viewOf = (variant: Variant, change: Partial<StrengthView> = {}): StrengthView => {
  const pains = change.pains === undefined ? [] : [KNEE_PAIN]
  const week = (monday: string) =>
    proposeWeek({
      program: PROGRAM,
      week: monday,
      today: TODAY,
      variant,
      days: [],
      lastBefore: () => null,
      pains,
      labelOf: (id) => id,
    })
  const weeks = [week('2026-12-07'), week('2026-12-14')] as const
  const plans = Arr.flatMapNullishOr(PROGRAM.sessions, (session) =>
    sessionPlan(PROGRAM, session.id, TODAY, variant)
  )
  const exercises = Arr.flatMap(plans, (plan) => plan.exercises)
  return {
    today: TODAY,
    variant,
    program: PROGRAM,
    saved: false,
    phase: phaseOn(PROGRAM.phases, TODAY),
    plans,
    weeks,
    calendar: [],
    next: nextOf(
      [],
      pipe(
        weeks,
        Arr.flatMap((proposal) => proposal.sessions),
        Arr.findFirst((session) => session.day >= TODAY),
        Option.getOrUndefined
      )
    ),
    history: NO_HISTORY,
    pains: [],
    pins: [],
    flags: painFlags(exercises, pains, PROGRAM.pain_rule.threshold),
    worked: Arr.map([...workedStructures(exercises)], ([structure, role]) => ({ structure, role })),
    labels: LABELS,
    loads: {},
    places: Rec.fromEntries(
      Arr.map(PROGRAM.sessions, (session) => [
        session.id,
        placeOf(
          session,
          sessionPlan(PROGRAM, session.id, TODAY, 'gym'),
          sessionPlan(PROGRAM, session.id, TODAY, 'maison')
        ),
      ])
    ),
    home: homeViews(pains, PROGRAM.pain_rule.threshold),
    logged: [],
    machines: {},
    ...change,
  }
}

interface Setup {
  // What the server answers for a variant; the logbook's sessions are the test's own
  readonly strength?: (variant: Variant) => Effect.Effect<StrengthView, Refused>
  readonly logged?: ReadonlyArray<LoggedView>
  readonly features?: ReadonlyArray<Feature>
  readonly catalog?: Effect.Effect<Catalog | null>
  // The user's answer to the browser's question
  readonly confirm?: boolean
  readonly remove?: Effect.Effect<void, Refused>
  readonly variant?: Variant
}

// The page over a fake server and a fake browser, and what they were asked
const pageOf = (setup: Setup = {}) => {
  let logged = setup.logged ?? []
  const asked = {
    variants: [] as Array<Variant>,
    questions: [] as Array<string>,
    removed: [] as Array<string>,
  }
  const Page = StrengthPageNoDeps.pipe(
    Component.provide(
      Layer.mergeAll(
        GetStrength.layer,
        GetSettings.layer,
        DeleteSession.layer,
        GetCatalog.toLayer(() => setup.catalog ?? Effect.succeed(CATALOG))
      )
    )
  )
  const layer = Layer.mergeAll(
    apiOf({
      Settings: () => Effect.succeed({ theme: 'classic', features: setup.features ?? [] }),
      Strength: ({ variant }) => {
        asked.variants.push(variant)
        return setup.strength?.(variant) ?? Effect.sync(() => viewOf(variant, { logged }))
      },
      StrengthDelete: ({ time }) => {
        asked.removed.push(time)
        return (setup.remove ?? Effect.void).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              logged = Arr.filter(logged, (session) => session.time !== time)
            })
          )
        )
      },
    }),
    Layer.succeed(Device, {
      ...Device.defaultValue(),
      confirm: (question) =>
        Effect.sync(() => {
          asked.questions.push(question)
          return setup.confirm ?? true
        }),
    })
  ).pipe(Layer.provideMerge(TestHost.layer()))
  const route = AppRoute.Strength({ search: { variant: setup.variant ?? 'gym' } })
  return {
    asked,
    Page,
    layer,
    route,
    play: HtmlPlay.make(Page, { route }).pipe(over(layer)),
  }
}

// The elements `outer` matches that hold a match of `inner`
const holding = (outer: Locator.Locator, inner: Locator.Locator) =>
  Locator.make('an element holding another', (root) =>
    Arr.filter(Locator.all(root, outer), (node) => Locator.all(node, inner).length > 0)
  )

const card = (title: string) => holding(Locator.className('card'), Locator.text(title))
const section = (title: string) => holding(Locator.tag('section'), Locator.text(title))
const link = (name: string | RegExp) => HtmlLocator.role('link', { name })

const removeButton = (day: string) =>
  HtmlLocator.role('button', { name: `Supprimer la séance du ${day}` })

describe('StrengthPage', () => {
  test.effect('shows a loading line until the server answers', () =>
    Effect.gen(function* () {
      const play = yield* pageOf({ strength: () => Effect.never }).play
      assert.strictEqual(play.root.head().title, 'Renfo')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Renfo' })).toExist()
      yield* play.expect(Locator.text('Chargement…')).toExist()
      yield* play.expect(Locator.className('sub')).toBeAbsent()
    })
  )

  test.effect('says so when the server refuses', () =>
    Effect.gen(function* () {
      const play = yield* pageOf({
        strength: () =>
          Effect.fail(new Refused({ status: 500, message: 'The server could not answer.' })),
      }).play
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('Le renfo ne se charge pas.')
    })
  )

  test.effect('shows the phase, the next session with its starts, and the weeks placed', () =>
    Effect.gen(function* () {
      const { asked, play: mounting } = pageOf()
      const play = yield* mounting
      assert.deepStrictEqual(asked.variants, ['gym'])
      yield* play
        .expect(Locator.className('sub').pipe(Locator.inside(Locator.className('heading'))))
        .toHaveText(/^Bloc marathon de Paris · du lun\. 7 déc\. au sam\. 20 mars · Plus lourd/u)
      const next = card('Prochaine séance')
      yield* play.expect(Locator.inside(next, Locator.text('Mieux à la salle'))).toExist()
      // The better place first and filled, the other framed
      yield* play
        .expect(Locator.inside(next, link('▶ À la salle')))
        .toHaveAttributes({ href: '/renfo/seance', class: 'cta' })
      yield* play
        .expect(Locator.inside(next, link('▶ À la maison')))
        .toHaveAttributes({ href: '/renfo/seance?variant=maison', class: 'cta quiet' })
      yield* play
        .expect(Locator.inside(next, Locator.text('Proposée, pas encore sur la montre')))
        .toExist()
      // No session done yet: how one is followed
      yield* play.expect(Locator.inside(next, Locator.text('Ici : « Commencer »'))).toExist()
      yield* play
        .expect(Locator.inside(card('Cette semaine'), Locator.text('0 faite sur 2')))
        .toExist()
      yield* play
        .expect(Locator.inside(card('Semaine prochaine'), Locator.tag('li')))
        .toHaveCount(2)
    })
  )

  test.effect('asks for the place of the URL, and links to the other one', () =>
    Effect.gen(function* () {
      const { asked, play: mounting } = pageOf({ variant: 'maison' })
      const play = yield* mounting
      assert.deepStrictEqual(asked.variants, ['maison'])
      const places = HtmlLocator.role('navigation', { name: 'Lieu' })
      yield* play
        .expect(Locator.inside(places, link('Salle')))
        .toHaveAttributes({ href: '/renfo', 'aria-current': false, class: false })
      yield* play
        .expect(Locator.inside(places, link('Maison')))
        .toHaveAttributes({ href: '/renfo?variant=maison', 'aria-current': 'page', class: 'on' })
      yield* play
        .expect(Locator.text('Le tableau montre la version maison (bascule en haut de la page).'))
        .toHaveCount(2)
    })
  )

  test.effect('lists the home sessions, each with its start in the player', () =>
    Effect.gen(function* () {
      const play = yield* pageOf().play
      const home = section('À la maison, sans matériel')
      const [first] = homeViews([], PROGRAM.pain_rule.threshold)
      assert.isDefined(first)
      yield* play
        .expect(Locator.inside(home, Locator.className('renfo-home')))
        .toHaveCount(homeViews([], PROGRAM.pain_rule.threshold).length)
      yield* play
        .expect(Locator.inside(card(first.name), link('▶ Commencer')))
        .toHaveAttribute('href', `/renfo/seance?source=home&id=${first.id}&variant=maison`)
    })
  )

  test.effect('names the exercises the pain rule regresses, next to the pains that flag them', () =>
    Effect.gen(function* () {
      const pains = [{ ...KNEE_PAIN, label: LABELS.rectus_femoris_r }]
      const play = yield* pageOf({
        strength: (variant) => Effect.succeed(viewOf(variant, { pains })),
      }).play
      const flags = card('Exercices à régresser')
      yield* play
        .expect(holding(Locator.inside(flags, Locator.tag('li')), Locator.text('Fente bulgare')))
        .toHaveText(/^Fente bulgare charge droit fémoral, côté droit \(4\/10 le mar\. 8 déc\.\)→ /u)
      yield* play
        .expect(Locator.inside(card('Douleurs, 14 jours'), Locator.className('renfo-warn')))
        .toHaveText('4/10')
      yield* play.expect(link(/Carte du corps/u)).toBeAbsent()
    })
  )

  test.effect('offers the body map for the pains only while that part is on', () =>
    Effect.gen(function* () {
      const off = yield* pageOf().play
      yield* off
        .expect(Locator.inside(card('Douleurs, 14 jours'), Locator.className('note')))
        .toHaveText('Aucune douleur épinglée.')
      yield* off.expect(link(/Carte du corps/u)).toBeAbsent()
      const on = yield* pageOf({ features: ['strength', 'body'] }).play
      yield* on.expect(link('Carte du corps →')).toHaveAttribute('href', '/body')
    })
  )

  test.effect('draws what the week works on the model, once the catalog is read', () =>
    Effect.gen(function* () {
      const play = yield* pageOf().play
      const stage = Locator.className('renfo-stage')
      yield* play.expect(stage).toHaveAttribute('aria-label', 'Modèle 3D')
      // The scene's own line until its mount says the model is in (the test host runs no mount)
      yield* play.expect(Locator.inside(stage, Locator.text('Chargement de la vue 3D…'))).toExist()
      yield* play.mounted(AttachBodyScene, BodySceneMessage.LoadedScene())
      yield* play.expect(Locator.inside(stage, Locator.className('body-stage-note'))).toBeAbsent()
      yield* play
        .expect(Locator.inside(card('En principal'), Locator.text('droit fémoral')))
        .toExist()
    })
  )

  test.effect('says when the server has no anatomy model, and while it reads it', () =>
    Effect.gen(function* () {
      const absent = yield* pageOf({ catalog: Effect.succeed(null) }).play
      yield* absent
        .expect(Locator.className('body-stage-note'))
        .toHaveText('Modèle anatomique absent : la liste à côté dit tout.')
      const reading = yield* pageOf({ catalog: Effect.never }).play
      yield* reading
        .expect(Locator.className('body-stage-note'))
        .toHaveText('Chargement du modèle…')
    })
  )

  test.effect('says so when no session is recorded yet', () =>
    Effect.gen(function* () {
      const play = yield* pageOf().play
      const empty = Locator.className('renfo-empty')
      yield* play.expect(Locator.inside(empty, Locator.className('hero'))).toHaveText('0')
      yield* play
        .expect(Locator.inside(empty, Locator.text('Aucune séance de renfo enregistrée.')))
        .toExist()
      yield* play.expect(Locator.inside(empty, Locator.text('Prochaine : '))).toExist()
      yield* play.expect(Locator.text('Carnet', { exact: true })).toBeAbsent()
    })
  )

  test.effect('shows the weeks, the last session and each exercise’s progression', () =>
    Effect.gen(function* () {
      const play = yield* pageOf({
        strength: (variant) => Effect.succeed(viewOf(variant, { history: HISTORY })),
      }).play
      const chart = (name: string) => HtmlLocator.role('img', { name: new RegExp(`^${name}`, 'u') })
      yield* play.expect(chart('Séances par semaine, objectif 2')).toExist()
      yield* play
        .expect(Locator.inside(card('Cette semaine'), Locator.text('1 faite sur 2')))
        .toExist()
      const last = card('Dernière séance · mardi 8 décembre')
      yield* play
        .expect(Locator.inside(last, Locator.text('Renfo A - mar 08/12 - Lourd et lent · 42 min')))
        .toExist()
      yield* play
        .expect(Locator.inside(last, HtmlLocator.role('row', { name: /^Fente bulgare/u })))
        .toHaveText('Fente bulgare10 × 12 kg · 10 × 12,5 kg')
      yield* play
        .expect(Locator.inside(last, HtmlLocator.role('row', { name: /^Gainage/u })))
        .toHaveText('Gainage30 s')
      // The estimated 1RM where there is a load, else the seconds held
      yield* play.expect(chart('Fente bulgare \\(kg \\(1RM estimé\\)\\)')).toExist()
      yield* play.expect(chart('Gainage latéral \\(s tenues\\)')).toExist()
      yield* play.expect(Locator.className('renfo-empty')).toBeAbsent()
    })
  )

  test.effect('lists the programme of the phase, with the watch’s name of each exercise', () =>
    Effect.gen(function* () {
      const play = yield* pageOf().play
      yield* play
        .expect(link('Tous les exercices, montrés en animation →'))
        .toHaveAttribute('href', '/renfo/exercices')
      yield* play
        .expect(link('La bibliothèque, par muscle et par matériel →'))
        .toHaveAttribute('href', '/renfo/bibliotheque')
      yield* play
        .expect(Locator.text('Le programme par défaut du 24/11/2026', { exact: false }))
        .toHaveText(/Doses de la phase « Bloc marathon de Paris »\.$/u)
      yield* play.expect(Locator.className('renfo-session')).toHaveCount(2)
      const session = card('Séance A · Lourd et lent')
      yield* play.expect(Locator.inside(session, HtmlLocator.role('columnheader'))).toHaveCount(6)
      yield* play
        .expect(Locator.inside(session, HtmlLocator.role('row', { name: /^Fente bulgare/u })))
        .toHaveText(/droit fémoral/u)
      yield* play.expect(Locator.inside(session, link('▶ À la salle'))).toExist()
      yield* play.expect(Locator.className('renfo-evidence')).toExist()
    })
  )

  test.effect('removes a logbook session once the user confirms, and reads the page again', () =>
    Effect.gen(function* () {
      const { asked, play: mounting } = pageOf({ logged: LOGGED })
      const play = yield* mounting
      const logbook = card('Carnet')
      yield* play.expect(Locator.inside(logbook, Locator.className('row'))).toHaveCount(2)
      yield* play
        .expect(Locator.inside(logbook, Locator.text('41 min · 720 kg soulevés')))
        .toExist()
      yield* play.click(removeButton('mar. 8 déc.'))
      assert.deepStrictEqual(asked.questions, ['Supprimer cette séance du carnet ?'])
      assert.deepStrictEqual(asked.removed, ['2026-12-08T18:00:00.000Z'])
      // The strength queries read again: the session is gone
      assert.deepStrictEqual(asked.variants, ['gym', 'gym'])
      yield* play.expect(removeButton('mar. 8 déc.')).toBeAbsent()
      yield* play.expect(removeButton('sam. 5 déc.')).toBeDisabled(false)
      yield* play.expect(HtmlLocator.role('alert')).toBeAbsent()
    })
  )

  test.effect('keeps the session when the user says no', () =>
    Effect.gen(function* () {
      const { asked, play: mounting } = pageOf({ logged: LOGGED, confirm: false })
      const play = yield* mounting
      yield* play.click(removeButton('mar. 8 déc.'))
      assert.deepStrictEqual(asked.questions, ['Supprimer cette séance du carnet ?'])
      assert.deepStrictEqual(asked.removed, [])
      yield* play.expect(removeButton('mar. 8 déc.')).toBeDisabled(false)
    })
  )

  test.effect('holds the button while the session is being removed', () =>
    Effect.gen(function* () {
      const play = yield* pageOf({ logged: LOGGED, remove: Effect.never }).play
      yield* play.click(removeButton('mar. 8 déc.'))
      yield* play.expect(removeButton('mar. 8 déc.')).toBeDisabled()
      yield* play.expect(removeButton('sam. 5 déc.')).toBeDisabled(false)
    })
  )

  test.effect('says so when the session could not be removed', () =>
    Effect.gen(function* () {
      const { asked, play: mounting } = pageOf({
        logged: LOGGED,
        remove: Effect.fail(new Refused({ status: 500, message: 'The server could not answer.' })),
      })
      const play = yield* mounting
      yield* play.click(removeButton('mar. 8 déc.'))
      assert.deepStrictEqual(asked.removed, ['2026-12-08T18:00:00.000Z'])
      yield* play
        .expect(HtmlLocator.role('alert'))
        .toHaveText('La séance n’a pas été supprimée, réessaie.')
      yield* play.expect(removeButton('mar. 8 déc.')).toBeDisabled(false)
    })
  )

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const { Page, layer, route } = pageOf({ logged: LOGGED, catalog: Effect.never })
      const result = yield* ssr(Page, { route }).pipe(over(layer))
      assert.include(result.html, 'Bloc marathon de Paris')
      assert.include(result.html, 'Séance A · Lourd et lent')
      // The catalog is the browser's: the server renders its loading line
      assert.include(result.html, 'Chargement du modèle…')
    })
  )
})
