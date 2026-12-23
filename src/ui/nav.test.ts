import { Array as Arr, Option, pipe } from 'effect'
import { describe, expect, test } from 'vitest'

import { FEATURES } from '../features.ts'

import { placeOf, SETTINGS, tabsOf } from './nav.ts'
import { AppRoute } from './routes.ts'

// Five tabs, a tab's pages, the settings apart; the optional parts' pages only while they are on

const labels = (features: Parameters<typeof tabsOf>[0]) =>
  Arr.map(tabsOf(features), (tab) => [tab.label, Arr.map(tab.pages, (page) => page.label)])

describe('the navigation', () => {
  test('puts every page in five tabs, the settings apart', () => {
    expect(labels(FEATURES)).toStrictEqual([
      ['Aujourd’hui', ['Aujourd’hui']],
      ['Entraînement', ['Séances', 'Sorties', 'Renfo']],
      ['Récup', ['Sommeil', 'Corps']],
      ['Nutrition', ['Poids & repas', 'Café']],
      ['Vision', ['Objectifs', 'Projections', 'Analyses']],
    ])
    expect(Arr.map(SETTINGS, (page) => page.href)).toStrictEqual([
      '/settings',
      '/garmin',
      '/access',
      '/password',
    ])
  })

  test('keeps the core’s tabs alone while every part is off, the home page as its stats', () => {
    expect(labels([])).toStrictEqual([
      ['Stats', ['Aujourd’hui']],
      ['Entraînement', ['Séances', 'Sorties']],
      ['Récup', ['Sommeil']],
      ['Vision', ['Projections']],
    ])
  })

  test('opens a tab on its first page that is on', () => {
    const nutrition = Arr.findFirst(tabsOf(['caffeine']), (tab) => tab.key === 'nutrition')
    expect(Option.getOrUndefined(nutrition)?.href).toBe('/cafe')
    expect(Arr.map(tabsOf(['races']), (tab) => tab.href)).toStrictEqual([
      '/',
      '/activities',
      '/sleep',
      '/races',
    ])
    // Without the races, Vision opens on the projections; the analyses are the sleep part's
    const vision = (features: Parameters<typeof tabsOf>[0]) =>
      Option.getOrUndefined(Arr.findFirst(tabsOf(features), (tab) => tab.key === 'vision'))
    expect(vision([])?.href).toBe('/projections')
    expect(Arr.map(vision(['sleep'])?.pages ?? [], (page) => page.href)).toStrictEqual([
      '/projections',
      '/analyses',
    ])
  })

  test('lists each page once, in the tab or the menu it sits in', () => {
    const pages = [...Arr.flatMap(tabsOf(FEATURES), (tab) => tab.pages), ...SETTINGS]
    const addresses = Arr.map(pages, (page) => page.href)
    expect(new Set(addresses).size).toBe(addresses.length)
    for (const tab of tabsOf(FEATURES)) {
      for (const page of tab.pages) {
        expect(placeOf(page.route), page.href).toBe(tab.key)
      }
    }
    for (const page of SETTINGS) {
      expect(placeOf(page.route), page.href).toBe('settings')
    }
  })

  test('lights a tab on its pages and under them', () => {
    const tabAt = (url: string) =>
      pipe(
        AppRoute.parse(url),
        Option.map((route) => placeOf(route._tag)),
        Option.getOrUndefined
      )
    expect(tabAt('/')).toBe('today')
    expect(tabAt('/activities/25161183480')).toBe('training')
    expect(tabAt('/runs')).toBe('training')
    expect(tabAt('/renfo/seance')).toBe('training')
    expect(tabAt('/renfo/exercices')).toBe('training')
    expect(tabAt('/body')).toBe('recovery')
    expect(tabAt('/cafe')).toBe('nutrition')
    expect(tabAt('/races/marathon-de-paris-2027')).toBe('vision')
    expect(tabAt('/projections')).toBe('vision')
    expect(tabAt('/analyses?days=365')).toBe('vision')
    expect(tabAt('/garmin')).toBe('settings')
    expect(tabAt('/nope')).toBeNull()
    expect(tabAt('/login')).toBeNull()
  })
})
