// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { AppRoute } from '../routes.ts'

import { LoginPage } from './login-page.ts'

// The login page: a plain form the server answers (see server/session.ts), and why it refused

const loginAt = (search: { readonly next?: string; readonly error?: string }) =>
  HtmlPlay.make(LoginPage, { route: AppRoute.Login({ search }) })

const refusal = Locator.className('error')

describe('LoginPage', () => {
  test.effect('posts the password to the server, then back to the home page', () =>
    Effect.gen(function* () {
      const play = yield* loginAt({})
      assert.strictEqual(play.root.head().title, 'Connexion')
      yield* play
        .expect(Locator.tag('form'))
        .toHaveAttributes({ method: 'post', action: '/auth/login', class: 'stack' })
      yield* play.expect(HtmlLocator.label('Mot de passe')).toHaveAttributes({
        type: 'password',
        name: 'password',
        autocomplete: 'current-password',
        autofocus: '',
        required: '',
      })
      yield* play
        .expect(Locator.attr('name', 'next'))
        .toHaveAttributes({ type: 'hidden', value: '/' })
      yield* play
        .expect(HtmlLocator.role('button', { name: 'Entrer' }))
        .toHaveAttribute('type', 'submit')
      yield* play.expect(refusal).toBeAbsent()
    }).pipe(over(TestHost.layer()))
  )

  test.effect('carries where the visitor was going', () =>
    Effect.gen(function* () {
      const play = yield* loginAt({ next: '/runs?span=52' })
      yield* play.expect(Locator.attr('name', 'next')).toHaveAttribute('value', '/runs?span=52')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says a wrong password was refused', () =>
    Effect.gen(function* () {
      const play = yield* loginAt({ error: 'wrong', next: '/sleep' })
      yield* play.expect(refusal).toHaveText('Mot de passe refusé.')
      yield* play.expect(Locator.attr('name', 'next')).toHaveAttribute('value', '/sleep')
    }).pipe(over(TestHost.layer()))
  )

  test.effect('says when there were too many tries', () =>
    Effect.gen(function* () {
      const play = yield* loginAt({ error: 'busy' })
      yield* play.expect(refusal).toHaveText("Trop d'essais : réessaie dans une minute.")
    }).pipe(over(TestHost.layer()))
  )
})
