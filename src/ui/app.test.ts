// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { Router } from 'effect/ui'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../test/over.ts'
import { Refused } from '../api/rpcs.ts'
import type { SettingsJson } from '../features.ts'

import { App } from './app.ts'
import { AppRoute } from './routes.ts'
import { apiOf } from './testing.ts'

// The whole app on a test host: the shell around a page (the tabs, a tab's pages, the Réglages
// menu), the settings that shape it. A page's own data is not answered here: it says it failed.

const refused = () => Effect.fail(new Refused({ status: 500, message: 'Not in this test.' }))

const appAt = (url: string, initial: SettingsJson) => {
  let settings = initial
  return Layer.mergeAll(
    Router.memory({ routes: AppRoute, url }),
    apiOf({
      Settings: () => Effect.sync(() => settings),
      SaveSettings: (next) => Effect.sync(() => (settings = next)),
      Runs: refused,
      Sleep: refused,
      Activity: refused,
    })
  ).pipe(Layer.provideMerge(TestHost.layer()))
}

const nav = HtmlLocator.role('navigation', { name: 'Navigation' })
// The tab bar's tabs, by their label (the header's tabs are the same links)
const tabIn = (name: string | RegExp) => Locator.inside(nav, HtmlLocator.role('link', { name }))
// A closed popover: out of the accessibility tree, found by its id
const menu = Locator.attr('id', 'settings')

const json = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

describe('App', () => {
  test.effect('shows the core’s tabs only until a part is turned on', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      assert.strictEqual(play.root.head().title, 'Réglages · Health')
      yield* play.expect(Locator.inside(nav, Locator.tag('a'))).toHaveCount(4)
      yield* play.expect(tabIn(/Stats$/u)).toHaveAttribute('href', '/')
      yield* play.expect(tabIn(/Nutrition$/u)).toBeAbsent()
      // Vision keeps the core's projections; the races open it on theirs
      yield* play.expect(tabIn(/Vision$/u)).toHaveAttribute('href', '/projections')
      yield* play.click(HtmlLocator.role('checkbox', { name: /^Objectifs/u }))
      yield* play.expect(tabIn(/Vision$/u)).toHaveAttribute('href', '/races')
      // Café alone opens the Nutrition tab on its page
      yield* play.click(HtmlLocator.role('checkbox', { name: /^Café/u }))
      yield* play.expect(tabIn(/Nutrition$/u)).toHaveAttribute('href', '/cafe')
      yield* play.click(HtmlLocator.role('checkbox', { name: /^Nutrition/u }))
      yield* play.expect(tabIn(/Nutrition$/u)).toHaveAttribute('href', '/nutrition')
      yield* play.click(HtmlLocator.role('checkbox', { name: /^Aujourd’hui/u }))
      yield* play.expect(tabIn(/Aujourd’hui$/u)).toHaveAttribute('href', '/')
    }).pipe(over(appAt('/settings', { theme: 'classic', features: [] })))
  )

  test.effect('keeps the settings in the Réglages menu, lit on one of them', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      const button = HtmlLocator.role('button', { name: 'Réglages' })
      yield* play
        .expect(button)
        .toHaveAttributes({ popovertarget: 'settings', 'data-status': 'active' })
      yield* play
        .expect(menu)
        .toHaveText('Apparence et fonctionsConnexion GarminAccès MCPMot de passeDéconnexion')
      yield* play.expect(menu).toHaveAttributes({ popover: 'auto', 'aria-label': 'Réglages' })
      yield* play
        .expect(Locator.inside(menu, Locator.attr('aria-current')))
        .toHaveAttribute('href', '/settings')
      // No tab is the page's
      yield* play.expect(Locator.inside(nav, Locator.attr('aria-current'))).toBeAbsent()
    }).pipe(over(appAt('/settings', { theme: 'classic', features: [] })))
  )

  test.effect('switches between a tab’s pages over each, the tab lit on all of them', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      const pages = HtmlLocator.role('navigation', { name: 'Entraînement' })
      yield* play.expect(pages).toHaveText('SéancesSortiesRenfo')
      yield* play
        .expect(Locator.inside(pages, HtmlLocator.role('link', { name: 'Sorties' })))
        .toHaveAttributes({ href: '/runs', class: 'active', 'aria-current': 'page' })
      // The tab opens on its first page, lit while one of its others is shown
      yield* play
        .expect(tabIn(/Entraînement$/u))
        .toHaveAttributes({ href: '/activities', class: 'active', 'aria-current': 'true' })
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Réglages' }))
        .toHaveAttribute('data-status', false)
    }).pipe(over(appAt('/runs?span=52', { theme: 'classic', features: ['strength'] })))
  )

  test.effect('leaves the switch out where a tab holds one page, and under a tab’s pages', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* play.expect(HtmlLocator.role('navigation', { name: 'Récup' })).toBeAbsent()
      yield* play.expect(tabIn(/Récup$/u)).toHaveAttribute('aria-current', 'page')
    }).pipe(over(appAt('/sleep', { theme: 'classic', features: [] })))
  )

  test.effect('lights the tab of a page under its pages, with no switch over it', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(App, Router.props(AppRoute))
      yield* play.expect(HtmlLocator.role('navigation', { name: 'Entraînement' })).toBeAbsent()
      yield* play.expect(tabIn(/Entraînement$/u)).toHaveAttribute('aria-current', 'true')
    }).pipe(over(appAt('/activities/31', { theme: 'classic', features: [] })))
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
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Retour à l’accueil' }))
        .toHaveAttribute('href', '/')
      // The navigation stays around it
      yield* play.expect(nav).toExist()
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
