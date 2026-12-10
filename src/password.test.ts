import { expect, layer } from '@effect/vitest'
import { Array as Arr, Effect, String as Str } from 'effect'
import { SecureRandom } from 'effect/crypto'

import { hashPassword, verifyPassword } from './password.ts'

layer(SecureRandom.layerWebCrypto)('the password', (test) => {
  test.effect('hashes with scrypt and a fresh salt, and verifies only the same password', () =>
    Effect.gen(function* () {
      const hash = yield* hashPassword('correct horse')
      expect(hash).toMatch(/^scrypt\$32768\$8\$1\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}$/u)
      expect(hash).not.toContain('correct horse')
      expect(yield* hashPassword('correct horse')).not.toBe(hash)

      expect(yield* verifyPassword(hash, 'correct horse')).toBe(true)
      expect(yield* verifyPassword(hash, 'correct horse ')).toBe(false)
      expect(yield* verifyPassword(hash, '')).toBe(false)
    })
  )

  test.effect('refuses a malformed hash', () =>
    Effect.gen(function* () {
      const [salt, key] = Arr.takeRight(Str.split(yield* hashPassword('demo'), '$'), 2)
      for (const hash of [
        '',
        'demo',
        `bcrypt$32768$8$1$${salt}$${key}`,
        `scrypt$3$8$1$${salt}$${key}`,
        `scrypt$32768$8$1$${salt}$`,
      ]) {
        expect(yield* verifyPassword(hash, 'demo')).toBe(false)
      }
    })
  )
})
