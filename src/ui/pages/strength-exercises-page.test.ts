// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Array as Arr, String as Str } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { LibraryEntry } from '../../strength/strength.ts'
import { LoadEngine, ShowMove } from '../strength/move-3d.ts'
import { deviceOf } from '../strength/testing.ts'
import { apiOf } from '../testing.ts'

import { StrengthExercisesPage } from './strength-exercises-page.ts'

// The /renfo/exercices page on a test host, over a made-up library

const KEY = 'BENCH_PRESS/DUMBBELL_BENCH_PRESS'

const press: LibraryEntry = {
  id: 'press',
  name: 'Développé couché',
  cue: 'Les omoplates serrées.',
  where: ['Séance A', 'Séance B (maison)'],
  demo: { key: KEY, move: null, note: null, search: '' },
  video: null,
}
const squat: LibraryEntry = {
  id: 'squat',
  name: 'Chaise au mur',
  cue: 'Les cuisses parallèles au sol.',
  where: ['Séance maison'],
  demo: { key: null, move: 'wall_sit', note: 'Dos collé au mur.', search: '' },
  video: 'https://movekit.com/exercises/wall-sit',
}
const stretch: LibraryEntry = {
  id: 'stretch',
  name: 'Étirement du mollet',
  cue: 'Le talon au sol.',
  where: ['Étirements'],
  demo: { key: null, move: null, note: null, search: 'étirement mollet mur' },
  video: null,
}
const walk: LibraryEntry = {
  id: 'walk',
  name: 'Marche',
  cue: 'Deux minutes.',
  where: ['Échauffement'],
  demo: null,
  video: null,
}
const LIBRARY = [press, squat, stretch, walk]

const hostOf = (calls: Parameters<typeof apiOf>[0], device = deviceOf()) =>
  Layer.mergeAll(apiOf(calls), device.layer).pipe(Layer.provideMerge(TestHost.layer()))

const cards = Locator.className('exercise')
// An exercise's card, which opens on its name
const card = (name: string) =>
  Locator.make(`the card of ${name}`, (root) =>
    Arr.filter(cards.all(root), (node) => Str.startsWith(Locator.textOf(node), name))
  )
const start = (name: string) =>
  HtmlLocator.role('button', { name: `Voir la démonstration : ${name}` })
const figure = (still: boolean) =>
  ShowMove({ id: 'wall_sit', still, playing: !still, slow: false, view: 0 })

