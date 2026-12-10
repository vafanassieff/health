// oxlint-disable-next-line effecttsgo/node-builtin-import -- effect/crypto has no guaranteed constant-time compare
import { timingSafeEqual } from 'node:crypto'

import {
  Clock,
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Semaphore,
  Array as Arr,
  String as Str,
  pipe,
} from 'effect'
import { Digest, Mac, SecureRandom } from 'effect/crypto'
import { Base64Url } from 'effect/encoding'

import { hashPassword, verifyPassword } from './password.ts'

// The single user's password: the MCP's bearer token, and the web app's login, which sets a signed
// session cookie (30 days). Chosen in the web app (/setup) on the first visit, changed on
// /password; only its scrypt hash is kept (see password.ts), in a file of its own beside the
// Garmin session (PASSWORD_PATH, 0600 in a 0700 directory), never in SQLite nor data/.

export const SESSION_COOKIE = 'health_web'
const SESSION_DAYS = 30
const SESSION_MS = SESSION_DAYS * 86_400_000

// Wrong passwords, per minute: 10 per client, 60 in all; and 2 checks at a time (scrypt takes
// 100 ms and 32 MiB of the thread pool each). Past that the check is refused without running.
const WINDOW_MS = 60_000
const PER_CLIENT = 10
const IN_ALL = 60
const AT_ONCE = 2

export type Verdict = 'ok' | 'wrong' | 'throttled'

export type Session = { readonly value: string; readonly maxAge: number }
// Why a new password was refused
export type Refusal = 'empty' | 'exists' | 'wrong' | 'throttled'

// The times of the last minute's wrong passwords, per client and in all ('')
export const failureLog = () => {
  const times = new Map<string, Array<number>>()
  const recent = (key: string, now: number) =>
    Arr.filter(times.get(key) ?? [], (time) => time > now - WINDOW_MS)
  return {
    blocked: (client: string, now: number) =>
      recent(client, now).length >= PER_CLIENT || recent('', now).length >= IN_ALL,
    record: (client: string, now: number) => {
      for (const key of [client, '']) {
        times.set(key, [...recent(key, now), now])
      }
      // The clients without a failure in the last minute are forgotten
      for (const [key, list] of times) {
        if (Arr.every(list, (time) => time <= now - WINDOW_MS)) {
          times.delete(key)
        }
      }
    },
    size: () => times.size,
  }
}

const encoder = new TextEncoder()

// SHA-256, HMAC and random ids: Web Crypto's, which Node has too
const WebCrypto = Layer.mergeAll(Digest.layerWebCrypto, Mac.layerWebCrypto).pipe(
  Layer.provideMerge(SecureRandom.layerWebCrypto)
)

export class Auth extends Context.Service<
  Auth,
  {
    // A wrong password answers after a second; too many from the client (see clientOf), or in
    // all, and the check is throttled
    readonly verify: (password: string, client: string) => Effect.Effect<Verdict>
    // The MCP's bearer token, the password: the last one accepted is remembered, so each call
    // does not pay scrypt again (nor the throttle)
    readonly verifyBearer: (token: string, client: string) => Effect.Effect<Verdict>
    // The web session: `<expiry ms>.<HMAC>`, keyed from the password's hash (a new password
    // logs every browser out)
    readonly issueSession: Effect.Effect<Session>
    readonly verifySession: (value: string) => Effect.Effect<boolean>
    // Logs every browser out (the MCP's token stays): the sessions issued until now are refused
    readonly logout: Effect.Effect<void>
    // Whether a password was chosen; until then, the app only offers /setup
    readonly hasPassword: Effect.Effect<boolean>
    // The first password, only while there is none (the first one to answer wins: open /setup
    // right after the deploy), and a session for the browser that chose it
    readonly setup: (password: string) => Effect.Effect<Session | Refusal>
    // A new password for the current one (throttled like a login): every other browser and the
    // MCP's remembered token are logged out
    readonly change: (
      current: string,
      next: string,
      client: string
    ) => Effect.Effect<Session | Refusal>
  }
