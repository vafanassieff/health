// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { TestHost } from 'effect/ui/testing'

import { over } from '../../test/over.ts'
import type { SettingsJson } from '../features.ts'

import { App } from './app.ts'
import { AppRoute } from './routes.ts'
import { apiOf } from './testing.ts'

// The whole app on a test host: the shell around a page, the settings that shape it

const appAt = (url: string, initial: SettingsJson) => {
  let settings = initial
  return Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    apiOf({
      Settings: () => Effect.sync(() => settings),
      SaveSettings: (next) => Effect.sync(() => (settings = next)),
    })
  ).pipe(Layer.provideMerge(TestHost.layer()))
}

const nav = HtmlLocator.role('navigation', { name: 'Navigation' })

const json = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

describe('App', () => {
  test.effect('shows the core pages only until a part is turned on', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      assert.strictEqual(play.root.head().title, 'Réglages · Health')
      yield* play.expect(HtmlLocator.role('link', { name: 'Café' })).toBeAbsent()
      yield* play.click(HtmlLocator.role('checkbox', { name: /^Café/u }))
      // The header's nav lists it, and the phone's sheet (not rendered open here)
      yield* play.expect(HtmlLocator.role('link', { name: 'Café' })).toExist()
      yield* play.expect(nav).toExist()
    }).pipe(over(appAt('/settings', { theme: 'classic', features: [] })))
  )

  test.effect('swaps the stylesheet with the theme', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* play.click(HtmlLocator.role('radio', { name: /^Papier/u }))
      yield* play.expect(HtmlLocator.role('radio', { name: /^Papier/u })).toBeChecked()
      assert.include(yield* json(play.root.head()), '/themes/paper.css')
    }).pipe(over(appAt('/settings', { theme: 'classic', features: [] })))
  )

  test.effect('answers a page of a part that is off as not found', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* play.expect(HtmlLocator.role('heading', { name: 'Page introuvable' })).toExist()
    }).pipe(over(appAt('/cafe', { theme: 'classic', features: [] })))
  )

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(App, Router.props(AppRoute))
      assert.include(result.html, 'Réglages')
      assert.include(result.adopted, '/App/SettingsPage[/settings]')
    }).pipe(over(appAt('/settings', { theme: 'paper', features: ['caffeine'] })))
  )
})
