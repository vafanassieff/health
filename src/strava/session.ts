import {
  Clock,
  Config,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Redacted,
  Ref,
  Schema,
  Semaphore,
  Array as Arr,
} from 'effect'
import { SecureRandom } from 'effect/crypto'
import { HttpClient, HttpClientRequest } from 'effect/http'

import { writeAtomic } from '../files.ts'

import { StravaError, StravaLoggedOut, stravaCall, TOKEN_URL } from './client.ts'
import { authorizeUrl, expiresSoon, StravaTokensJson, tokensOf } from './upload.ts'
import type { StravaTokens } from './upload.ts'

// The Strava account, connected with OAuth 2 from /garmin: the app's Strava API application
// (STRAVA_CLIENT_ID, STRAVA_CLIENT_SECRET; without them Strava is off) and the user's tokens, in
// their own file (STRAVA_SESSION_PATH, 0600 in a 0700 directory), never in SQLite nor in data/,
// never logged. connected_at is when the user connected: only activities started since then are
// sent. A refresh may hand a new refresh token: it is saved before the new access token is used,
// one refresh at a time.

const SavedJson = Schema.Struct({
  ...StravaTokensJson.fields,
  // ISO 8601
  connected_at: Schema.String,
  saved_at: Schema.String,
})
export type Saved = typeof SavedJson.Type

const SavedFile = Schema.fromJsonString(SavedJson)
const decode = Schema.decodeUnknownOption(SavedFile)
const encode = Schema.encodeEffect(SavedFile)

const CONNECT_HINT = 'connect Strava again on the web app (/garmin)'
// The user's consent takes a few minutes at most
const PENDING_FOR_MS = 10 * 60 * 1000

// What needs the API application
export interface StravaApp {
  // Strava's consent page, coming back to `redirectUri` with a state asked once, 10 minutes
  readonly authorize: (redirectUri: string) => Effect.Effect<string>
  // The code Strava came back with, traded for the tokens, saved
  readonly connect: (callback: {
    readonly code: string
    readonly state: string
  }) => Effect.Effect<Saved, StravaError>
  // A valid access token, refreshed (and saved) when it expires within 15 minutes, or when it is
  // `rejected` (a call's 401) and no other call refreshed it meanwhile
  readonly accessToken: (options?: {
    readonly rejected?: string
  }) => Effect.Effect<string, StravaLoggedOut | StravaError>
}

export class StravaSession extends Context.Service<
  StravaSession,
  {
    // The saved session, none without a file (or an unreadable one)
    readonly load: Effect.Effect<Option.Option<Saved>>
    readonly clear: Effect.Effect<void, StravaError>
    // None: no API application configured, Strava is off
    readonly app: Option.Option<StravaApp>
  }
