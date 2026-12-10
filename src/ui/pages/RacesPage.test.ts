// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { Refused } from '../../api/rpcs.ts'
import type { RacesView } from '../../api/views.ts'
import { SlugSchema } from '../../races/slug.ts'
import { AppRoute } from '../routes.ts'
import { apiOf } from '../testing.ts'

import { RacesPage } from './RacesPage.ts'

// The races' list on a test host: its states, its rows, and the upload's plain form

const RACES: RacesView = [
  {
    _tag: 'Race',
    slug: SlugSchema.make('trail-des-cretes-2027'),
    name: 'Trail des Crêtes',
    date: '2027-03-21',
    km: 42.34,
    d_plus: 2150,
    d_minus: 2090,
    km_effort: 63.84,
    planned: true,
    predicted_s: 19_500,
  },
  {
    _tag: 'Race',
    slug: SlugSchema.make('dix-km-du-parc-2027'),
    name: '10 km du parc',
    date: '2027-05-09',
    km: 10,
    d_plus: 40,
    d_minus: 40,
    km_effort: 10.4,
    planned: false,
    predicted_s: null,
  },
  { _tag: 'Broken', slug: SlugSchema.make('casse-2027'), problem: 'facts.json illisible' },
]

const hostOf = (races: Effect.Effect<RacesView, Refused>) =>
  apiOf({ Races: () => races }).pipe(Layer.provideMerge(TestHost.layer()))

const listed = hostOf(Effect.succeed(RACES))

const form = Locator.tag('form')
const field = (name: string) => Locator.attr('name', name).pipe(Locator.inside(form))
const rows = HtmlLocator.role('row')
const row = (name: RegExp) => HtmlLocator.role('row', { name })
const cells = (name: RegExp) => Locator.tag('td').pipe(Locator.inside(row(name)))
const alert = HtmlLocator.role('alert')