describe('StrengthExercisesPage', () => {
  test.effect('lists every exercise, each with how it is shown done', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthExercisesPage, {})
      assert.strictEqual(play.root.head().title, 'Exercices')
      yield* play.expect(Locator.tag('main')).toHaveAttribute('class', 'exercises-page')
      yield* play
        .expect(HtmlLocator.role('link', { name: '← Renfo' }))
        .toHaveAttribute('href', '/renfo')
      yield* play.expect(HtmlLocator.role('heading', { name: 'Exercices', level: 1 })).toExist()
      yield* play
        .expect(Locator.className('sub'))
        .toHaveText(
          'Tous les exercices des séances en 3D : l’animation Garmin quand elle existe, sinon notre mannequin 3D de studio (glisse pour tourner autour, 5 angles, ralenti 0,5×).'
        )
      yield* play.expect(Locator.className('grid')).toHaveAttribute('class', 'grid cols-3')
      yield* play.expect(cards).toHaveCount(4)
      yield* play.expect(HtmlLocator.role('heading', { level: 2 })).toHaveCount(4)

      // Garmin's animation: its still until tapped
      yield* play.expect(card('Développé couché')).toHaveAttribute('class', 'card exercise')
      yield* play
        .expect(card('Développé couché'))
        .toHaveText('Développé couché▶Les omoplates serrées.Séance A · Séance B (maison)')
      yield* play
        .expect(Locator.inside(start('Développé couché'), Locator.tag('img')))
        .toHaveAttribute('src', `/demo/${KEY}/0.jpg`)
      yield* play.expect(Locator.tag('video')).toBeAbsent()

      // The studio mannequin, still
      yield* play.expect(start('Chaise au mur')).toExist()

      // A video search, and nothing at all
      yield* play
        .expect(Locator.inside(card('Étirement du mollet'), HtmlLocator.role('link')))
        .toHaveAttribute(
          'href',
          'https://www.youtube.com/results?search_query=%C3%A9tirement%20mollet%20mur'
        )
      yield* play.expect(card('Marche')).toHaveText('MarcheDeux minutes.Échauffement')
    }).pipe(over(hostOf({ StrengthLibrary: () => Effect.succeed(LIBRARY) })))
  )

  test.effect('links to the exercise library, and to an exercise’s own video when it has one', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthExercisesPage, {})
      yield* play
        .expect(
          HtmlLocator.role('link', {
            name: 'Chercher un autre exercice, par muscle ou par matériel →',
          })
        )
        .toHaveAttribute('href', '/renfo/bibliotheque')
      // The mannequin's, not Garmin's own animation of the exercise
      yield* play
        .expect(HtmlLocator.role('link', { name: /^Voir la vidéo chez MoveKit/u }))
        .toHaveCount(1)
      yield* play
        .expect(Locator.inside(card('Chaise au mur'), HtmlLocator.role('link')))
        .toHaveAttributes({
          href: 'https://movekit.com/exercises/wall-sit',
          target: '_blank',
          rel: 'noopener noreferrer',
          'aria-label': 'Voir la vidéo chez MoveKit : Chaise au mur',
        })
    }).pipe(over(hostOf({ StrengthLibrary: () => Effect.succeed(LIBRARY) })))
  )

  test.effect('plays an animation once tapped, the others left still', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthExercisesPage, {})
      yield* play.click(start('Développé couché'))
      yield* play.expect(Locator.tag('video')).toHaveAttributes({
        src: `/demo/${KEY}/0.mp4`,
        'aria-label': 'Démonstration : Développé couché',
      })
      yield* play.expect(HtmlLocator.role('group', { name: 'Angle de vue' })).toExist()
      yield* play.expect(start('Développé couché')).toBeAbsent()
      yield* play.expect(start('Chaise au mur')).toExist()
    }).pipe(over(hostOf({ StrengthLibrary: () => Effect.succeed(LIBRARY) })))
  )

  test.effect('shows the studio mannequin still, then moving once tapped', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthExercisesPage, {})
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(figure(true))

      yield* play.click(start('Chaise au mur'))
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(
        HtmlLocator.role('img', { name: 'Démonstration 3D : Chaise au mur' }),
        figure(false)
      )
      yield* play.expect(Locator.tag('figcaption')).toHaveText('Dos collé au mur.')
    }).pipe(over(hostOf({ StrengthLibrary: () => Effect.succeed(LIBRARY) })))
  )

  test.effect('waits for the library', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthExercisesPage, {})
      yield* play.expect(Locator.className('muted')).toHaveText('Chargement…')
      yield* play.expect(cards).toBeAbsent()
    }).pipe(over(hostOf({ StrengthLibrary: () => Effect.never })))
  )

  test.effect('says so when the library does not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(StrengthExercisesPage, {})
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('Les exercices ne se chargent pas.')
      yield* play.expect(cards).toBeAbsent()
    }).pipe(
      over(
        hostOf({
          StrengthLibrary: () => Effect.fail(new Refused({ status: 500, message: 'Illisible.' })),
        })
      )
    )
  )

  test.effect('hydrates the list the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(StrengthExercisesPage, {})
      assert.include(result.html, 'Développé couché')
      assert.include(result.html, `/demo/${KEY}/0.jpg`)
      assert.include(result.html, 'studio-wait')
      assert.notInclude(result.html, '<video')
      assert.include(result.adopted, '/StrengthExercisesPage/DemoView[press]')
      assert.include(result.adopted, '/StrengthExercisesPage/DemoView[squat]/Move3D[still]')
    }).pipe(over(hostOf({ StrengthLibrary: () => Effect.succeed(LIBRARY) })))
  )
})