>()('strava/StravaSession') {
  static readonly layer = Layer.effect(
    StravaSession,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const http = yield* HttpClient.HttpClient
      const random = yield* SecureRandom.SecureRandom
      const path = yield* Config.String('STRAVA_SESSION_PATH').pipe(
        Config.withDefault((yield* Path.Path).join('.tokens', 'strava.json'))
      )
      const credentials = yield* Config.option(
        Config.all({
          clientId: Config.String('STRAVA_CLIENT_ID'),
          clientSecret: Config.Redacted('STRAVA_CLIENT_SECRET'),
        })
      )
      const lock = yield* Semaphore.make(1)
      const pending = yield* Ref.make(new Map<string, number>())

      const load = fs.readFileString(path).pipe(
        Effect.map(decode),
        Effect.orElseSucceed(() => Option.none<Saved>())
      )

      const save = Effect.fn('StravaSession.save')(
        function* (tokens: StravaTokens, connectedAt: string) {
          const saved: Saved = {
            ...tokens,
            connected_at: connectedAt,
            saved_at: DateTime.formatIso(yield* DateTime.now),
          }
          yield* writeAtomic(fs, path, yield* encode(saved), { mode: 0o600, dirMode: 0o700 })
          return saved
        },
        Effect.mapError(
          (error) =>
            new StravaError({ message: `saving the session: ${error.message}`, refused: false })
        )
      )

      const clear = fs.remove(path, { force: true }).pipe(
        Effect.mapError(
          (error) =>
            new StravaError({
              message: `forgetting the session: ${error.message}`,
              refused: false,
            })
        )
      )

      const app = Option.map(credentials, ({ clientId, clientSecret }): StravaApp => {
        const secret = Redacted.value(clientSecret)

        // The token endpoint's answer as tokens; `athlete`: the one a refresh does not repeat
        const requestToken = Effect.fnUntraced(function* (
          params: Readonly<Record<string, string>>,
          athlete: string | null
        ) {
          const answer = yield* stravaCall(
            http,
            `token (${params['grant_type'] ?? ''})`,
            HttpClientRequest.post(TOKEN_URL).pipe(
              HttpClientRequest.bodyUrlParams({
                client_id: clientId,
                client_secret: secret,
                ...params,
              })
            )
          ).pipe(
            // The token endpoint takes no bearer: its 401 is a refusal like its 400
            Effect.catchTag('StravaRejected', (error) =>
              Effect.fail(new StravaError({ message: error.message, refused: true }))
            )
          )
          const tokens = tokensOf(answer, athlete)
          if (tokens === null) {
            return yield* new StravaError({
              message: 'token: an answer without tokens',
              refused: false,
            })
          }
          return tokens
        })

        const authorize = Effect.fn('StravaSession.authorize')(function* (redirectUri: string) {
          const state = yield* random.uuidV4()
          const now = yield* Clock.currentTimeMillis
          yield* Ref.update(
            pending,
            (map) =>
              new Map([
                ...Arr.filter([...map], ([, until]) => until > now),
                [state, now + PENDING_FOR_MS],
              ])
          )
          return authorizeUrl({ clientId, redirectUri, state })
        })

        const connect = Effect.fn('StravaSession.connect')(function* (callback: {
          readonly code: string
          readonly state: string
        }) {
          const now = yield* DateTime.now
          // Asked once: taken out as it is read
          const until = yield* Ref.modify(pending, (map) => {
            const found = map.get(callback.state)
            const rest = new Map(map)
            rest.delete(callback.state)
            return [found, rest]
          })
          if (until === undefined || until < DateTime.toEpochMillis(now)) {
            return yield* new StravaError({
              message: 'this connection expired or was not asked here: connect again',
              refused: true,
            })
          }
          const tokens = yield* requestToken(
            { grant_type: 'authorization_code', code: callback.code },
            null
          )
          // Connecting again over a session (one Strava refused): what was recorded since the
          // first connection still goes
          const connectedAt = Option.match(yield* load, {
            onNone: () => DateTime.formatIso(now),
            onSome: (previous) => previous.connected_at,
          })
          const saved = yield* save(tokens, connectedAt)
          yield* Effect.logInfo(`Strava: connected athlete ${saved.athlete_id ?? '?'}`)
          return saved
        })

        const loggedOut = (message: string) =>
          new StravaLoggedOut({ message: `${message}: ${CONNECT_HINT}` })

        // Another process may have refreshed it first: its session is in the file
        const refreshedElsewhere = Effect.fnUntraced(function* (saved: Saved, refused: string) {
          const current = yield* load
          if (
            Option.isSome(current) &&
            current.value.refresh_token !== saved.refresh_token &&
            !expiresSoon(current.value, yield* Clock.currentTimeMillis)
          ) {
            return current.value.access_token
          }
          return yield* loggedOut(`Strava refused the refresh (${refused})`)
        })

        const refreshed = Effect.fnUntraced(function* (saved: Saved, tokens: StravaTokens) {
          const fresh = yield* save(tokens, saved.connected_at)
          yield* Effect.logInfo(`Strava session refreshed, valid until ${fresh.expires_at}`)
          return fresh.access_token
        })

        const accessToken = Effect.fn('StravaSession.accessToken')(function* (options?: {
          readonly rejected?: string
        }) {
          const saved = yield* load
          if (Option.isNone(saved)) {
            return yield* loggedOut('no Strava session')
          }
          const rejected = options?.rejected === saved.value.access_token
          if (!rejected && !expiresSoon(saved.value, yield* Clock.currentTimeMillis)) {
            return saved.value.access_token
          }
          return yield* requestToken(
            { grant_type: 'refresh_token', refresh_token: saved.value.refresh_token },
            saved.value.athlete_id
          ).pipe(
            Effect.flatMap((tokens) => refreshed(saved.value, tokens)),
            // A failure Strava did not refuse (an outage) is not a logout
            Effect.catchTag(
              'StravaError',
              (error): Effect.Effect<string, StravaLoggedOut | StravaError> =>
                error.refused ? refreshedElsewhere(saved.value, error.message) : Effect.fail(error)
            )
          )
        }, lock.withPermits(1))

        return { authorize, connect, accessToken }
      })

      return StravaSession.of({ load, clear, app })
    })
  ).pipe(Layer.provide(SecureRandom.layerWebCrypto))
}
