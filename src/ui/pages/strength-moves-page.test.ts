// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr } from 'effect'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { Feature } from '../../features.ts'
import { moveLibrary } from '../../strength/library.ts'
import type { LibraryQuery } from '../../strength/library.ts'
import { App } from '../app.ts'
import { AppRoute } from '../routes.ts'
import { deviceOf } from '../strength/testing.ts'
import { apiOf } from '../testing.ts'

import { StrengthMovesPage } from './strength-moves-page.ts'

// The /renfo/bibliotheque page in the app on a test host, over the library itself (the data the
// app ships): its search is the address, which a test's router moves as the browser's does

const PATH = '/renfo/bibliotheque'

const appAt = (
  url: string,
  options: {
    readonly features?: ReadonlyArray<Feature>
    readonly asked?: Array<LibraryQuery>
    readonly answer?: Parameters<typeof apiOf>[0]['StrengthMoves']
  } = {}
) => {
  const { features = ['strength'], asked = [], answer } = options
  return Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    deviceOf().layer,
    apiOf({
      Settings: () => Effect.succeed({ theme: 'paper' as const, features }),
      StrengthMoves:
        answer ??
        ((query) =>
          Effect.sync(() => {
            asked.push(query)
            return moveLibrary(query)
          })),
    })
  ).pipe(Layer.provideMerge(TestHost.layer()))
}
const open = HtmlPlay.make(App, Router.props(AppRoute))

const name = HtmlLocator.label('Nom')
// A select's label holds its options' words too
const muscle = HtmlLocator.role('combobox', { name: /^Muscle/u })
const equipment = HtmlLocator.role('combobox', { name: /^Matériel/u })
const status = HtmlLocator.role('status')
const index = HtmlLocator.role('navigation', { name: 'Muscles' })
const link = (label: string | RegExp) => HtmlLocator.role('link', { name: label })
const rows = Locator.inside(Locator.className('library-moves'), Locator.tag('li'))
// An exercise's row, by its title
const row = (title: string) =>
  Locator.make(`the row of ${title}`, (root) =>
    Arr.filter(rows.all(root), (node) =>
      Arr.some(Locator.tag('h2').all(node), (heading) => Locator.textOf(heading) === title)
    )
  )
const option = (label: string) => HtmlLocator.role('option', { name: label })
const demonstration = (title: string) =>
  HtmlLocator.role('button', { name: `Voir la démonstration : ${title}` })

// Types into the name's field, which nothing listens to: the search reads it
const fill = (
  play: { readonly root: { readonly get: (locator: Locator.Locator) => TestHost.TestNode } },
  value: string
) =>
  Effect.sync(() => {
    const field = play.root.get(name)
    assert(field._tag === 'Element')
    field.props['value'] = value
  })

