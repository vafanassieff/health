import { Effect, Schema } from 'effect'
import { Route } from 'effect/ui'

import { BODY_PERIODS, NUTRITION_SPANS, RUNS_SPANS, SLEEP_PERIODS } from '../api/periods.ts'
import type { Feature } from '../features.ts'

// The app's pages: one route a page, its params and search decoded here. A search value that
// does not decode is dropped from the URL; a default is never printed.

const withDefault = <S extends Schema.Top>(schema: S, value: S['Encoded']) =>
  schema.pipe(Schema.withDecodingDefaultKey(Effect.succeed(value)))

const LibraryChoice = Schema.String.check(Schema.isPattern(/^[a-z-]{1,40}$/u))

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
export const AppRoute = Route.union({
  Home: Route.make('/'),
  Activities: Route.make('/activities', {
    search: { sport: Schema.optional(Schema.String.check(Schema.isPattern(/^[a-z_]{1,40}$/u))) },
  }),
  Activity: Route.make('/activities/:id', {
    params: { id: Schema.String.check(Schema.isPattern(/^\d{1,20}$/u)) },
  }),
  Runs: Route.make('/runs', { search: { span: withDefault(Schema.Literals(RUNS_SPANS), 26) } }),
  Sleep: Route.make('/sleep', {
    search: { days: withDefault(Schema.Literals(SLEEP_PERIODS), 30) },
  }),
  Races: Route.make('/races', {
    // What an upload was refused for (see server/upload.ts)
    search: { error: Schema.optional(Schema.String), detail: Schema.optional(Schema.String) },
  }),
  Race: Route.make('/races/:slug', { params: { slug: Schema.String } }),
  Body: Route.make('/body', { search: { days: withDefault(Schema.Literals(BODY_PERIODS), 30) } }),
  Strength: Route.make('/renfo', {
    search: { variant: withDefault(Schema.Literals(['gym', 'maison']), 'gym') },
  }),
  StrengthSession: Route.make('/renfo/seance', {
    search: {
      source: withDefault(Schema.Literals(['program', 'home']), 'program'),
      id: withDefault(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9-]{1,40}$/u)), 'A'),
      variant: withDefault(Schema.Literals(['gym', 'maison']), 'gym'),
    },
  }),
  StrengthExercises: Route.make('/renfo/exercices'),
  // What the exercise library is asked (see strength/library.ts)
  StrengthMoves: Route.make('/renfo/bibliotheque', {
    search: {
      muscle: Schema.optional(LibraryChoice),
      equipment: Schema.optional(LibraryChoice),
      q: Schema.optional(Schema.Trim.check(Schema.isBetweenLength(1, 80))),
    },
  }),
  Nutrition: Route.make('/nutrition', {
    search: { days: withDefault(Schema.Literals(NUTRITION_SPANS), 90) },
  }),
  Caffeine: Route.make('/cafe'),
  Garmin: Route.make('/garmin', {
    // What the Withings callback came to (see server/withings.ts)
    search: {
      withings: Schema.optional(Schema.Literals(['connected', 'denied', 'failed', 'off'])),
    },
  }),
  Access: Route.make('/access'),
  Settings: Route.make('/settings'),
  Password: Route.make('/password', {
    search: { error: Schema.optional(Schema.String), changed: Schema.optional(Schema.String) },
  }),
  Login: Route.make('/login', {
    search: { next: Schema.optional(Schema.String), error: Schema.optional(Schema.String) },
  }),
  Setup: Route.make('/setup', { search: { error: Schema.optional(Schema.String) } }),
  NotFound: Route.make('/*'),
})

export type AppRoute = typeof AppRoute.Type

// The optional part of the app a page belongs to (see features.ts): not found while it is off
export const FEATURE_OF: Partial<Record<AppRoute['_tag'], Feature>> = {
  Races: 'races',
  Race: 'races',
  Body: 'body',
  Strength: 'strength',
  StrengthSession: 'strength',
  StrengthExercises: 'strength',
  StrengthMoves: 'strength',
  Nutrition: 'nutrition',
  Caffeine: 'caffeine',
}

// The pages without the app's chrome: before any login
export const BARE: ReadonlySet<AppRoute['_tag']> = new Set(['Login', 'Setup'])
