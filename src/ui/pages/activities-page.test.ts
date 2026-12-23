// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, String as Str, Array as Arr } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { ActivitiesView } from '../../api/views.ts'
import { AppRoute } from '../routes.ts'
import { apiOf } from '../testing.ts'

import { ActivitiesPage } from './activities-page.ts'

// Every activity by year, and the sport filter: links to the page with its search

type Activity = ActivitiesView['activities'][number]

const activity = (
  id: number,
  start: string,
  sport: string,
  rest: Partial<Activity> = {}
): Activity => ({
  id,
  day: Str.slice(start, 0, 10),
  start_local: start,
  name: null,
  sport,
  distance_km: null,
  moving_s: null,
  pace_s: null,
  avg_hr: null,
  ascent_m: null,
  training_load: null,
  aerobic_te: null,
  on_foot: false,
  speed_kmh: null,
  ...rest,
})

// Newest first, as the server sends them
const all: ReadonlyArray<Activity> = [
  activity(31, '2026-03-14T08:47:00', 'running', {
    name: 'Sortie longue',
    distance_km: 21.14,
    moving_s: 6600,
    pace_s: 312,
    avg_hr: 148,
    ascent_m: 180,
    training_load: 210,
    on_foot: true,
  }),
  activity(30, '2026-01-02T18:05:00', 'cycling', {
    distance_km: 42,
    moving_s: 5400,
    speed_kmh: 28.4,
    avg_hr: 131,
  }),
  activity(12, '2025-10-28T07:30:00', 'running', {
    name: 'Footing',
    distance_km: 8.2,
    moving_s: 2700,
    pace_s: 329,
    on_foot: true,
  }),
  activity(11, '2025-06-01T10:00:00', 'strength_training', { moving_s: 1800 }),
]

const sports = [
  { sport: 'running', count: 2 },
  { sport: 'cycling', count: 1 },
  { sport: 'strength_training', count: 1 },
]

// A server holding these activities, which answers one sport's when asked
const serverOf = (activities: ReadonlyArray<Activity>) =>
  apiOf({
    Activities: ({ sport }) =>
      Effect.succeed({
        activities: Arr.filter(activities, (row) => sport === null || row.sport === sport),
        sports: activities.length === 0 ? [] : sports,
      }),
  }).pipe(Layer.provideMerge(TestHost.layer()))

const pageAt = (sport?: string) =>
  HtmlPlay.make(ActivitiesPage, {
    route: AppRoute.Activities({ search: sport === undefined ? {} : { sport } }),
  })

const filter = HtmlLocator.role('navigation', { name: 'Sport' })
const sportLink = (name: string) => Locator.inside(filter, HtmlLocator.role('link', { name }))
const rows = Locator.inside(Locator.tag('tbody'), Locator.tag('tr'))
const sub = Locator.className('sub')
// The page's own line, not a year's
const total = Locator.and(sub, Locator.not(Locator.inside(Locator.tag('section'), sub)))
// A year's totals
const lineOf = (text: string) =>
  Locator.inside(Locator.tag('section'), Locator.text(text, { exact: true }))

