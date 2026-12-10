// oxlint-disable-next-line effecttsgo/node-builtin-import -- effect/crypto has no scrypt (the stored hashes) nor a guaranteed constant-time compare
import { scrypt, timingSafeEqual } from 'node:crypto'

import { Array as Arr, Effect, Schema, String as Str } from 'effect'
import { SecureRandom } from 'effect/crypto'

// The app's password, stored only as `scrypt$<N>$<r>$<p>$<salt>$<key>` (base64): about 100 ms and
// 32 MiB per guess. Chosen in the web app (see auth.ts).
const cost = { N: 2 ** 15, r: 8, p: 1 }

// Parameters scrypt refuses, or a derivation it could not run
class ScryptError extends Schema.TaggedError<ScryptError>()('ScryptError', {
  cause: Schema.Defect(),
}) {}

const derive = (password: string, salt: Uint8Array, length: number, params: typeof cost) =>
  Effect.callback<Buffer, ScryptError>((resume) => {
    // scrypt throws on parameters it refuses, and hands the callback what fails later
    try {
      // 128 × N × r bytes, over Node's 32 MiB default
      scrypt(
        password,
        salt,
        length,
        { ...params, maxmem: 256 * params.N * params.r },
        (cause, key) =>
          resume(cause === null ? Effect.succeed(key) : Effect.fail(new ScryptError({ cause })))
      )
    } catch (cause) {
      resume(Effect.fail(new ScryptError({ cause })))
    }
  })

export const hashPassword = Effect.fnUntraced(function* (password: string) {
  const random = yield* SecureRandom.SecureRandom
  const salt = Buffer.from(yield* random.randomBytes(16))
  const key = yield* Effect.orDie(derive(password, salt, 32, cost))
  return Arr.join(
    [
      'scrypt',
      String(cost.N),
      String(cost.r),
      String(cost.p),
      salt.toString('base64'),
      key.toString('base64'),
    ],
    '$'
  )
})

// False for a malformed hash too
export const verifyPassword = (hash: string, password: string): Effect.Effect<boolean> => {
  const [scheme, N, r, p, salt, key] = Str.split(hash, '$')
  if (scheme !== 'scrypt' || salt === undefined || key === undefined) {
    return Effect.succeed(false)
  }
  const expected = Buffer.from(key, 'base64')
  if (expected.length === 0) {
    return Effect.succeed(false)
  }
  const params = { N: Number(N), r: Number(r), p: Number(p) }
  return derive(password, Buffer.from(salt, 'base64'), expected.length, params).pipe(
    Effect.map((actual) => timingSafeEqual(actual, expected)),
    // Parameters scrypt refuses
    Effect.orElseSucceed(() => false)
  )
}