describe('RacesPage', () => {
  it.effect('shows the loading line until the races arrive, the form already there', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, { route: AppRoute.Races() })
      assert.strictEqual(play.root.head().title, 'Préparateur de course')
      yield* play.expect(Locator.text('Chargement…')).toHaveAttribute('class', 'muted')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Objectifs' })).toExist()
      yield* play.expect(Locator.className('hud-kicker')).toHaveText('Préparateur de course')
      yield* play.expect(form).toExist()
      yield* play.expect(alert).toBeAbsent()
    }).pipe(Effect.provide(hostOf(Effect.never)))
  )

  it.effect('says so when the races do not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, { route: AppRoute.Races() })
      yield* play.expect(alert).toHaveText('Les courses ne se chargent pas.')
      yield* play.expect(form).toExist()
    }).pipe(Effect.provide(hostOf(Effect.fail(new Refused({ status: 500, message: 'boom' })))))
  )

  it.effect('invites to drop a GPX when there is no race yet', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, { route: AppRoute.Races() })
      yield* play.expect(Locator.text('Pas encore de course : dépose un GPX ci-dessous.')).toExist()
      yield* play.expect(HtmlLocator.role('table')).toBeAbsent()
    }).pipe(Effect.provide(hostOf(Effect.succeed([]))))
  )

  it.effect('lists the races, each under a link to its page', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, { route: AppRoute.Races() })
      yield* play.expect(HtmlLocator.role('table')).toHaveAttribute('class', 'hud-table')
      yield* play.expect(rows).toHaveCount(4)
      yield* play
        .expect(Locator.tag('thead'))
        .toHaveText('CourseDateDistanceD+ / D−km-effortPrévisionPlan')
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Trail des Crêtes' }))
        .toHaveAttribute('href', '/races/trail-des-cretes-2027')
      yield* play
        .expect(row(/^Trail des Crêtes/u))
        .toHaveText('Trail des Crêtesdimanche 21 mars 202742,3 km2 150 / 2 090 m63,85:25:00écrit')
      // Not planned, and without a run to predict from
      yield* play
        .expect(row(/^10 km du parc/u))
        .toHaveText('10 km du parcdimanche 9 mai 202710 km40 / 40 m10,4––')
      yield* play.expect(cells(/^Trail des Crêtes/u)).toHaveCount(7)
    }).pipe(Effect.provide(listed))
  )

  it.effect('shows a race whose files do not read, with what is wrong', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, { route: AppRoute.Races() })
      yield* play.expect(row(/^casse-2027/u)).toHaveText('casse-2027facts.json illisible')
      yield* play.expect(cells(/^casse-2027/u)).toHaveCount(2)
      yield* play
        .expect(Locator.text('facts.json illisible'))
        .toHaveAttributes({ colspan: '6', class: 'error' })
      yield* play.expect(HtmlLocator.role('link', { name: 'casse-2027' })).toBeAbsent()
    }).pipe(Effect.provide(listed))
  )

  it.effect('posts the new race’s GPX as a plain multipart form', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, { route: AppRoute.Races() })
      yield* play.expect(form).toHaveAttributes({
        method: 'post',
        action: '/races',
        enctype: 'multipart/form-data',
        class: 'stack',
      })
      yield* play.expect(HtmlLocator.role('textbox', { name: 'Nom' })).toHaveAttributes({
        name: 'name',
        required: '',
        maxlength: '120',
        placeholder: 'Trail des Aiguilles Rouges',
      })
      yield* play.expect(field('date')).toHaveAttributes({ type: 'date', required: '' })
      yield* play.expect(field('start_time')).toHaveAttributes({ type: 'time', required: false })
      yield* play.expect(field('gpx')).toHaveAttributes({
        type: 'file',
        accept: '.gpx,application/gpx+xml,application/xml',
        required: '',
      })
      yield* play.expect(Locator.tag('label').pipe(Locator.inside(form))).toHaveCount(4)
      yield* play
        .expect(Locator.text('Fichier GPX (20 Mo au plus)').pipe(Locator.inside(form)))
        .toExist()
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Ajouter' }))
        .toHaveAttributes({ type: 'submit', class: 'primary' })
      yield* play.expect(alert).toBeAbsent()
    }).pipe(Effect.provide(listed))
  )

  const refusals = [
    ['size', 'Fichier trop gros : 20 Mo au plus.'],
    [
      'fields',
      'Il faut un nom (avec au moins une lettre ou un chiffre), une date et un fichier GPX.',
    ],
    ['gpx', 'Ce fichier n’est pas un GPX lisible.'],
    ['exists', 'Une course de ce nom cette année existe déjà.'],
    ['file', 'La course n’a pas pu être enregistrée sur le disque.'],
    [
      'terrain',
      'Le GPX n’a pas d’altitudes et les tuiles d’élévation n’ont pas répondu : réessaie.',
    ],
  ] as const

  for (const [error, message] of refusals) {
    it.effect(`says what the upload was refused for: ${error}`, () =>
      Effect.gen(function* () {
        const play = yield* HtmlPlay.make(RacesPage, {
          route: AppRoute.Races({ search: { error } }),
        })
        yield* play.expect(alert).toHaveText(message)
        yield* play.expect(alert.pipe(Locator.inside(form))).toHaveAttribute('class', 'error')
      }).pipe(Effect.provide(listed))
    )
  }

  it.effect('adds the server’s detail to the refusal', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, {
        route: AppRoute.Races({ search: { error: 'gpx', detail: 'aucun point de trace' } }),
      })
      yield* play
        .expect(alert)
        .toHaveText('Ce fichier n’est pas un GPX lisible. (aucun point de trace)')
    }).pipe(Effect.provide(listed))
  )

  it.effect('says nothing for a refusal it does not know', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(RacesPage, {
        route: AppRoute.Races({ search: { error: 'autre', detail: 'x' } }),
      })
      yield* play.expect(alert).toBeAbsent()
    }).pipe(Effect.provide(listed))
  )

  it.effect('renders on the server with its races and its form', () =>
    Effect.gen(function* () {
      const result = yield* ssr(RacesPage, {
        route: AppRoute.Races({ search: { error: 'size' } }),
      })
      assert.include(result.html, 'Trail des Crêtes')
      assert.include(result.html, 'enctype="multipart/form-data"')
      assert.include(result.html, 'Fichier trop gros : 20 Mo au plus.')
    }).pipe(Effect.provide(listed))
  )
})
