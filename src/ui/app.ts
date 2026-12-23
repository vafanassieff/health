import { Schema, Option, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head, Router, UiSchema } from 'effect/ui'
import { Html, HtmlHead } from 'effect/ui/html'

import { DEFAULT_THEME } from '../features.ts'
import type { Feature } from '../features.ts'

import { placeOf, SETTINGS, tabsOf } from './nav.ts'
import type { Page, Tab, TabKey } from './nav.ts'
import { AccessPage } from './pages/access-page.ts'
import { ActivitiesPage } from './pages/activities-page.ts'
import { ActivityPage } from './pages/activity-page.ts'
import { AnalysesPage } from './pages/analyses-page.ts'
import { BodyPage } from './pages/body-page.ts'
import { CaffeinePage } from './pages/caffeine-page.ts'
import { GarminPage } from './pages/garmin-page.ts'
import { HomePage } from './pages/home-page.ts'
import { LoginPage } from './pages/login-page.ts'
import { NutritionPage } from './pages/nutrition-page.ts'
import { PasswordPage } from './pages/password-page.ts'
import { ProjectionsPage } from './pages/projections-page.ts'
import { RacePage } from './pages/race-page.ts'
import { RacesPage } from './pages/races-page.ts'
import { RunsPage } from './pages/runs-page.ts'
import { SettingsPage } from './pages/settings-page.ts'
import { SetupPage } from './pages/setup-page.ts'
import { SleepPage } from './pages/sleep-page.ts'
import { StrengthExercisesPage } from './pages/strength-exercises-page.ts'
import { StrengthPage } from './pages/strength-page.ts'
import { StrengthSessionPage } from './pages/strength-session-page.ts'
import { GetSettings } from './queries/get-settings.ts'
import { AppRoute, BARE, FEATURE_OF } from './routes.ts'
import { TabIcon } from './tab-icons.ts'

// The app's root: the route, the chrome around the page (the tabs: the header's, a phone's tab
// bar; a tab's pages over the page; the Réglages menu) and the page itself. The settings choose
// the stylesheet and which optional pages exist.

const AppMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
})

// A tab: lit on its pages and on the pages under them (Entraînement on a session), which its own
// address alone would not tell. The tab bar draws its icon over the label.
const TabLink = <M>(
  h: Html.H<M>,
  tab: Tab,
  options: {
    readonly place: TabKey | 'settings' | null
    readonly path: string
    readonly icon: boolean
  }
) => {
  const active = options.place === tab.key
  return h.a
    .key(tab.key)
    .attr('href', tab.href)
    .attr('aria-current', active ? (options.path === tab.href ? 'page' : 'true') : undefined)
    .class(active && 'active')
    .children(options.icon && TabIcon(h, tab.key), tab.label)
}

const PageLink = <M>(h: Html.H<M>, page: Page, current: AppRoute['_tag']) => {
  const active = page.route === current
  return h.a
    .key(page.href)
    .attr('href', page.href)
    .attr('aria-current', active ? 'page' : undefined)
    .class(active && 'active')
    .children(page.label)
}

// A tab's pages (Séances · Sorties · Renfo, Sommeil · Corps, Poids & repas · Café, Objectifs ·
// Projections · Analyses), over the page
// of each: text tabs, the current one underlined, so they never read as the page's own periods
const TabPages = <M>(h: Html.H<M>, tab: Tab, current: AppRoute['_tag']) =>
  tab.pages.length > 1 &&
  Arr.some(tab.pages, (page) => page.route === current) &&
  h.nav
    .class('tab-pages')
    .attr('aria-label', tab.label)
    .children(Arr.map(tab.pages, (page) => PageLink(h, page, current)))

// A plain form: the server ends the session and redirects (see server/session.ts)
const LogoutForm = <M>(h: Html.H<M>) =>
  h.form
    .attrs({ method: 'post', action: '/auth/logout' })
    .children(h.button.attr('type', 'submit').children('Déconnexion'))

const NotFound = <M>(h: Html.H<M>) =>
  h.main
    .class('state')
    .children(
      h.h1('Page introuvable'),
      h.p.class('sub').children('Cette adresse ne mène à aucune page de l’app.'),
      h.a.class('cta').attr('href', AppRoute.Home.href()).children('Retour à l’accueil')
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
            Projections: () => ProjectionsPage(h, { key }),
            Analyses: (route) => AnalysesPage(h, { key, props: { route } }),
            Body: (route) => BodyPage(h, { key, props: { route } }),
            Strength: (route) => StrengthPage(h, { key, props: { route } }),
            StrengthSession: (route) => StrengthSessionPage(h, { key, props: { route } }),
            StrengthExercises: () => StrengthExercisesPage(h, { key }),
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
    const tabs = tabsOf(features)
    const place = placeOf(route._tag)
    const tab = Arr.findFirst(tabs, (candidate) => candidate.key === place)
    const tabLinks = (icon: boolean) =>
      Arr.map(tabs, (candidate) => TabLink(h, candidate, { place, path: key, icon }))
    return h.div.class('shell').children(
      h.header.class('top').children(
        h.a.class('brand').attr('href', AppRoute.Home.href()).children('Health'),
        h.nav(tabLinks(false)),
        h.button
          .class('top-settings')
          .attrs({ type: 'button', popovertarget: 'settings' })
          .attr('data-status', place === 'settings' ? 'active' : undefined)
          .children('Réglages')
      ),
      // The settings and the way out: a popover (light dismiss, Esc) under the header's end, keyed
      // by the path, so following one of its links closes it
      h.nav
        .key(`settings ${key}`)
        .attrs({ id: 'settings', popover: 'auto', 'aria-label': 'Réglages' })
        .class('menu')
        .children(
          Arr.map(SETTINGS, (page) => PageLink(h, page, route._tag)),
          LogoutForm(h)
        ),
      Option.isSome(tab) && TabPages(h, tab.value, route._tag),
      page,
      // Phones: the tabs along the bottom edge, each an icon over its label
      h.nav.class('tabs').attr('aria-label', 'Navigation').children(tabLinks(true))
    )
  },
})

export const App = AppNoDeps.pipe(Component.provide(GetSettings.layer))