describe('StrengthMovesPage', () => {
  test.effect('opens on an index of the muscles, nothing listed until something is asked', () =>
    Effect.gen(function* () {
      const play = yield* open
      assert.strictEqual(play.root.head().title, 'Bibliothèque · Health')
      yield* play.expect(link('← Renfo')).toHaveAttribute('href', '/renfo')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Bibliothèque', level: 1 })).toExist()
      yield* play
        .expect(Locator.className('sub'))
        .toHaveText(
          '697 exercices : comment les faire, les muscles qu’ils travaillent, le matériel qu’ils demandent.'
        )
      yield* play
        .expect(Locator.inside(index, link('Fessiers 153')))
        .toHaveAttribute('href', `${PATH}?muscle=glutes`)
      yield* play
        .expect(link('Les 124 exercices à faire à la maison, avec une chaise →'))
        .toHaveAttribute('href', `${PATH}?equipment=maison`)
      yield* play.expect(status).toBeAbsent()
      yield* play.expect(rows).toBeAbsent()
    }).pipe(over(appAt(PATH)))
  )

  test.effect('lists what the address asks: how each is done, what it works and needs', () => {
    const asked: Array<LibraryQuery> = []
    return Effect.gen(function* () {
      const play = yield* open
      assert.deepStrictEqual(asked, [{ muscle: 'calves', equipment: 'maison', text: null }])
      yield* play.expect(muscle).toHaveValue('calves')
      yield* play.expect(equipment).toHaveValue('maison')
      yield* play.expect(index).toBeAbsent()
      yield* play.expect(status).toHaveText('11 exercices · Tout effacer')
      yield* play.expect(rows).toHaveCount(11)
      yield* play
        .expect(Locator.inside(row('Sauts pogo'), Locator.className('muted')))
        .toHaveText('Mollets · aussi Quadriceps · Poids du corps · Débutant')
      yield* play
        .expect(row('Rotation de cheville en position assise'))
        .toHaveText(
          'Rotation de cheville en position assiseAssis, tracez des cercles lents avec un pied. Gardez le tibia immobile et l’autre pied au sol.Mollets, Tibial antérieur · Poids du corps, Chaise · DébutantVoir la vidéo chez MoveKit ↗'
        )
    }).pipe(over(appAt(`${PATH}?muscle=calves&equipment=maison`, { asked })))
  })

  test.effect('shows a movement the app has, and links every exercise to its video’s page', () =>
    Effect.gen(function* () {
      const play = yield* open
      // Garmin's animation of the same movement, then the studio mannequin's, then neither
      yield* play
        .expect(Locator.inside(demonstration('Corde à sauter'), Locator.tag('img')))
        .toHaveAttribute('src', '/demo/CARDIO/JUMP_ROPE/0.jpg')
      yield* play.expect(demonstration('Sauts pogo')).toExist()
      yield* play.expect(HtmlLocator.role('button', { name: /^Voir la/u })).toHaveCount(2)

      yield* play.expect(link(/^Voir la vidéo chez MoveKit : /u)).toHaveCount(11)
      yield* play.expect(link('Voir la vidéo chez MoveKit : Sauts pogo')).toHaveAttributes({
        href: 'https://movekit.com/exercises/pogo-hops',
        target: '_blank',
        rel: 'noopener noreferrer',
      })
    }).pipe(over(appAt(`${PATH}?muscle=calves&equipment=maison`)))
  )

  test.effect('writes each search in the address, a step the browser’s Back undoes', () => {
    const asked: Array<LibraryQuery> = []
    return Effect.gen(function* () {
      const play = yield* open
      const router = yield* Router.Router
      const address = () => router.location().url

      yield* play.change(muscle, 'calves')
      assert.strictEqual(address(), `${PATH}?muscle=calves`)
      yield* play.expect(muscle).toHaveValue('calves')

      // What is typed waits for the search, whatever the filters do
      yield* fill(play, '  Pogo ')
      yield* play.change(equipment, 'maison')
      assert.strictEqual(address(), `${PATH}?muscle=calves&equipment=maison`)
      yield* play.expect(name).toHaveValue('  Pogo ')
      yield* play.submit(name)
      assert.strictEqual(address(), `${PATH}?muscle=calves&equipment=maison&q=Pogo`)
      yield* play.expect(name).toHaveValue('Pogo')
      yield* play.expect(status).toHaveText('1 exercice · Tout effacer')

      // A filter back on all, and an emptied name, are no longer asked
      yield* play.change(muscle, '')
      assert.strictEqual(address(), `${PATH}?equipment=maison&q=Pogo`)
      yield* fill(play, '   ')
      yield* play.submit(name)
      assert.strictEqual(address(), `${PATH}?equipment=maison`)

      yield* router.back
      assert.strictEqual(address(), `${PATH}?equipment=maison&q=Pogo`)
      yield* play.expect(name).toHaveValue('Pogo')
      yield* play.expect(status).toHaveText('1 exercice · Tout effacer')

      yield* play.expect(link('Tout effacer')).toHaveAttribute('href', PATH)
      yield* router.navigate(PATH)
      yield* play.expect(name).toHaveValue('')
      yield* play.expect(equipment).toHaveValue('')
      yield* play.expect(index).toExist()
      assert.deepStrictEqual(asked.at(0), { muscle: null, equipment: null, text: null })
    }).pipe(over(appAt(PATH, { asked })))
  })

  test.effect('drops from the address what is not a search, blank or of another shape', () => {
    const asked: Array<LibraryQuery> = []
    return Effect.gen(function* () {
      const play = yield* open
      assert.deepStrictEqual(asked, [{ muscle: null, equipment: null, text: 'pompe' }])
      yield* play.expect(name).toHaveValue('pompe')
    }).pipe(over(appAt(`${PATH}?muscle=&equipment=%3Cb%3E&q=%20pompe%20`, { asked })))
  })

  test.effect(
    'counts each choice, and offers none that would find nothing but the chosen one',
    () =>
      Effect.gen(function* () {
        const play = yield* open
        yield* play.expect(status).toHaveText('Aucun exercice pour ces choix. · Tout effacer')
        yield* play.expect(rows).toBeAbsent()
        yield* play.expect(option('Tous les muscles')).toBeDisabled(false)
        yield* play.expect(option('Cou (0)')).toBeDisabled(false)
        yield* play.expect(option('Tibial antérieur (0)')).toBeDisabled()
        yield* play.expect(option('Barre (0)')).toBeDisabled(false)
        yield* play.expect(option('Kettlebell (0)')).toBeDisabled()
        yield* play.expect(option('À la maison, avec une chaise (2)')).toBeDisabled(false)
      }).pipe(over(appAt(`${PATH}?muscle=neck&equipment=barbell`)))
  )

  test.effect('lists the first 200 of a wide search, and says so', () =>
    Effect.gen(function* () {
      const play = yield* open
      yield* play.expect(status).toHaveText('697 exercices, les 200 premiers ici · Tout effacer')
      yield* play.expect(rows).toHaveCount(200)
    }).pipe(over(appAt(`${PATH}?q=e`)))
  )

  test.effect('credits MoveKit, its licence and what was changed', () =>
    Effect.gen(function* () {
      const play = yield* open
      yield* play
        .expect(Locator.text('Données : '))
        .toHaveText('Données : MoveKit, CC BY 4.0, abrégées. Les vidéos restent sur leur site.')
      yield* play.expect(link('MoveKit')).toHaveAttribute('href', 'https://movekit.com')
      yield* play
        .expect(link('CC BY 4.0'))
        .toHaveAttribute('href', 'https://creativecommons.org/licenses/by/4.0/deed.fr')
    }).pipe(over(appAt(PATH)))
  )

  test.effect('is a page of the strength part, its tab lit', () =>
    Effect.gen(function* () {
      const play = yield* open
      yield* play.expect(link('Renfo')).toHaveAttribute('aria-current', 'page')
    }).pipe(over(appAt(PATH)))
  )

  test.effect('is not found while the strength part is off', () =>
    Effect.gen(function* () {
      const play = yield* open
      yield* play.expect(HtmlLocator.role('heading', { name: 'Page introuvable' })).toExist()
    }).pipe(over(appAt(PATH, { features: [] })))
  )

  test.effect('waits for the library', () =>
    Effect.gen(function* () {
      const play = yield* open
      yield* play.expect(Locator.text('Chargement…')).toExist()
      yield* play.expect(name).toBeAbsent()
    }).pipe(over(appAt(PATH, { answer: () => Effect.never })))
  )

  test.effect('says so when the library does not load', () =>
    Effect.gen(function* () {
      const play = yield* open
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('La bibliothèque ne se charge pas.')
      yield* play.expect(name).toBeAbsent()
    }).pipe(
      over(
        appAt(PATH, {
          answer: () => Effect.fail(new Refused({ status: 500, message: 'Illisible.' })),
        })
      )
    )
  )

  test.effect(
    'hydrates the search the server rendered, no video nor still of MoveKit’s in it',
    () =>
      Effect.gen(function* () {
        const result = yield* ssr(StrengthMovesPage, {
          route: AppRoute.StrengthMoves({ search: { muscle: 'calves', q: 'pogo' } }),
        })
        assert.include(result.html, 'Sauts pogo')
        assert.include(result.html, 'value="pogo"')
        assert.match(result.html, /<option value="calves" selected/u)
        assert.notMatch(result.html, /previews\.movekit|\.webp|movekit\.com[^"]*\.mp4/u)
      }).pipe(over(appAt(PATH)))
  )
})
