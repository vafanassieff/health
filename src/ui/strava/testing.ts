import type { StravaView } from '../../api/views.ts'

// A made-up Strava connection for the pages' tests: not set up, unless `over` says otherwise

export const stravaOf = (over: Partial<StravaView> = {}): StravaView => ({
  configured: false,
  athlete_id: null,
  connected_at: null,
  saved_at: null,
  kept_off: ['breathwork', 'meditation'],
  last: null,
  recent: [],
  callback_domain: 'health.example',
  ...over,
})

export const connectedOf = (over: Partial<StravaView> = {}): StravaView =>
  stravaOf({
    configured: true,
    athlete_id: '4242',
    connected_at: '2026-10-31T00:00:00.000Z',
    saved_at: '2026-11-18T13:03:00.000Z',
    ...over,
  })
