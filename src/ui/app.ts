import { Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head, Router, UiSchema } from 'effect/ui'
import { Html, HtmlHead } from 'effect/ui/html'

import { DEFAULT_THEME } from '../features.ts'
import type { Feature } from '../features.ts'

import { isActive, pagesOf, tabsOf } from './nav.ts'
import type { Page } from './nav.ts'
import { AccessPage } from './pages/access-page.ts'
import { ActivitiesPage } from './pages/activities-page.ts'
import { ActivityPage } from './pages/activity-page.ts'
import { BodyPage } from './pages/body-page.ts'
import { CaffeinePage } from './pages/caffeine-page.ts'
import { GarminPage } from './pages/garmin-page.ts'
import { HomePage } from './pages/home-page.ts'
import { LoginPage } from './pages/login-page.ts'
import { NutritionPage } from './pages/nutrition-page.ts'
import { PasswordPage } from './pages/password-page.ts'
import { RacePage } from './pages/race-page.ts'
import { RacesPage } from './pages/races-page.ts'
import { RunsPage } from './pages/runs-page.ts'
import { SettingsPage } from './pages/settings-page.ts'
import { SetupPage } from './pages/setup-page.ts'
import { SleepPage } from './pages/sleep-page.ts'
import { StrengthExercisesPage } from './pages/strength-exercises-page.ts'
import { StrengthMovesPage } from './pages/strength-moves-page.ts'
import { StrengthPage } from './pages/strength-page.ts'
import { StrengthSessionPage } from './pages/strength-session-page.ts'
import { GetSettings } from './queries/get-settings.ts'
import { AppRoute, BARE, FEATURE_OF } from './routes.ts'

// The app's root: the route, the chrome around the page (the header's nav; on a phone a tab bar
// and its Plus sheet) and the page itself. The settings choose the stylesheet and which optional
// pages exist.

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
})

const PageLink = <M>(h: Html.H<M>, page: Page, path: string) => {
  const active = isActive(page, path)
  return h.a
    .key(page.href)
    .attr('href', page.href)
    .attr('aria-current', active ? 'page' : undefined)
    .class(active && 'active')
    .children(page.label)
}

// A plain form: the server ends the session and redirects (see server/session.ts)
const LogoutForm = <M>(h: Html.H<M>) =>
  h.form
    .attrs({ method: 'post', action: '/auth/logout' })
    .children(h.button.attr('type', 'submit').children('Déconnexion'))

const NotFound = <M>(h: Html.H<M>) =>
  h.main(
    h.h1('Page introuvable'),
    h.p(h.a.attr('href', AppRoute.Home.href()).children('Retour aux stats'))
  )

const AppNoDeps = Html.component({
  name: 'App',
  props: Schema.Struct({ route: AppRoute }),
  model: Schema.Struct({ route: AppRoute }),
  message: AppMessage,
  queries: { settings: { query: GetSettings, args: () => ({}) } },
}).make({
  init: ($) => ({ route: $.props.route }),
  update: { ChangedRoute: (_, { route }) => ({ route }) },
  subscriptions: ({ model }) => [
    Router.subscription(AppRoute, model.route, (route) => AppMessage.ChangedRoute({ route })),
  ],
  head: ({ queries }) => {
    const theme = AsyncResult.isSuccess(queries.settings)
      ? queries.settings.value.theme
      : DEFAULT_THEME
    return [
      Head.titleTemplate((title) => `${title} · Health`),
      HtmlHead.lang('fr'),
      HtmlHead.htmlData('data-theme', theme),
      HtmlHead.link({ rel: 'stylesheet', href: `/themes/${theme}.css` }),
      // The browser's and the home screen's colour: paper's --page (ui/themes.test.ts holds them
      // equal). Classic has two, light and dark, and a head's meta carries no `media`: without
      // the tag a browser takes the page's own background, right in both.
      ...(theme === 'paper' ? [HtmlHead.meta({ name: 'theme-color', content: '#f5f5f3' })] : []),
    ]
  },
  view: (h, { route }) => {
    const features: ReadonlyArray<Feature> = AsyncResult.isSuccess(h.queries.settings)
      ? h.queries.settings.value.features
      : []
    const feature = FEATURE_OF[route._tag]
    const key = AppRoute.printPath(route)
    // Each page keyed by its path: a new path mounts a fresh page, a search change updates it
    const page =
      feature !== undefined && !features.includes(feature)
        ? NotFound(h)
        : AppRoute.match(route, {
            Home: () => HomePage(h, { key }),
            Activities: (route) => ActivitiesPage(h, { key, props: { route } }),
            Activity: (route) => ActivityPage(h, { key, props: { route } }),
            Runs: (route) => RunsPage(h, { key, props: { route } }),
            Sleep: (route) => SleepPage(h, { key, props: { route } }),
            Races: (route) => RacesPage(h, { key, props: { route } }),
            Race: (route) => RacePage(h, { key, props: { route } }),
            Body: (route) => BodyPage(h, { key, props: { route } }),
            Strength: (route) => StrengthPage(h, { key, props: { route } }),
            StrengthSession: (route) => StrengthSessionPage(h, { key, props: { route } }),
            StrengthExercises: () => StrengthExercisesPage(h, { key }),
            StrengthMoves: (route) => StrengthMovesPage(h, { key, props: { route } }),
            Nutrition: (route) => NutritionPage(h, { key, props: { route } }),
            Caffeine: () => CaffeinePage(h, { key }),
            Garmin: (route) => GarminPage(h, { key, props: { route } }),
            Access: () => AccessPage(h, { key }),
            Settings: () => SettingsPage(h, { key }),
            Password: (route) => PasswordPage(h, { key, props: { route } }),
            Login: (route) => LoginPage(h, { key, props: { route } }),
            Setup: (route) => SetupPage(h, { key, props: { route } }),
            NotFound: () => NotFound(h),
          })
    if (BARE.has(route._tag)) {
      return page
    }
    const pages = pagesOf(features)
    const { more, tabs } = tabsOf(pages)
    return h.div.class('shell').children(
      h.header
        .class('top')
        .children(
          h.a.class('brand').attr('href', AppRoute.Home.href()).children('Health'),
          h.nav(Arr.map(pages, (page) => PageLink(h, page, key))),
          LogoutForm(h)
        ),
      page,
      // Phones: the first pages as tabs, the rest in the Plus sheet (a popover: light dismiss,
      // Esc). The sheet is keyed by the path, so following one of its links closes it.
      h.nav
        .class('tabs')
        .attr('aria-label', 'Navigation')
        .children(
          Arr.map(tabs, (page) => PageLink(h, page, key)),
          h.button
            .attrs({ type: 'button', popovertarget: 'more' })
            .attr(
              'data-status',
              Arr.some(more, (page) => isActive(page, key)) ? 'active' : undefined
            )
            .children('Plus')
        ),
      h.nav
        .key(`more ${key}`)
        .attrs({ id: 'more', popover: 'auto', 'aria-label': 'Plus de pages' })
        .class('sheet')
        .children(
          Arr.map(more, (page) => PageLink(h, page, key)),
          LogoutForm(h)
        )
    )
  },
})

export const App = AppNoDeps.pipe(Component.provide(GetSettings.layer))
