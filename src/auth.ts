import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import { link, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { Clock, Config, Context, Effect, Layer, Predicate, Semaphore } from 'effect'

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

const isCode = (error: unknown, code: string) =>
  Predicate.hasProperty(error, 'code') && error.code === code

export type Session = { readonly value: string; readonly maxAge: number }
// Why a new password was refused
export type Refusal = 'empty' | 'exists' | 'wrong' | 'throttled'

// The times of the last minute's wrong passwords, per client and in all ('')
export const failureLog = () => {
  const times = new Map<string, Array<number>>()
  const recent = (key: string, now: number) =>
    (times.get(key) ?? []).filter((time) => time > now - WINDOW_MS)
  return {
    blocked: (client: string, now: number) =>
      recent(client, now).length >= PER_CLIENT || recent('', now).length >= IN_ALL,
    record: (client: string, now: number) => {
      for (const key of [client, '']) times.set(key, [...recent(key, now), now])
      // The clients without a failure in the last minute are forgotten
      for (const [key, list] of times) {
        if (list.every((time) => time <= now - WINDOW_MS)) times.delete(key)
      }
    },
    size: () => times.size,
  }
}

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
      const path = yield* Config.String('PASSWORD_PATH').pipe(
        Config.withDefault(join('.tokens', 'password'))
      )
      // No file: no password yet. Any other error (a mis-owned volume) stops the app rather than
      // offering /setup again.
      let hash = yield* Effect.promise(() =>
        readFile(path, 'utf8').then(
          (text) => text.trim() || undefined,
          (error: unknown) => {
            if (isCode(error, 'ENOENT')) return undefined
            throw error
          }
        )
      )
      const digest = (token: string) => createHash('sha256').update(token).digest()
      const keyOf = (of: string) =>
        createHash('sha256').update(`garmin web session\0${of}`).digest()
      // When the browsers were last logged out (ms), kept beside the password: a session issued
      // until then (its expiry less SESSION_MS) is refused, even a copy of its cookie
      const loggedOutPath = join(dirname(path), 'logged-out')
      let loggedOutAt = yield* Effect.promise(() =>
        readFile(loggedOutPath, 'utf8').then(
          (text) => Number(text.trim()) || Number.NEGATIVE_INFINITY,
          (error: unknown) => {
            if (isCode(error, 'ENOENT')) return Number.NEGATIVE_INFINITY
            throw error
          }
        )
      )
      let sessionKey = hash === undefined ? undefined : keyOf(hash)
      const sign = (key: Buffer, expiry: string) =>
        createHmac('sha256', key).update(expiry).digest('base64url')
      let accepted: Buffer | undefined
      const adopt = (next: string) => {
        hash = next
        sessionKey = keyOf(next)
        accepted = undefined
      }
      // Beside the target then moved over it: never half a hash. `link` refuses an existing
      // target, so only one first password can win.
      const store = (next: string, { replace }: { readonly replace: boolean }) =>
        Effect.promise(async () => {
          await mkdir(dirname(path), { recursive: true, mode: 0o700 })
          const partial = join(dirname(path), `.password.${randomUUID()}`)
          await writeFile(partial, `${next}\n`, { mode: 0o600 })
          try {
            if (replace) {
              await rename(partial, path)
              return true
            }
            return await link(partial, path).then(
              () => true,
              (error: unknown) => {
                if (isCode(error, 'EEXIST')) return false
                throw error
              }
            )
          } finally {
            await rm(partial, { force: true })
          }
        })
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
        if (current === undefined) return 'wrong' satisfies Verdict
        checking += 1
        const ok = yield* Effect.promise(() => verifyPassword(current, password)).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              checking -= 1
            })
          )
        )
        // Changed meanwhile: the password checked is no longer the one
        if (ok) return hash === current ? ('ok' satisfies Verdict) : ('wrong' satisfies Verdict)
        failures.record(client, now)
        yield* Effect.sleep('1 second')
        return 'wrong' satisfies Verdict
      })

      // No password yet: no session either (an empty key would sign anything)
      const issueSession = Effect.map(Clock.currentTimeMillis, (now): Session => {
        const expiry = String(now + SESSION_MS)
        const key = sessionKey ?? keyOf(randomUUID())
        return { value: `${expiry}.${sign(key, expiry)}`, maxAge: SESSION_DAYS * 86_400 }
      })

      const setup = Effect.fn('Auth.setup')(function* (password: string) {
        if (hash !== undefined) return 'exists' satisfies Refusal
        // Any length but none: the password is the MCP's bearer token too
        if (password === '') return 'empty' satisfies Refusal
        const next = yield* Effect.promise(() => hashPassword(password))
        if (!(yield* store(next, { replace: false }))) {
          // Chosen meanwhile by another process: that one stands
          const other = yield* Effect.promise(() => readFile(path, 'utf8').catch(() => ''))
          if (other.trim() !== '') adopt(other.trim())
          return 'exists' satisfies Refusal
        }
        adopt(next)
        return yield* issueSession
      }, writing.withPermits(1))

      const change = Effect.fn('Auth.change')(function* (
        current: string,
        next: string,
        client: string
      ) {
        const verdict = yield* verify(current, client)
        if (verdict !== 'ok') return verdict
        if (next === '') return 'empty' satisfies Refusal
        const stored = yield* Effect.promise(() => hashPassword(next))
        yield* store(stored, { replace: true })
        adopt(stored)
        return yield* issueSession
      }, writing.withPermits(1))

      return {
        verify,
        hasPassword: Effect.sync(() => hash !== undefined),
        setup,
        change,
        verifyBearer: (token, client) =>
          accepted !== undefined && timingSafeEqual(accepted, digest(token))
            ? Effect.succeed<Verdict>('ok')
            : verify(token, client).pipe(
                Effect.tap((verdict) =>
                  Effect.sync(() => {
                    if (verdict === 'ok') accepted = digest(token)
                  })
                )
              ),
        issueSession,
        verifySession: (value) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            const parts = value.split('.')
            const [expiry, signature] = parts
            if (
              parts.length !== 2 ||
              sessionKey === undefined ||
              expiry === undefined ||
              signature === undefined ||
              !/^\d+$/u.test(expiry)
            ) {
              return false
            }
            const expected = Buffer.from(sign(sessionKey, expiry))
            const given = Buffer.from(signature)
            return (
              expected.length === given.length &&
              timingSafeEqual(expected, given) &&
              Number(expiry) > now &&
              Number(expiry) - SESSION_MS > loggedOutAt
            )
          }),
        logout: Effect.gen(function* () {
          const now = yield* Clock.currentTimeMillis
          yield* Effect.promise(async () => {
            await mkdir(dirname(path), { recursive: true, mode: 0o700 })
            const partial = join(dirname(path), `.logged-out.${randomUUID()}`)
            await writeFile(partial, `${now}\n`, { mode: 0o600 })
            await rename(partial, loggedOutPath)
          })
          loggedOutAt = now
        }),
      }
    })
  )
}