>()('health/Auth') {
  static readonly layer = Layer.effect(
    Auth,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const paths = yield* Path.Path
      const digests = yield* Digest.Digest
      const mac = yield* Mac.Mac
      const random = yield* SecureRandom.SecureRandom
      const path = yield* Config.String('PASSWORD_PATH').pipe(
        Config.withDefault(paths.join('.tokens', 'password'))
      )
      const directory = paths.dirname(path)
      // A file's text, none without the file. Any other error (a mis-owned volume) stops the app
      // rather than offering /setup again.
      const read = (file: string): Effect.Effect<Option.Option<string>> =>
        fs.readFileString(file).pipe(
          Effect.asSome,
          Effect.catchTag('PlatformError', (error) =>
            error.reason._tag === 'NotFound' ? Effect.succeedNone : Effect.die(error)
          )
        )
      // No file, or an empty one: no password yet
      let hash = pipe(
        yield* read(path),
        Option.map(Str.trim),
        Option.filter(Str.isNonEmpty),
        Option.getOrUndefined
      )
      const sha256 = (text: string) => digests.digest(Digest.sha256, encoder.encode(text))
      const keyOf = (of: string) =>
        sha256(`garmin web session\0${of}`).pipe(
          Effect.flatMap((bytes) => Mac.key(Mac.hmacSha256, bytes)),
          Effect.orDie
        )
      // When the browsers were last logged out (ms), kept beside the password: a session issued
      // until then (its expiry less SESSION_MS) is refused, even a copy of its cookie
      const loggedOutPath = paths.join(directory, 'logged-out')
      let loggedOutAt = pipe(
        yield* read(loggedOutPath),
        Option.map((text) => Number(Str.trim(text))),
        Option.filter((at) => at !== 0 && !Number.isNaN(at)),
        Option.getOrElse(() => Number.NEGATIVE_INFINITY)
      )
      let sessionKey = hash === undefined ? undefined : yield* keyOf(hash)
      const sign = (key: Mac.Key, expiry: string) =>
        mac.sign(key, encoder.encode(expiry)).pipe(Effect.map(Base64Url.encode), Effect.orDie)
      let accepted: Uint8Array | undefined
      // The key first: the hash and its key change together
      const adopt = (next: string) =>
        Effect.map(keyOf(next), (key) => {
          hash = next
          sessionKey = key
          accepted = undefined
        })
      // Beside the target then moved over it: never half a hash. `link` refuses an existing
      // target, so only one first password can win.
      const store = Effect.fnUntraced(function* (
        next: string,
        { replace }: { readonly replace: boolean }
      ) {
        yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 })
        const partial = paths.join(directory, `.password.${yield* random.uuidV4()}`)
        yield* fs.writeFileString(partial, `${next}\n`, { mode: 0o600 })
        const placed = replace
          ? Effect.as(fs.rename(partial, path), true)
          : fs.link(partial, path).pipe(
              Effect.as(true),
              Effect.catchTag('PlatformError', (error) =>
                error.reason._tag === 'AlreadyExists' ? Effect.succeed(false) : Effect.fail(error)
              )
            )
        return yield* Effect.ensuring(placed, Effect.orDie(fs.remove(partial, { force: true })))
      }, Effect.orDie)
      const hashed = (password: string) =>
        Effect.provideService(hashPassword(password), SecureRandom.SecureRandom, random)
      const failures = failureLog()
      let checking = 0
      // One setup or change at a time: the file and the memory stay the same password
      const writing = yield* Semaphore.make(1)

      const verify = Effect.fn('Auth.verify')(function* (password: string, client: string) {
        const now = yield* Clock.currentTimeMillis
        if (failures.blocked(client, now) || checking >= AT_ONCE) {
          return 'throttled' satisfies Verdict
        }
        const current = hash
        if (current === undefined) {
          return 'wrong' satisfies Verdict
        }
        checking += 1
        const ok = yield* verifyPassword(current, password).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              checking -= 1
            })
          )
        )
        // Changed meanwhile: the password checked is no longer the one
        if (ok) {
          return hash === current ? ('ok' satisfies Verdict) : ('wrong' satisfies Verdict)
        }
        failures.record(client, now)
        yield* Effect.sleep('1 second')
        return 'wrong' satisfies Verdict
      })

      const issueSession = Effect.gen(function* () {
        const expiry = String((yield* Clock.currentTimeMillis) + SESSION_MS)
        // No password yet: no session either (an empty key would sign anything)
        const key = sessionKey ?? (yield* keyOf(yield* random.uuidV4()))
        return {
          value: `${expiry}.${yield* sign(key, expiry)}`,
          maxAge: SESSION_DAYS * 86_400,
        } satisfies Session
      })

      const setup = Effect.fn('Auth.setup')(function* (password: string) {
        if (hash !== undefined) {
          return 'exists' satisfies Refusal
        }
        // Any length but none: the password is the MCP's bearer token too
        if (password === '') {
          return 'empty' satisfies Refusal
        }
        const next = yield* hashed(password)
        if (!(yield* store(next, { replace: false }))) {
          // Chosen meanwhile by another process: that one stands
          const other = yield* Effect.orElseSucceed(fs.readFileString(path), () => '')
          if (Str.trim(other) !== '') {
            yield* adopt(Str.trim(other))
          }
          return 'exists' satisfies Refusal
        }
        yield* adopt(next)
        return yield* issueSession
      }, writing.withPermits(1))

      const change = Effect.fn('Auth.change')(function* (
        current: string,
        next: string,
        client: string
      ) {
        const verdict = yield* verify(current, client)
        if (verdict !== 'ok') {
          return verdict
        }
        if (next === '') {
          return 'empty' satisfies Refusal
        }
        const stored = yield* hashed(next)
        yield* store(stored, { replace: true })
        yield* adopt(stored)
        return yield* issueSession
      }, writing.withPermits(1))

      return {
        verify,
        hasPassword: Effect.sync(() => hash !== undefined),
        setup,
        change,
        verifyBearer: Effect.fnUntraced(function* (token: string, client: string) {
          const given = yield* sha256(token)
          if (accepted !== undefined && timingSafeEqual(accepted, given)) {
            return 'ok' satisfies Verdict
          }
          const verdict = yield* verify(token, client)
          if (verdict === 'ok') {
            accepted = given
          }
          return verdict
        }),
        issueSession,
        verifySession: Effect.fnUntraced(function* (value: string) {
          const now = yield* Clock.currentTimeMillis
          const parts = Str.split(value, '.')
          const [expiry, signature] = parts
          const key = sessionKey
          if (
            parts.length !== 2 ||
            key === undefined ||
            signature === undefined ||
            !/^\d+$/u.test(expiry)
          ) {
            return false
          }
          const expected = encoder.encode(yield* sign(key, expiry))
          const given = encoder.encode(signature)
          return (
            expected.length === given.length &&
            timingSafeEqual(expected, given) &&
            Number(expiry) > now &&
            Number(expiry) - SESSION_MS > loggedOutAt
          )
        }),
        logout: Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          yield* fs.makeDirectory(directory, { recursive: true, mode: 0o700 })
          const partial = paths.join(directory, `.logged-out.${yield* random.uuidV4()}`)
          yield* fs.writeFileString(partial, `${now}\n`, { mode: 0o600 })
          yield* fs.rename(partial, loggedOutPath)
          loggedOutAt = now
        }).pipe(Effect.orDie),
      }
    })
  ).pipe(Layer.provide(WebCrypto))
}
