import { Array as Arr, DateTime, Option, Schema, String as Str } from 'effect'

// Strava, without I/O: the authorization URL, the tokens, which activities go, what an upload's
// answer says, and the record of each one sent (data/strava/<activityId>.json).
//
// The app sends the watch's activities to Strava itself, in place of Garmin Connect's own link,
// which sends everything: an activity goes when it started after the connection, has its FIT file,
// and is sport (breathing and meditation stay off). Each is sent once: its record says so, and
// Strava refuses a file it already has (a duplicate, kept as such).

const AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize'
// Uploads only: the app reads nothing from Strava
const SCOPE = 'activity:write'

export const authorizeUrl = ({
  clientId,
  redirectUri,
  state,
}: {
  readonly clientId: string
  readonly redirectUri: string
  readonly state: string
}) => {
  const url = new URL(AUTHORIZE_URL)
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    approval_prompt: 'auto',
    scope: SCOPE,
    state,
  }).toString()
  return url.toString()
}

// Whether the user granted the uploads (the callback's `scope`, comma separated): Strava's consent
// page lets them untick it
export const grantsUpload = (scope: string | null) =>
  Arr.contains(Str.split(scope ?? '', ','), SCOPE)

export const StravaTokensJson = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  // ISO 8601
  expires_at: Schema.String,
  athlete_id: Schema.NullOr(Schema.String),
})
export type StravaTokens = typeof StravaTokensJson.Type

const TokenAnswer = Schema.Struct({
  access_token: Schema.String,
  refresh_token: Schema.String,
  // Unix seconds
  expires_at: Schema.Finite,
  // With the code's answer, not a refresh's
  athlete: Schema.optional(Schema.NullOr(Schema.Struct({ id: Schema.Finite }))),
})
const decodeTokenAnswer = Schema.decodeUnknownOption(TokenAnswer)

// The token endpoint's answer as the tokens; a refresh's has no athlete: `athlete` is the saved one
export const tokensOf = (answer: unknown, athlete: string | null): StravaTokens | null =>
  Option.match(decodeTokenAnswer(answer), {
    onNone: () => null,
    onSome: (tokens) => ({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: DateTime.formatIso(DateTime.makeUnsafe(tokens.expires_at * 1000)),
      athlete_id: tokens.athlete ? String(tokens.athlete.id) : athlete,
    }),
  })

// An access token lives 6 hours: refreshed 15 minutes before it expires (an unreadable expiry: now)
export const expiresSoon = (tokens: Pick<StravaTokens, 'expires_at'>, nowMs: number) => {
  const expiry = Date.parse(tokens.expires_at)
  return Number.isNaN(expiry) || expiry - nowMs < 15 * 60 * 1000
}

// Connect's activity types that are not sport, kept off Strava
export const KEPT_OFF: ReadonlyArray<string> = ['breathwork', 'meditation']

// An activity as its row has it (see tables.ts)
export interface Candidate {
  readonly id: number
  readonly name: string | null
  readonly sport: string
  readonly fit_sub_sport: string | null
  readonly start_time: string
  readonly day: string
}

// Whether it goes: started at or after the connection, and sport (a FIT file without its Connect
// summary says breathing in its sub-sport)
export const sendable = (activity: Candidate, since: string) =>
  Date.parse(activity.start_time) >= Date.parse(since) &&
  !Arr.contains(KEPT_OFF, activity.sport) &&
  activity.fit_sub_sport !== 'breathing'

const UploadAnswer = Schema.Struct({
  id: Schema.Finite,
  error: Schema.optional(Schema.NullOr(Schema.String)),
  activity_id: Schema.optional(Schema.NullOr(Schema.Finite)),
})
const decodeUpload = Schema.decodeUnknownOption(UploadAnswer)

// What Strava made of a file, once it settled it
export type Settled =
  // The activity it made
  | { readonly _tag: 'Done'; readonly strava_id: number }
  // It already had it (Garmin Connect's link sent it, or this app did)
  | { readonly _tag: 'Duplicate'; readonly strava_id: number | null }
  // It could not read the file: the same file fails the same
  | { readonly _tag: 'Refused'; readonly error: string }

// Still processing: asked again by its id
export type Verdict = Settled | { readonly _tag: 'Processing'; readonly upload_id: number }

// An upload's error: a duplicate (« 123.fit duplicate of activity 456 », sometimes inside a link),
// or a refusal
const settledError = (error: string): Settled => {
  if (!/duplicate/iu.test(error)) {
    return { _tag: 'Refused', error: Str.slice(0, 200)(error) }
  }
  const original = /duplicate of\D*(\d+)/iu.exec(error)
  return { _tag: 'Duplicate', strava_id: original === null ? null : Number(original[1]) }
}

// An upload's answer (its creation's or its status'), null when it is not one
export const verdictOf = (answer: unknown): Verdict | null =>
  Option.match(decodeUpload(answer), {
    onNone: () => null,
    onSome: ({ id, error, activity_id: activity }): Verdict => {
      if (error !== undefined && error !== null && error !== '') {
        return settledError(error)
      }
      return activity === undefined || activity === null
        ? { _tag: 'Processing', upload_id: id }
        : { _tag: 'Done', strava_id: activity }
    },
  })

// data/strava/<activityId>.json: one record per activity sent, kept across rebuilds (never ingested)
export const SentJson = Schema.Struct({
  // Garmin Connect's activity id
  activity_id: Schema.Finite,
  name: Schema.NullOr(Schema.String),
  sport: Schema.String,
  day: Schema.String,
  result: Schema.Literals(['sent', 'duplicate', 'refused']),
  strava_id: Schema.NullOr(Schema.Finite),
  // Why Strava refused the file
  error: Schema.NullOr(Schema.String),
  // ISO 8601: when it was sent
  at: Schema.String,
})
export type Sent = typeof SentJson.Type

const RESULTS: Record<Settled['_tag'], Sent['result']> = {
  Done: 'sent',
  Duplicate: 'duplicate',
  Refused: 'refused',
}

// An activity and what Strava made of it, as the record kept
export const sentOf = (activity: Candidate, settled: Settled, at: string): Sent => ({
  activity_id: activity.id,
  name: activity.name,
  sport: activity.sport,
  day: activity.day,
  result: RESULTS[settled._tag],
  strava_id: settled._tag === 'Refused' ? null : settled.strava_id,
  error: settled._tag === 'Refused' ? settled.error : null,
  at,
})
