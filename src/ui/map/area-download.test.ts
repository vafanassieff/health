// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { TestClock } from 'effect/testing'
import { Component } from 'effect/ui'
import { Html } from 'effect/ui/html'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { AreaPhase, AreaProgress } from '../../races/areas.ts'
import { SlugSchema } from '../../races/slug.ts'
import { apiOf } from '../testing.ts'

import { AreaDownload, AreaDownloadLayer, AreaStatus, AreaTarget } from './area-download.ts'

// A map area's download on a test host: the server's side is the test's, the clock too

const IDLE = 'Pas encore téléchargé.'

// A page as small as one can be: the download's button and its status
const Host = Html.component({
  name: 'AreaDownloadHost',
  props: Schema.Struct({ target: AreaTarget }),
  model: Schema.Struct({}),
  message: Schema.Never,
})
  .make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) =>
      AreaDownload(h, {
        props: { target: h.props.target },
        view: (areaDownload) =>
          h.div
            .class('race-area')
            .children(
              areaDownload.start(h.button.class('secondary')).children('Télécharger'),
              AreaStatus(h, areaDownload.progress, IDLE)
            ),
      }),
  })
  .pipe(Component.provide(AreaDownloadLayer))

const target = { race: SlugSchema.make('trail-test-2027') }

const progress = (phase: AreaPhase, done = 0, total = 0, error: string | null = null) => ({
  area: 'trail-test-2027',
  phase,
  done,
  total,
  error,
})

// The server: where the download is, how many times it was asked, what a build answers
const serverOf = (
  start: AreaProgress | null,
  build: (server: { now: AreaProgress | null }) => Effect.Effect<AreaProgress | null, Refused>
) => {
  const server = { now: start, asked: 0, built: 0 }
  const layer = apiOf({
    Area: (payload) => {
      assert.deepStrictEqual(payload, { target })
      server.asked += 1
      return Effect.succeed(server.now)
    },
    BuildArea: (payload) => {
      assert.deepStrictEqual(payload, { target })
      server.built += 1
      return build(server)
    },
  }).pipe(Layer.provideMerge(TestHost.layer()))
  return { server, layer }
}

const queue = (server: { now: AreaProgress | null }) =>
  Effect.sync(() => {
    server.now = progress('queued')
    return server.now
  })

const start = HtmlLocator.role('button', { name: 'Télécharger' })
const status = Locator.className('note')
const bar = Locator.tag('i').pipe(Locator.inside(Locator.className('race-area-bar')))
const alert = HtmlLocator.role('alert')

describe('AreaDownload', () => {
  test.effect('starts the download, follows it every 2 s, then has the page read again', () => {
    const { server, layer } = serverOf(null, queue)
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Host, { target })
      yield* play.expect(status).toHaveText(IDLE)
      yield* play.expect(status).toHaveAttribute('class', 'note muted')
      yield* play.expect(start).toHaveAttributes({ type: 'button', class: 'secondary' })
      yield* play.expect(start).toBeDisabled(false)
      assert.strictEqual(server.asked, 1)

      yield* play.click(start)
      assert.strictEqual(server.built, 1)
      // The build's answer has the progress read again: the queue shows at once
      assert.strictEqual(server.asked, 2)
      yield* play.expect(status).toHaveText('En attente d’un autre téléchargement…')
      yield* play.expect(status).toHaveAttribute('aria-live', 'polite')
      yield* play.expect(bar).toHaveStyle({ width: '0%' })
      yield* play.expect(start).toBeDisabled()

      server.now = progress('relief', 12, 40)
      yield* TestClock.adjust('2 seconds')
      yield* play.expect(status).toHaveText('Relief IGN · 12 / 40 tuiles')
      yield* play.expect(bar).toHaveStyle({ width: '30%' })
      assert.strictEqual(server.asked, 3)

      server.now = progress('photos', 1500, 2000)
      yield* TestClock.adjust('2 seconds')
      yield* play.expect(status).toHaveText('Photos IGN · 1 500 / 2 000 tuiles')
      yield* play.expect(bar).toHaveStyle({ width: '75%' })
      yield* play.expect(start).toBeDisabled()
      assert.strictEqual(server.asked, 4)

      server.now = progress('done', 2000, 2000)
      yield* TestClock.adjust('2 seconds')
      yield* play.expect(status).toHaveText(IDLE)
      yield* play.expect(Locator.className('race-area-bar')).toBeAbsent()
      yield* play.expect(start).toBeDisabled(false)
      // Done: what carries the areas' tag is read again, once (the progress among it)
      assert.strictEqual(server.asked, 6)

      // And nothing is asked any more
      yield* TestClock.adjust('1 minute')
      yield* play.expect(status).toHaveText(IDLE)
      assert.strictEqual(server.asked, 6)
      assert.strictEqual(server.built, 1)
    }).pipe(over(layer))
  })

  test.effect('says why a download failed, and lets it be asked again', () => {
    const { server, layer } = serverOf(null, queue)
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Host, { target })
      yield* play.click(start)
      server.now = progress('failed', 3, 40, 'IGN 503')
      yield* TestClock.adjust('2 seconds')
      yield* play.expect(alert).toHaveText('Le téléchargement a échoué (IGN 503) : réessaie.')
      yield* play.expect(alert).toHaveAttribute('class', 'note')
      yield* play.expect(start).toBeDisabled(false)
      // A failure ends the watch
      yield* TestClock.adjust('10 seconds')
      assert.strictEqual(server.asked, 3)

      yield* play.click(start)
      yield* play.expect(alert).toBeAbsent()
      yield* play.expect(status).toHaveText('En attente d’un autre téléchargement…')
      assert.strictEqual(server.built, 2)

      server.now = progress('failed')
      yield* TestClock.adjust('2 seconds')
      yield* play
        .expect(alert)
        .toHaveText('Le téléchargement a échoué (sans raison donnée) : réessaie.')
    }).pipe(over(layer))
  })

  test.effect('says so when the server does not take the request', () => {
    const { server, layer } = serverOf(null, () =>
      Effect.fail(new Refused({ status: 500, message: 'boom' }))
    )
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Host, { target })
      yield* play.click(start)
      yield* play
        .expect(alert)
        .toHaveText('Le téléchargement a échoué (le serveur n’a pas répondu) : réessaie.')
      yield* play.expect(start).toBeDisabled(false)
      assert.strictEqual(server.built, 1)
    }).pipe(over(layer))
  })

  test.effect('leaves an earlier visit’s failure unsaid', () => {
    const { server, layer } = serverOf(progress('failed', 3, 40, 'IGN 503'), queue)
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Host, { target })
      yield* play.expect(status).toHaveText(IDLE)
      yield* play.expect(alert).toBeAbsent()
      yield* play.expect(start).toBeDisabled(false)
      yield* TestClock.adjust('10 seconds')
      assert.strictEqual(server.asked, 1)
    }).pipe(over(layer))
  })

  test.effect('follows a download already under way', () => {
    const { server, layer } = serverOf(progress('relief', 10, 40), queue)
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(Host, { target })
      yield* play.expect(status).toHaveText('Relief IGN · 10 / 40 tuiles')
      yield* play.expect(start).toBeDisabled()

      server.now = progress('failed', 12, 40, 'disque plein')
      yield* TestClock.adjust('2 seconds')
      // Seen running here: its failure is this visit's
      yield* play.expect(alert).toHaveText('Le téléchargement a échoué (disque plein) : réessaie.')
      assert.strictEqual(server.built, 0)
    }).pipe(over(layer))
  })
})
