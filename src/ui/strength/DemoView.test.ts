// @vitest-environment happy-dom
import { assert, describe, it } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay, ssr, TestMediaQueries } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { Json } from '../../api/rpcs.ts'
import type { Demo } from '../../strength/demos.ts'

import { Demonstration, DemoView } from './DemoView.ts'
import { LoadEngine, ShowMove } from './Move3D.ts'
import { deviceOf } from './testing.ts'

// How an exercise is shown done, on a test host: Garmin's animation and its angles, the app's
// drawing, a video search

const KEY = 'BENCH_PRESS/DUMBBELL_BENCH_PRESS'
const ANGLE = `garmin.renfo.angle.${KEY}`
const LESS_MOTION = '(prefers-reduced-motion: reduce)'

const animated: Demo = { key: KEY, move: null, note: 'Ici sur un banc incliné.', search: '' }
const drawn: Demo = { key: null, move: 'chair_squat', note: 'Sans la chaise.', search: '' }
const searched: Demo = { key: null, move: null, note: null, search: 'squat bulgare technique' }

const name = 'Développé couché'

const hostOf = (device = deviceOf()) =>
  Layer.mergeAll(device.layer, TestMediaQueries.layer).pipe(Layer.provideMerge(TestHost.layer()))

const video = Locator.tag('video')
const angles = HtmlLocator.role('group', { name: 'Angle de vue' })
const angle = (n: number) => HtmlLocator.role('button', { name: `Vue ${n}` })
const start = HtmlLocator.role('button', { name: `Voir l’animation : ${name}` })

