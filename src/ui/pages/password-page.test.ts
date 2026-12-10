// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { AppRoute } from '../routes.ts'

import { PasswordPage } from './password-page.ts'

// The password's change: a plain form the server answers (see server/session.ts), with what it
// came to

const passwordAt = (search: { readonly error?: string; readonly changed?: string }) =>
  HtmlPlay.make(PasswordPage, { route: AppRoute.Password({ search }) })

const refusal = Locator.className('error')
const changed = Locator.text('Mot de passe changé.')

describe('PasswordPage', () => {
  test.effect('posts the current password and the new one, twice, to the server', () =>
    Effect.gen(function* () {
      const play = yield* passwordAt({})
      assert.strictEqual(play.root.head().title, 'Mot de passe')
      yield* play
        .expect(Locator.tag('form'))
        .toHaveAttributes({ method: 'post', action: '/auth/password', class: 'stack' })
      yield* play.expect(HtmlLocator.label('Mot de passe actuel')).toHaveAttributes({
        type: 'password',
        name: 'current',
        autocomplete: 'current-password',
        required: '',
      })
      yield* play.expect(HtmlLocator.label('Nouveau')).toHaveAttributes({
        type: 'password',
        name: 'password',
        autocomplete: 'new-password',
        required: '',
      })
      yield* play.expect(HtmlLocator.label('Encore')).toHaveAttributes({
        type: 'password',
        name: 'again',
        autocomplete: 'new-password',
        required: '',
      })
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Changer' }))
        .toHaveAttribute('type', 'submit')
      yield* play.expect(refusal).toBeAbsent()
      yield* play.expect(changed).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says why the server refused', () =>
    Effect.gen(function* () {
      for (const [error, message] of [
        ['empty', 'Choisis un nouveau mot de passe.'],
        ['mismatch', 'Les deux nouveaux mots de passe diffèrent.'],
        ['wrong', 'Mot de passe actuel refusé.'],
        ['throttled', "Trop d'essais : réessaie dans une minute."],
      ] as const) {
        const play = yield* passwordAt({ error })
        yield* play.expect(refusal).toHaveText(message)
      }
    }).pipe(over(TestHost.layer()))
  )

  test.effect('shows nothing for an error it does not know', () =>
    Effect.gen(function* () {
      const play = yield* passwordAt({ error: 'constructor' })
      yield* play.expect(refusal).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says the password was changed', () =>
    Effect.gen(function* () {
      const play = yield* passwordAt({ changed: '1' })
      yield* play.expect(Locator.className('note')).toHaveText('Mot de passe changé.')
      yield* play.expect(refusal).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )
})
