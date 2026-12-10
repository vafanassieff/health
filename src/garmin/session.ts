import {
  Config,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Semaphore,
} from 'effect'
import { HttpClient } from 'effect/http'

import { writeAtomic } from '../files.ts'

import { GarminError, NotLoggedIn } from './errors.ts'
import type { RateLimited } from './errors.ts'
import { expiresAt, expiresSoon, refresh, TokensJson } from './sso.ts'
import type { Tokens } from './sso.ts'

// The Garmin session, the only secret the app keeps of the account: its tokens, in their own file
// (GARMIN_SESSION_PATH, 0600 in a 0700 directory), never in SQLite (the MCP's SQL reads it) nor in
// data/, never logged. The password is never stored: once Garmin refuses the refresh token, log in
// again (/garmin, or `pnpm garmin login`).

const AccountJson = Schema.Struct({
  display_name: Schema.String,
  full_name: Schema.NullOr(Schema.String),
})
export type Account = typeof AccountJson.Type

export const SavedJson = Schema.Struct({
  ...TokensJson.fields,
  account: Schema.optional(Schema.NullOr(AccountJson)),
  saved_at: Schema.optional(Schema.String),
})
export type Saved = typeof SavedJson.Type

const SavedFile = Schema.fromJsonString(SavedJson)
const decode = Schema.decodeUnknownOption(SavedFile)
const encode = Schema.encodeEffect(SavedFile)

export const LOGIN_HINT = 'log in again on the web app (/garmin) or with `pnpm garmin login`'

export class GarminSession extends Context.Service<
  GarminSession,
  {
    readonly path: string
    // The saved session, none without a file (or an unreadable one)
    readonly load: Effect.Effect<Option.Option<Saved>>
    readonly save: (tokens: Tokens, account: Account | null) => Effect.Effect<Saved, GarminError>
    readonly clear: Effect.Effect<void, GarminError>
    // A valid access token, refreshed (and saved) when it expires within 15 minutes, or when it
    // is `rejected` (the API's 401) and no other call refreshed it meanwhile
    readonly accessToken: (options?: {
      readonly rejected?: string
    }) => Effect.Effect<string, NotLoggedIn | RateLimited | GarminError>
  }
>()('health/GarminSession') {
  static readonly layer = Layer.effect(
    GarminSession,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const http = yield* HttpClient.HttpClient
      const path = yield* Config.String('GARMIN_SESSION_PATH').pipe(
        Config.withDefault((yield* Path.Path).join('.tokens', 'garmin.json'))
      )
      // One refresh at a time: the refresh token may be single-use
      const lock = yield* Semaphore.make(1)

      const load = fs.readFileString(path).pipe(
        Effect.map(decode),
        Effect.orElseSucceed(() => Option.none<Saved>())
      )

      const save = Effect.fn('GarminSession.save')(
        function* (tokens: Tokens, account: Account | null) {
          const saved: Saved = {
            di_token: tokens.di_token,
            di_refresh_token: tokens.di_refresh_token,
            di_client_id: tokens.di_client_id,
            account,
            saved_at: DateTime.formatIso(yield* DateTime.now),
          }
          // Created 0600, then moved over the previous one: never half written, never readable
          yield* writeAtomic(fs, path, yield* encode(saved), { mode: 0o600, dirMode: 0o700 })
          return saved
        },
        Effect.mapError(
          (error) => new GarminError({ message: `saving the session: ${error.message}` })
        )
      )

      const clear = fs
        .remove(path, { force: true })
        .pipe(
          Effect.mapError(
            (error) => new GarminError({ message: `forgetting the session: ${error.message}` })
          )
        )

      // Another process (a CLI's sync beside the app) may have refreshed the same token first,
      // Garmin then refusing it here: its new session is in the file
      const refreshedElsewhere = Effect.fnUntraced(function* (saved: Saved, refused: NotLoggedIn) {
        const current = yield* load
        const now = yield* DateTime.now
        if (
          Option.isSome(current) &&
          current.value.di_refresh_token !== saved.di_refresh_token &&
          !expiresSoon(current.value, now)
        ) {
          return current.value.di_token
        }
        return yield* new NotLoggedIn({ message: `${refused.message}: ${LOGIN_HINT}` })
      })

      const refreshed = Effect.fnUntraced(function* (saved: Saved, fresh: Tokens) {
        yield* save(fresh, saved.account ?? null)
        const until = expiresAt(fresh.di_token).pipe(
          Option.map(DateTime.formatIso),
          Option.getOrElse(() => '?')
        )
        yield* Effect.logInfo(`Garmin session refreshed, valid until ${until}`)
        return fresh.di_token
      })

      const accessToken = Effect.fn('GarminSession.accessToken')(function* (options?: {
        readonly rejected?: string
      }) {
        const saved = yield* load
        if (Option.isNone(saved)) {
          return yield* new NotLoggedIn({ message: `no Garmin session: ${LOGIN_HINT}` })
        }
        const now = yield* DateTime.now
        const rejected = options?.rejected === saved.value.di_token
        if (!rejected && !expiresSoon(saved.value, now)) {
          return saved.value.di_token
        }
        return yield* refresh(saved.value).pipe(
          Effect.provideService(HttpClient.HttpClient, http),
          Effect.flatMap((fresh) => refreshed(saved.value, fresh)),
          Effect.catchTag('NotLoggedIn', (refused) => refreshedElsewhere(saved.value, refused))
        )
      }, lock.withPermits(1))

      return GarminSession.of({ path, load, save, clear, accessToken })
    })
  )
}