describe('ActivitiesPage', () => {
  test.effect('lists every activity by year', () =>
    Effect.gen(function* () {
      const play = yield* pageAt()
      assert.strictEqual(play.root.head().title, 'Séances')
      yield* play.expect(Locator.tag('section')).toHaveCount(2)
      yield* play.expect(rows).toHaveCount(4)
      yield* play.expect(total).toHaveText('4 séances depuis le dim. 1 juin 2025')
      yield* play.expect(lineOf('2 séances · 63 km · 3 h')).toHaveAttribute('class', 'sub')
      yield* play.expect(lineOf('2 séances · 8 km · 1 h')).toHaveAttribute('class', 'sub')
      yield* play
        .expect(HtmlLocator.role('row', { name: /Sortie longue/u }))
        .toHaveText('sam. 14 mars 08:47Sortie longueCourse à pied21,11:50:005:12 /km148180210')
      // No name: the sport's; not on foot: a speed, not a pace
      yield* play
        .expect(HtmlLocator.role('row', { name: /2 janv\./u }))
        .toHaveText('ven. 2 janv. 18:05VéloVélo421:30:0028,4 km/h131––')
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Sortie longue' }))
        .toHaveAttribute('href', '/activities/31')
      // A phone's card shows the name, the day and the sport, then km (with its unit), time, pace
      const long = HtmlLocator.role('row', { name: /Sortie longue/u })
      yield* play.expect(Locator.inside(long, Locator.className('s-fact'))).toHaveCount(3)
      yield* play.expect(Locator.inside(long, Locator.attr('data-unit'))).toHaveText('21,1')
      // No distance: no unit after the dash
      yield* play
        .expect(
          Locator.inside(HtmlLocator.role('row', { name: /1 juin/u }), Locator.attr('data-unit'))
        )
        .toBeAbsent()
    }).pipe(over(serverOf(all)))
  )

  test.effect('offers each sport as a link to the page with its search', () =>
    Effect.gen(function* () {
      const play = yield* pageAt()
      yield* play
        .expect(sportLink('Tout (4)'))
        .toHaveAttributes({ href: '/activities', class: 'on', 'aria-current': 'page' })
      yield* play.expect(sportLink('Course à pied (2)')).toHaveAttributes({
        href: '/activities?sport=running',
        class: false,
        'aria-current': false,
      })
      yield* play
        .expect(sportLink('Renfo (1)'))
        .toHaveAttribute('href', '/activities?sport=strength_training')
    }).pipe(over(serverOf(all)))
  )

  test.effect('shows one sport when the URL asks, and another when it changes', () =>
    Effect.gen(function* () {
      const play = yield* pageAt('running')
      yield* play.expect(rows).toHaveCount(2)
      yield* play.expect(total).toHaveText('2 Course à pied depuis le mar. 28 oct. 2025')
      yield* play
        .expect(sportLink('Course à pied (2)'))
        .toHaveAttributes({ class: 'on', 'aria-current': 'page' })
      yield* play
        .expect(sportLink('Tout (4)'))
        .toHaveAttributes({ class: false, 'aria-current': false })
      // What following the Vélo link does: the route's search changes, the page stays
      play.root.setProps({ route: AppRoute.Activities({ search: { sport: 'cycling' } }) })
      yield* play.expect(rows).toHaveCount(1)
      yield* play
        .expect(sportLink('Vélo (1)'))
        .toHaveAttributes({ class: 'on', 'aria-current': 'page' })
      yield* play.expect(sportLink('Course à pied (2)')).toHaveAttribute('aria-current', false)
    }).pipe(over(serverOf(all)))
  )

  test.effect('points to the Garmin connection when there is no activity', () =>
    Effect.gen(function* () {
      const play = yield* pageAt()
      yield* play.expect(total).toHaveText('0 séances')
      yield* play
        .expect(Locator.className('note'))
        .toHaveText('Aucune séance pour l’instant : connecte Garmin sur la page Connexion Garmin.')
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Connexion Garmin' }))
        .toHaveAttribute('href', '/garmin')
      yield* play.expect(Locator.tag('section')).toBeAbsent()
    }).pipe(over(serverOf([])))
  )

  test.effect('waits for the activities', () =>
    Effect.gen(function* () {
      const play = yield* pageAt()
      yield* play.expect(Locator.text('Chargement…')).toExist()
      yield* play.expect(filter).toBeAbsent()
    }).pipe(
      over(apiOf({ Activities: () => Effect.never }).pipe(Layer.provideMerge(TestHost.layer())))
    )
  )

  test.effect('says when the activities do not load', () =>
    Effect.gen(function* () {
      const play = yield* pageAt()
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('Les séances ne se chargent pas.')
    }).pipe(
      over(
        apiOf({
          Activities: () =>
            Effect.fail(new Refused({ status: 500, message: 'The server could not answer.' })),
        }).pipe(Layer.provideMerge(TestHost.layer()))
      )
    )
  )

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(ActivitiesPage, {
        route: AppRoute.Activities({ search: { sport: 'running' } }),
      })
      assert.include(result.html, 'Sortie longue')
      assert.notInclude(result.html, '/activities/30')
      assert.include(result.adopted, '/ActivitiesPage')
    }).pipe(over(serverOf(all)))
  )
})
