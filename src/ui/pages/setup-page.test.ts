// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { AppRoute } from '../routes.ts'

import { SetupPage } from './setup-page.ts'

// The first visit: a plain form the server answers (see server/session.ts), and why it refused

const setupAt = (search: { readonly error?: string }) =>
  HtmlPlay.make(SetupPage, { route: AppRoute.Setup({ search }) })

const refusal = Locator.className('error')

describe('SetupPage', () => {
  test.effect('posts the password and its repeat to the server', () =>
    Effect.gen(function* () {
      const play = yield* setupAt({})
      assert.strictEqual(play.root.head().title, 'Mot de passe')
      yield* play
        .expect(Locator.tag('form'))
        .toHaveAttributes({ method: 'post', action: '/auth/setup', class: 'stack' })
      yield* play.expect(HtmlLocator.label('Mot de passe')).toHaveAttributes({
        type: 'password',
        name: 'password',
        autocomplete: 'new-password',
        autofocus: '',
        required: '',
      })
      yield* play.expect(HtmlLocator.label('Encore')).toHaveAttributes({
        type: 'password',
        name: 'again',
        autocomplete: 'new-password',
        autofocus: false,
        required: '',
      })
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Choisir' }))
        .toHaveAttribute('type', 'submit')
      yield* play.expect(refusal).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says the two passwords differ', () =>
    Effect.gen(function* () {
      const play = yield* setupAt({ error: 'mismatch' })
      yield* play.expect(refusal).toHaveText('Les deux mots de passe diffèrent.')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says an empty password is refused', () =>
    Effect.gen(function* () {
      const play = yield* setupAt({ error: 'empty' })
      yield* play.expect(refusal).toHaveText('Choisis un mot de passe.')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('shows nothing for an error it does not know', () =>
    Effect.gen(function* () {
      const play = yield* setupAt({ error: '__proto__' })
      yield* play.expect(refusal).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )
})
