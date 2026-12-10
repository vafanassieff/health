import * as NodeServices from '@effect/platform-node/NodeServices'
import { describe, expect, it as test, layer } from '@effect/vitest'
import { Config, ConfigProvider, Effect, FileSystem, Layer, Path, String as Str } from 'effect'

import { over } from '../test/over.ts'

import { Auth, failureLog } from './auth.ts'

const PASSWORD = 'correct horse battery'

// The password's file in a fresh directory, removed with the layer
const passwordDir = Layer.unwrap(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'garmin-auth-' })
    return ConfigProvider.layer(
      ConfigProvider.fromUnknown({ PASSWORD_PATH: path.join(directory, 'session', 'password') })
    )
  })
)

// A file's permissions
const modeOf = (file: string) =>
  Effect.map(
    FileSystem.FileSystem.use((fs) => fs.stat(file)),
    (info) => info.mode & 0o777
  )

// The real clock: a wrong password's second is waited
layer(Auth.layer.pipe(Layer.provideMerge(passwordDir), Layer.provideMerge(NodeServices.layer)), {
  excludeTestServices: true,
})('Auth', (test) => {
  test.effect('takes a first password once, then as bearer token', () =>
    Effect.gen(function* () {
      const auth = yield* Auth
      expect(yield* auth.hasPassword).toBe(false)
      expect(yield* auth.verifyBearer(PASSWORD, 'a')).toBe('wrong')
      expect(yield* auth.setup('')).toBe('empty')
      const session = yield* auth.setup(PASSWORD)
      expect(session).toMatchObject({ maxAge: 30 * 86_400 })
      expect(yield* auth.hasPassword).toBe(true)
      expect(yield* auth.setup('someone else first')).toBe('exists')
      expect(yield* auth.verifyBearer(PASSWORD, 'a')).toBe('ok')
      expect(yield* auth.verifyBearer(PASSWORD, 'a')).toBe('ok')
      const start = performance.now()
      expect(yield* auth.verifyBearer('Correct horse battery', 'a')).toBe('wrong')
      expect(performance.now() - start).toBeGreaterThanOrEqual(1000)
    })
  )

  test.effect('checks 2 passwords at a time, refuses a third meanwhile', () =>
    Effect.gen(function* () {
      const auth = yield* Auth
      const verdicts = yield* Effect.all(
        [auth.verify('nope', 'b'), auth.verify('nope', 'c'), auth.verify(PASSWORD, 'd')],
        { concurrency: 'unbounded' }
      )
      expect(verdicts).toStrictEqual(['wrong', 'wrong', 'throttled'])
      // The remembered bearer is not throttled
      expect(yield* auth.verifyBearer(PASSWORD, 'b')).toBe('ok')
    })
  )

  test.effect('signs the web session, and refuses one altered', () =>
    Effect.gen(function* () {
      const auth = yield* Auth
      const { value, maxAge } = yield* auth.issueSession
      expect(maxAge).toBe(30 * 86_400)
      expect(yield* auth.verifySession(value)).toBe(true)
      const [expiry, signature = ''] = Str.split(value, '.')
      expect(yield* auth.verifySession(`${Number(expiry) + 1}.${signature}`)).toBe(false)
      expect(yield* auth.verifySession(`${expiry}.${Str.slice(signature, 1)}`)).toBe(false)
      expect(yield* auth.verifySession('garbage')).toBe(false)
      expect(yield* auth.verifySession(`${value}.more`)).toBe(false)
    })
  )

  test.effect('logs every browser out, for good', () =>
    Effect.gen(function* () {
      const auth = yield* Auth
      const path = yield* Path.Path
      const before = yield* auth.issueSession
      yield* auth.logout
      yield* Effect.sleep('5 millis')
      const after = yield* auth.issueSession
      expect(yield* auth.verifySession(before.value)).toBe(false)
      expect(yield* auth.verifySession(after.value)).toBe(true)
      // Kept across a restart, 0600
      const again = (value: string) =>
        Auth.use((fresh) => fresh.verifySession(value)).pipe(over(Auth.layer))
      expect(yield* again(before.value)).toBe(false)
      expect(yield* again(after.value)).toBe(true)
      const { PASSWORD_PATH } = yield* Config.all({
        PASSWORD_PATH: Config.String('PASSWORD_PATH'),
      })
      expect(yield* modeOf(path.join(path.dirname(PASSWORD_PATH), 'logged-out'))).toBe(0o600)
    })
  )

  test.effect('changes the password for the current one, logging the others out', () =>
    Effect.gen(function* () {
      const auth = yield* Auth
      const before = yield* auth.issueSession
      expect(yield* auth.change('not it', 'a brand new password', 'e')).toBe('wrong')
      expect(yield* auth.change(PASSWORD, '', 'e')).toBe('empty')
      const after = yield* auth.change(PASSWORD, 'a brand new password', 'e')
      if (typeof after === 'string') {
        throw new TypeError(after)
      }
      expect(yield* auth.verifySession(before.value)).toBe(false)
      expect(yield* auth.verifySession(after.value)).toBe(true)
      expect(yield* auth.verifyBearer(PASSWORD, 'e')).toBe('wrong')
      expect(yield* auth.verifyBearer('a brand new password', 'e')).toBe('ok')
    })
  )
})

describe('the password file', () => {
  test.live('keeps only the hash, 0600 in a 0700 directory, read again after a restart', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const paths = yield* Path.Path
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'garmin-auth-' })
      const path = paths.join(directory, 'session', 'password')
      // Each run builds the service again: a new process over the same file
      const run = <A>(effect: Effect.Effect<A, never, Auth>) =>
        effect.pipe(
          over(
            Auth.layer.pipe(
              Layer.provide(
                ConfigProvider.layer(ConfigProvider.fromUnknown({ PASSWORD_PATH: path }))
              )
            )
          )
        )
      yield* run(Auth.use((auth) => auth.setup(PASSWORD)))
      expect(yield* modeOf(path)).toBe(0o600)
      expect(yield* modeOf(paths.dirname(path))).toBe(0o700)
      const stored = yield* fs.readFileString(path)
      expect(stored).toMatch(/^scrypt\$/u)
      expect(stored).not.toContain(PASSWORD)
      expect(yield* run(Auth.use((auth) => auth.hasPassword))).toBe(true)
      expect(yield* run(Auth.use((auth) => auth.setup('another password here')))).toBe('exists')
      expect(yield* run(Auth.use((auth) => auth.verify(PASSWORD, 'a')))).toBe('ok')
    }).pipe(over(NodeServices.layer))
  )
})

describe('the wrong passwords', () => {
  test.effect('throttles a client after 10 wrong passwords a minute, everyone after 60', () =>
    Effect.sync(() => {
      const log = failureLog()
      for (let index = 0; index < 10; index += 1) {
        expect(log.blocked('a', index)).toBe(false)
        log.record('a', index)
      }
      expect(log.blocked('a', 10)).toBe(true)
      expect(log.blocked('b', 10)).toBe(false)
      // A minute later
      expect(log.blocked('a', 60_010)).toBe(false)
      for (let index = 0; index < 60; index += 1) {
        log.record(`c${index}`, 70_000)
      }
      expect(log.blocked('d', 70_001)).toBe(true)
      // The old clients are forgotten
      log.record('e', 200_000)
      expect(log.size()).toBe(2)
    })
  )
})