describe('DemoView', () => {
  it.effect('plays Garmin’s animation, looping without sound, its angles under it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name })
      yield* play.expect(Locator.tag('figure')).toHaveAttribute('class', 'demo')
      yield* play.expect(video).toHaveAttributes({
        src: `/demo/${KEY}/0.mp4`,
        poster: `/demo/${KEY}/0.jpg`,
        autoplay: '',
        muted: '',
        loop: '',
        playsinline: '',
        preload: 'metadata',
        'aria-label': `Démonstration : ${name}`,
      })
      yield* play.expect(Locator.and(video, Locator.attr('controls'))).toBeAbsent()
      yield* play.expect(Locator.inside(angles, HtmlLocator.role('button'))).toHaveCount(5)
      yield* play.expect(angle(1)).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(angle(2)).toHaveAttribute('aria-pressed', 'false')
      yield* play.expect(Locator.attr('src', `/demo/${KEY}/4.jpg`)).toExist()
      yield* play.expect(Locator.tag('figcaption')).toHaveText('Ici sur un banc incliné.')
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('keeps the angle chosen for an exercise in this browser', () => {
    const device = deviceOf()
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name })
      yield* play.click(angle(3))
      yield* play.expect(angle(3)).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(angle(1)).toHaveAttribute('aria-pressed', 'false')
      yield* play.expect(video).toHaveAttributes({
        src: `/demo/${KEY}/2.mp4`,
        poster: `/demo/${KEY}/2.jpg`,
      })
      assert.strictEqual(device.device.store.get(ANGLE), '2')

      // The first one is the default: nothing to keep
      yield* play.click(angle(1))
      yield* play.expect(video).toHaveAttribute('src', `/demo/${KEY}/0.mp4`)
      assert.isFalse(device.device.store.has(ANGLE))
    }).pipe(Effect.provide(hostOf(device)))
  })

  it.effect('opens on the angle kept', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name })
      yield* play.expect(angle(4)).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(video).toHaveAttribute('src', `/demo/${KEY}/3.mp4`)
    }).pipe(Effect.provide(hostOf(deviceOf({ store: { [ANGLE]: '3' } }))))
  )

  it.effect('opens on the first angle when what is kept is not one', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name })
      yield* play.expect(angle(1)).toHaveAttribute('aria-pressed', 'true')
    }).pipe(Effect.provide(hostOf(deviceOf({ store: { [ANGLE]: '7' } }))))
  )

  it.effect('hides an angle whose still does not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name })
      yield* play.fire(Locator.attr('src', `/demo/${KEY}/4.jpg`), 'error')
      yield* play.expect(angle(5)).toBeAbsent()
      yield* play.expect(Locator.inside(angles, HtmlLocator.role('button'))).toHaveCount(4)
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('waits for a tap on its controls when less motion is asked', () =>
    Effect.gen(function* () {
      const media = yield* TestMediaQueries.TestMediaQueries
      media.set(LESS_MOTION, true)
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name })
      yield* play.expect(video).toHaveAttribute('controls', '')
      yield* play.expect(Locator.and(video, Locator.attr('autoplay'))).toBeAbsent()
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('is the video alone where there is little room', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name, compact: true })
      yield* play.expect(Locator.tag('figure')).toHaveAttribute('class', 'demo compact')
      yield* play.expect(video).toHaveAttribute('preload', 'none')
      yield* play.expect(angles).toBeAbsent()
      yield* play.expect(Locator.tag('figcaption')).toBeAbsent()
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('is a still in a list, the animation after a tap', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: animated, name, lazy: true })
      yield* play.expect(start).toHaveAttribute('class', 'demo-start')
      yield* play.expect(Locator.inside(start, Locator.tag('img'))).toHaveAttributes({
        src: `/demo/${KEY}/0.jpg`,
        alt: '',
        loading: 'lazy',
      })
      yield* play.expect(Locator.className('demo-play')).toHaveText('▶')
      yield* play.expect(video).toBeAbsent()

      yield* play.click(start)
      yield* play.expect(start).toBeAbsent()
      yield* play.expect(video).toHaveAttribute('src', `/demo/${KEY}/0.mp4`)
      yield* play.expect(angles).toExist()
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('draws the move when Garmin has no animation of it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: drawn, name })
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(
        HtmlLocator.role('img', { name: `Animation : ${name}` }),
        ShowMove({ id: 'chair_squat', still: false })
      )
      yield* play.expect(Locator.tag('figcaption')).toHaveText('Sans la chaise.')
      yield* play.expect(video).toBeAbsent()
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('draws the move still in a list, moving after a tap', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: drawn, name, lazy: true })
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(ShowMove({ id: 'chair_squat', still: true }))

      yield* play.click(start)
      yield* play.expect(start).toBeAbsent()
      yield* play.mounted(LoadEngine, true)
      yield* play.expectMount(ShowMove({ id: 'chair_squat', still: false }))
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('links to a video search, in another tab, for the rest', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(DemoView, { demo: searched, name, lazy: true })
      yield* play
        .expect(Locator.className('demo-search'))
        .toHaveAttribute('class', 'note demo-search')
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Voir une démonstration en vidéo ↗' }))
        .toHaveAttributes({
          href: 'https://www.youtube.com/results?search_query=squat%20bulgare%20technique',
          target: '_blank',
          rel: 'noopener noreferrer',
        })
      yield* play
        .expect(Locator.className('muted'))
        .toHaveText('(une recherche YouTube, dans un autre onglet)')
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('is in the server’s page, the angle kept read after', () =>
    Effect.gen(function* () {
      const result = yield* ssr(DemoView, { demo: animated, name })
      assert.include(result.html, `src="/demo/${KEY}/0.mp4"`)
      assert.include(result.adopted, '/DemoView')
      yield* TestHost.settle
      assert.include(result.container.innerHTML, `src="/demo/${KEY}/1.mp4"`)
    }).pipe(Effect.provide(hostOf(deviceOf({ store: { [ANGLE]: '1' } }))))
  )
})

// A list of exercises, each with what there is to show of it
const List = Html.component({
  name: 'List',
  props: Schema.Struct({
    demos: Schema.Array(Schema.NullOr(Json<Demo>())),
    compact: Schema.Boolean,
  }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.ul(
      h.props.demos.map((demo, index) =>
        h.li
          .key(String(index))
          .children(
            Demonstration(h, { demo, name: `Exercice ${index + 1}`, compact: h.props.compact })
          )
      )
    ),
})

describe('Demonstration', () => {
  const none: Demo = { key: null, move: null, note: null, search: '' }

  it.effect('shows nothing of an exercise without a demonstration', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(List, { demos: [null, none, searched], compact: false })
      yield* play.expect(HtmlLocator.role('listitem')).toHaveCount(3)
      yield* play.expect(HtmlLocator.role('link')).toHaveCount(1)
      yield* play.expect(Locator.tag('figure')).toBeAbsent()
    }).pipe(Effect.provide(hostOf()))
  )

  it.effect('leaves the search out where there is little room', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(List, { demos: [searched, animated], compact: true })
      yield* play.expect(HtmlLocator.role('link')).toBeAbsent()
      yield* play.expect(Locator.tag('figure')).toHaveAttribute('class', 'demo compact')
      yield* play.expect(video).toHaveAttribute('aria-label', 'Démonstration : Exercice 2')
    }).pipe(Effect.provide(hostOf()))
  )
})
