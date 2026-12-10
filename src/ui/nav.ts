import { Array as Arr, String as Str } from 'effect'

import type { Feature } from '../features.ts'

import { AppRoute } from './routes.ts'

// The app's pages, in the header's order. On a phone the first ones are the tab bar and the rest
// sit in its Plus sheet (see app.ts). A page of an optional part shows while that part is on.
export interface Page {
  readonly href: string
  readonly label: string
  // Active on its own path only, not on the paths under it
  readonly exact: boolean
  readonly feature?: Feature
}

const PAGES: ReadonlyArray<Page> = [
  { href: AppRoute.Home.href(), label: 'Stats', exact: true },
  { href: AppRoute.Activities.href(), label: 'Activités', exact: true },
  { href: AppRoute.Runs.href(), label: 'Courses', exact: false },
  { href: AppRoute.Sleep.href(), label: 'Sommeil', exact: false },
  { href: AppRoute.Races.href(), label: 'Objectifs', exact: false, feature: 'races' },
  { href: AppRoute.Body.href(), label: 'Corps', exact: false, feature: 'body' },
  { href: AppRoute.Strength.href(), label: 'Renfo', exact: false, feature: 'strength' },
  { href: AppRoute.Nutrition.href(), label: 'Nutrition', exact: false, feature: 'nutrition' },
  { href: AppRoute.Caffeine.href(), label: 'Café', exact: false, feature: 'caffeine' },
  { href: AppRoute.Garmin.href(), label: 'Connexion Garmin', exact: false },
  { href: AppRoute.Access.href(), label: 'Accès MCP', exact: false },
  { href: AppRoute.Settings.href(), label: 'Réglages', exact: false },
  { href: AppRoute.Password.href(), label: 'Mot de passe', exact: false },
]

// The pages of the parts that are on
export const pagesOf = (features: ReadonlyArray<Feature>): ReadonlyArray<Page> =>
  Arr.filter(PAGES, (page) => page.feature === undefined || features.includes(page.feature))

const TABS = 4

// A phone's tab bar, and the pages of its Plus sheet
export const tabsOf = (pages: ReadonlyArray<Page>) => ({
  tabs: pages.slice(0, TABS),
  more: pages.slice(TABS),
})

export const isActive = (page: Page, path: string): boolean =>
  path === page.href || (!page.exact && Str.startsWith(path, `${page.href}/`))
