// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Latch, Layer, Array as Arr } from 'effect'
import { HtmlLocator, HtmlPlay, ssr } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import type { AccessView } from '../../api/views.ts'
import { apiOf } from '../testing.ts'

import { AccessPage } from './access-page.ts'

// The applications allowed on the MCP: the list, a revocation, and how to connect one

type Grant = AccessView['grants'][number]

const desk: Grant = {
  id: 'grant-desk',
  client_name: 'Claude Code',
  redirect_host: 'localhost',
  created_at: '2026-11-18T13:03:00.000Z',
  used_at: '2026-12-01T07:30:00.000Z',
}
const phone: Grant = {
  id: 'grant-phone',
  client_name: 'Claude mobile',
  redirect_host: 'claude.example',
  created_at: '2026-11-20T09:00:00.000Z',
  used_at: '2026-11-21T09:00:00.000Z',
}

const refused = new Refused({ status: 500, message: 'The server could not answer.' })

// A server holding these grants: a revocation removes one (once `held` lets it), or is refused
const serverOf = (
  initial: ReadonlyArray<Grant>,
  options: { readonly refuses?: boolean; readonly held?: Effect.Effect<void> } = {}
) => {
  let grants = initial
  return apiOf({
    Access: () => Effect.sync(() => ({ mcp: 'https://health.example/mcp', grants })),
    RevokeAccess: ({ id }) =>
      options.refuses === true
        ? Effect.fail(refused)
        : Effect.andThen(
            options.held ?? Effect.void,
            Effect.sync(() => {
              grants = Arr.filter(grants, (grant) => grant.id !== id)
            })
          ),
  }).pipe(Layer.provideMerge(TestHost.layer()))
}

const rows = Locator.inside(Locator.tag('tbody'), Locator.tag('tr'))
const revoke = HtmlLocator.role('button', { name: 'Révoquer' })
const code = HtmlLocator.role('row', { name: /^Claude Code/u })
const mobile = HtmlLocator.role('row', { name: /^Claude mobile/u })

describe('AccessPage', () => {
  test.effect('lists the applications and how to connect one', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AccessPage, {})
      assert.strictEqual(play.root.head().title, 'Accès MCP')
      yield* play.expect(rows).toHaveCount(2)
      yield* play
        .expect(code)
        .toHaveText('Claude Codelocalhost18 nov. 2026, 14:031 déc. 2026, 08:30Révoquer')
      yield* play
        .expect(Locator.inside(Locator.className('steps'), Locator.tag('code')))
        .toHaveCount(2)
      yield* play
        .expect(Locator.text('claude mcp add --transport http health https://health.example/mcp'))
        .toExist()
    }).pipe(over(serverOf([desk, phone])))
  )

  test.effect('revokes an application, and the list is read again', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AccessPage, {})
      yield* play.click(Locator.inside(mobile, revoke))
      yield* play.expect(rows).toHaveCount(1)
      yield* play.expect(mobile).toBeAbsent()
      yield* play.expect(code).toExist()
      yield* play.expect(revoke).toBeDisabled(false)
      yield* play.expect(HtmlLocator.role('alert')).toBeAbsent()
    }).pipe(over(serverOf([desk, phone])))
  )

  test.effect('holds the button of the application being revoked, and only that one', () =>
    Effect.gen(function* () {
      const gate = yield* Latch.make()
      yield* Effect.gen(function* () {
        const play = yield* HtmlPlay.make(AccessPage, {})
        yield* play.click(Locator.inside(mobile, revoke))
        yield* play.expect(Locator.inside(mobile, revoke)).toBeDisabled()
        yield* play.expect(Locator.inside(code, revoke)).toBeDisabled(false)
        yield* gate.open
        yield* play.expect(rows).toHaveCount(1)
      }).pipe(over(serverOf([desk, phone], { held: gate.await })))
    })
  )

  test.effect('says when a revocation failed, and keeps the application', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AccessPage, {})
      yield* play.click(revoke)
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('L’accès n’a pas pu être révoqué.')
      yield* play.expect(rows).toHaveCount(1)
      yield* play.expect(revoke).toBeDisabled(false)
    }).pipe(over(serverOf([desk], { refuses: true })))
  )

  test.effect('says when no application is allowed', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AccessPage, {})
      yield* play.expect(Locator.text('Aucune application autorisée.')).toExist()
      yield* play.expect(Locator.tag('table')).toBeAbsent()
      // How to connect Claude Code, folded
      yield* play
        .expect(Locator.inside(Locator.className('install'), Locator.tag('summary')))
        .toHaveText('Installation : connecter Claude Code')
    }).pipe(over(serverOf([])))
  )

  test.effect('waits for the list', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AccessPage, {})
      yield* play.expect(Locator.text('Chargement…')).toExist()
      yield* play.expect(Locator.tag('section')).toBeAbsent()
    }).pipe(over(apiOf({ Access: () => Effect.never }).pipe(Layer.provideMerge(TestHost.layer()))))
  )

  test.effect('says when the list does not load', () =>
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(AccessPage, {})
      yield* play.expect(HtmlLocator.role('alert')).toHaveText('Les accès ne se chargent pas.')
    }).pipe(
      over(
        apiOf({
          Access: () => Effect.fail(refused),
        }).pipe(Layer.provideMerge(TestHost.layer()))
      )
    )
  )

  test.effect('hydrates what the server rendered', () =>
    Effect.gen(function* () {
      const result = yield* ssr(AccessPage, {})
      assert.include(result.html, 'Claude Code')
      assert.include(result.html, '18 nov. 2026, 14:03')
      assert.include(result.adopted, '/AccessPage')
    }).pipe(over(serverOf([desk])))
  )
})
