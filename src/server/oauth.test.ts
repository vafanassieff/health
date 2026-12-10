import { expect, layer } from '@effect/vitest'
import { Context, Effect, Layer, Schema, String as Str, Record as Rec } from 'effect'
import type { Scope } from 'effect'
import { Digest, SecureRandom } from 'effect/crypto'
import { Base64Url } from 'effect/encoding'
import { HttpEffect, HttpRouter, HttpServerResponse } from 'effect/http'
import type { HttpServerRequest } from 'effect/http'

import { testLayer } from '../../test/fixtures.ts'
import { Auth, SESSION_COOKIE } from '../auth.ts'
import { OAuth } from '../oauth/oauth.ts'

import * as Gate from './gate.ts'
import * as OAuthRoutes from './oauth.ts'
import * as Session from './session.ts'

// The MCP's OAuth server over HTTP, as an MCP client and its user's browser go through it: the
// real password and OAuth services over a fresh directory, behind the gate, with a stand-in for
// the MCP itself.

const PASSWORD = 'correct horse battery'
const HOST = 'garmin.test'
const ORIGIN = `https://${HOST}`
const REDIRECT = 'http://localhost:4567/callback'

// The routes as the server answers them
class Site extends Context.Service<Site, (request: Request) => Effect.Effect<Response>>()(
  'test/Site'
) {
  static readonly layer = Layer.effect(
    Site,
    Effect.gen(function* () {
      const routes = yield* HttpRouter.toHttpEffect(
        Layer.mergeAll(
          Gate.layer,
          Session.layer,
          OAuthRoutes.layer,
          HttpRouter.add('*', '/mcp', HttpServerResponse.text('mcp'))
        )
      )
      const handler = HttpEffect.toWebHandlerWith<
        never,
        HttpServerRequest.HttpServerRequest | Scope.Scope
      >(yield* Effect.context())(routes)
      return (request) => Effect.promise(() => handler(request))
    })
  )
}

// A request as the TLS proxy hands it over: the Host header names the site
const send = (
  path: string,
  { headers = {}, ...init }: { method?: string; headers?: Record<string, string>; body?: string }
) =>
  Site.use((answer) =>
    answer(new Request(`${ORIGIN}${path}`, { ...init, headers: { host: HOST, ...headers } }))
  )

const get = (path: string, headers: Record<string, string> = {}) => send(path, { headers })

// A body with its type and its length, as a client sends it
const post = (path: string, type: string, body: string, headers: Record<string, string> = {}) =>
  send(path, {
    method: 'POST',
    headers: {
      'content-type': type,
      'content-length': String(Buffer.byteLength(body)),
      ...headers,
    },
    body,
  })

const postForm = (
  path: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {}
) =>
  post(path, 'application/x-www-form-urlencoded', new URLSearchParams(fields).toString(), headers)

const textOf = (response: Response) => Effect.promise(() => response.text())
const jsonOf = (response: Response): Effect.Effect<unknown> => Effect.promise(() => response.json())
// A JSON answer's object
const json = (response: Response) =>
  Effect.flatMap(
    jsonOf(response),
    Schema.decodeUnknownEffect(Schema.Record(Schema.String, Schema.Unknown))
  )
const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))

// Each registration from its own address: they are throttled per address
let addresses = 0
const register = Effect.fnUntraced(function* (body: unknown, headers: Record<string, string> = {}) {
  return yield* post('/oauth/register', 'application/json', yield* toJson(body), {
    'x-forwarded-for': `10.0.0.${(addresses += 1)}`,
    ...headers,
  })
})

const registered = Effect.fnUntraced(function* (name = 'Claude Code') {
  const response = yield* register({ client_name: name, redirect_uris: [REDIRECT] })
  expect(response.status).toBe(201)
  return String((yield* json(response))['client_id'])
})

const pkce = Effect.gen(function* () {
  const random = yield* SecureRandom.SecureRandom
  const digest = yield* Digest.Digest
  const verifier = Base64Url.encode(yield* random.randomBytes(32))
  const hash = yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier))
  return { verifier, challenge: Base64Url.encode(hash) }
})

const asked = (clientId: string, challenge: string) => ({
  response_type: 'code',
  client_id: clientId,
  redirect_uri: REDIRECT,
  code_challenge: challenge,
  code_challenge_method: 'S256',
  state: 'x&y',
  resource: `${ORIGIN}/mcp`,
})

// The owner's browser, logged in to the web app
let session = { cookie: '' }
const browser = () => ({ ...session, 'sec-fetch-site': 'same-origin' })

// Where a page of the consent's answer goes back to: the address in its meta refresh
const backOf = (html: string) => {
  const address = /<meta http-equiv="refresh" content="0;url=([^"]+)">/u.exec(html)?.[1]
  if (address === undefined) {
    throw new Error(`no way back in: ${html}`)
  }
  return new URL(Str.replaceAll(address, '&amp;', '&'))
}

// The whole round trip: registered, allowed by the owner, the code traded for tokens
const granted = Effect.gen(function* () {
  const clientId = yield* registered()
  const { verifier, challenge } = yield* pkce
  const allowed = yield* postForm(
    '/oauth/authorize',
    { ...asked(clientId, challenge), decision: 'allow' },
    browser()
  )
  const code = backOf(yield* textOf(allowed)).searchParams.get('code') ?? ''
  const response = yield* postForm('/oauth/token', {
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: REDIRECT,
    resource: `${ORIGIN}/mcp`,
  })
  expect(response.status).toBe(200)
  const tokens = yield* json(response)
  return {
    clientId,
    access: String(tokens['access_token']),
    refresh: String(tokens['refresh_token']),
  }
})

const mcp = (token: string) =>
  Effect.map(get('/mcp', { authorization: `Bearer ${token}` }), (response) => response.status)

layer(
  Layer.mergeAll(Site.layer, Digest.layerWebCrypto, SecureRandom.layerWebCrypto).pipe(
    Layer.provideMerge(testLayer(Layer.merge(Auth.layer, OAuth.layer)))
  ),
  { excludeTestServices: true }
)('the OAuth server over HTTP', (test) => {
  test.effect('is closed until a password is chosen', () =>
    Effect.gen(function* () {
      const early = yield* get('/.well-known/oauth-authorization-server')
      expect(early.status).toBe(401)
      expect(yield* textOf(early)).toBe('No password yet: choose it at /setup\n')
      expect((yield* register({ client_name: 'Early', redirect_uris: [REDIRECT] })).status).toBe(
        401
      )
      const chosen = yield* Auth.use((auth) => auth.setup(PASSWORD))
      if (typeof chosen === 'string') {
        throw new TypeError(chosen)
      }
      session = { cookie: `${SESSION_COOKIE}=${chosen.value}` }
    })
  )

  test.effect('publishes the metadata MCP clients look for, at the address they asked', () =>
    Effect.gen(function* () {
      const resource = {
        resource: `${ORIGIN}/mcp`,
        authorization_servers: [ORIGIN],
        scopes_supported: ['mcp'],
        bearer_methods_supported: ['header'],
        resource_name: 'Health',
      }
      for (const path of [
        '/.well-known/oauth-protected-resource',
        '/.well-known/oauth-protected-resource/mcp',
      ]) {
        const response = yield* get(path)
        expect(response.status, path).toBe(200)
        expect(response.headers.get('content-type')).toBe('application/json')
        expect(response.headers.get('cache-control')).toBe('no-store')
        expect(yield* jsonOf(response)).toStrictEqual(resource)
      }
      const authorization = yield* get('/.well-known/oauth-authorization-server')
      expect(authorization.status).toBe(200)
      expect(authorization.headers.get('cache-control')).toBe('no-store')
      expect(yield* jsonOf(authorization)).toStrictEqual({
        issuer: ORIGIN,
        authorization_endpoint: `${ORIGIN}/authorize`,
        token_endpoint: `${ORIGIN}/oauth/token`,
        registration_endpoint: `${ORIGIN}/oauth/register`,
        revocation_endpoint: `${ORIGIN}/oauth/revoke`,
        scopes_supported: ['mcp'],
        response_types_supported: ['code'],
        response_modes_supported: ['query'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_methods_supported: ['none'],
        revocation_endpoint_auth_methods_supported: ['none'],
        code_challenge_methods_supported: ['S256'],
        authorization_response_iss_parameter_supported: true,
      })
      // On localhost, as it is
      const local = yield* get('/.well-known/oauth-protected-resource/mcp', {
        host: 'localhost:3000',
      })
      expect(yield* jsonOf(local)).toMatchObject({
        resource: 'http://localhost:3000/mcp',
        authorization_servers: ['http://localhost:3000'],
      })
      // Nothing else under /.well-known, and no other method
      expect((yield* get('/.well-known/openid-configuration')).status).toBe(401)
      expect((yield* get('/.well-known/openid-configuration', session)).status).toBe(404)
      expect((yield* postForm('/.well-known/oauth-authorization-server', { a: 'b' })).status).toBe(
        404
      )
    })
  )

  test.effect('registers a client from its JSON, and nothing else', () =>
    Effect.gen(function* () {
      const response = yield* register({ client_name: 'Claude Code', redirect_uris: [REDIRECT] })
      expect(response.status).toBe(201)
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(yield* jsonOf(response)).toMatchObject({
        client_id: expect.stringMatching(/^[0-9a-f-]{36}$/u),
        client_name: 'Claude Code',
        redirect_uris: [REDIRECT],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
      })
      // No session and no same-site rule: a client is not a browser
      expect(
        (yield* register(
          { redirect_uris: [REDIRECT] },
          { 'content-type': 'application/json; charset=utf-8', 'sec-fetch-site': 'cross-site' }
        )).status
      ).toBe(201)

      const unsafe = yield* register({ redirect_uris: ['http://evil.test/callback'] })
      expect(unsafe.status).toBe(400)
      expect(yield* jsonOf(unsafe)).toMatchObject({ error: 'invalid_redirect_uri' })
      // As application/json only (a form from another site cannot send that), of 16 KiB at most
      const body = yield* toJson({ redirect_uris: [REDIRECT] })
      for (const refused of [
        yield* post('/oauth/register', 'text/plain', body, { 'x-forwarded-for': '10.1.0.1' }),
        yield* post('/oauth/register', 'application/x-www-form-urlencoded', body, {
          'x-forwarded-for': '10.1.0.2',
        }),
        yield* post('/oauth/register', 'application/json', '{not json', {
          'x-forwarded-for': '10.1.0.3',
        }),
        yield* register({ redirect_uris: [REDIRECT], padding: Str.repeat('x', 16_384) }),
        yield* register({ redirect_uris: [REDIRECT] }, { 'content-length': '' }),
      ]) {
        expect(refused.status).toBe(400)
        expect(yield* jsonOf(refused)).toStrictEqual({
          error: 'invalid_client_metadata',
          error_description: 'A JSON object is expected.',
        })
      }
      // Ten a minute from one address
      const from = { 'x-forwarded-for': '6.6.6.6, 10.2.0.1' }
      for (let index = 0; index < 10; index += 1) {
        expect((yield* register({ redirect_uris: [REDIRECT] }, from)).status).toBe(201)
      }
      const throttled = yield* register({ redirect_uris: [REDIRECT] }, from)
      expect(throttled.status).toBe(429)
      expect(yield* jsonOf(throttled)).toStrictEqual({
        error: 'slow_down',
        error_description: 'Too many registrations.',
      })
    })
  )

  test.effect('asks the owner, logged in, before any code', () =>
    Effect.gen(function* () {
      const clientId = yield* registered('<b>Claude</b> & Code')
      const { challenge } = yield* pkce
      const query = new URLSearchParams(asked(clientId, challenge)).toString()
      // Without the session: the login first, then back here
      const visitor = yield* get(`/authorize?${query}`, { accept: 'text/html' })
      expect(visitor.status).toBe(302)
      expect(visitor.headers.get('location')).toBe(
        `/login?next=${encodeURIComponent(`/authorize?${query}`)}`
      )

      const consent = yield* get(`/authorize?${query}`, { ...session, accept: 'text/html' })
      expect(consent.status).toBe(200)
      expect(consent.headers.get('content-type')).toBe('text/html; charset=utf-8')
      expect(consent.headers.get('cache-control')).toBe('private, no-store')
      const html = yield* textOf(consent)
      expect(html).toContain('<title>Autoriser une application · Health</title>')
      // The client's name is the client's word: escaped
      expect(html).toContain('<h1>Autoriser &lt;b&gt;Claude&lt;/b&gt; &amp; Code ?</h1>')
      expect(html).not.toContain('<b>Claude</b>')
      expect(html).toContain('Retour vers <code>localhost:4567</code>')
      expect(html).toContain('<form method="post" action="/oauth/authorize">')
      expect(html).toContain(`<input type="hidden" name="client_id" value="${clientId}">`)
      expect(html).toContain('<input type="hidden" name="state" value="x&amp;y">')
      expect(html).toContain(`<input type="hidden" name="code_challenge" value="${challenge}">`)
      expect(html).toContain('name="decision" value="allow">Autoriser</button>')
      expect(html).toContain('name="decision" value="deny">Refuser</button>')

      // A request that cannot be trusted is shown as refused, never sent back to its redirect
      const refusals = {
        client: [{ client_id: 'nope' }, 'Cette application n&#39;est pas enregistrée'],
        redirect: [{ redirect_uri: 'http://localhost:1/other' }, 'adresse de retour'],
        response_type: [{ response_type: 'token' }, 'Seul le flux « code » est accepté.'],
        pkce: [{ code_challenge_method: 'plain' }, 'défi PKCE (S256)'],
        resource: [{ resource: 'https://other.test/mcp' }, 'un autre serveur que ce MCP'],
        state: [{ state: Str.repeat('x', 1025) }, 'state est trop long'],
      } as const
      for (const [name, [change, message]] of Rec.toEntries(refusals)) {
        const refused = yield* get(
          `/authorize?${new URLSearchParams({ ...asked(clientId, challenge), ...change }).toString()}`,
          session
        )
        expect(refused.status, name).toBe(400)
        const page = yield* textOf(refused)
        expect(page, name).toContain('<title>Demande refusée · Health</title>')
        expect(page, name).toContain(message)
      }
    })
  )

  test.effect('goes back to the client with a code, or with the refusal', () =>
    Effect.gen(function* () {
      const clientId = yield* registered()
      const { challenge } = yield* pkce
      const form = asked(clientId, challenge)
      // The form is the consent page's: the session, from this site
      expect((yield* postForm('/oauth/authorize', { ...form, decision: 'allow' })).status).toBe(401)
      expect(
        (yield* postForm(
          '/oauth/authorize',
          { ...form, decision: 'allow' },
          { ...session, 'sec-fetch-site': 'cross-site' }
        )).status
      ).toBe(403)

      const allowed = yield* postForm('/oauth/authorize', { ...form, decision: 'allow' }, browser())
      expect(allowed.status).toBe(200)
      expect(allowed.headers.get('content-type')).toBe('text/html; charset=utf-8')
      const page = yield* textOf(allowed)
      expect(page).toContain('<title>Accès autorisé · Health</title>')
      const back = backOf(page)
      expect(back.origin + back.pathname).toBe(REDIRECT)
      expect(back.searchParams.get('code')).toMatch(/^[\w-]{43}$/u)
      expect(back.searchParams.get('state')).toBe('x&y')
      // RFC 9207: which server answers
      expect(back.searchParams.get('iss')).toBe(ORIGIN)
      expect(page).toContain(
        `<a href="${Str.replaceAll(back.toString(), '&', '&amp;')}">Continuer</a>`
      )

      // Denied: a local app hears it at once
      const denied = yield* postForm('/oauth/authorize', { ...form, decision: 'deny' }, browser())
      expect(denied.status).toBe(200)
      const refusal = yield* textOf(denied)
      expect(refusal).toContain('<title>Accès refusé · Health</title>')
      expect(backOf(refusal).searchParams.get('error')).toBe('access_denied')
      expect(backOf(refusal).searchParams.get('code')).toBeNull()
      // Anything but `allow` is a refusal
      const silent = yield* postForm('/oauth/authorize', form, browser())
      expect(backOf(yield* textOf(silent)).searchParams.get('error')).toBe('access_denied')

      // A web client is not gone back to at once when denied: a link, to follow or not
      const web = yield* register({ redirect_uris: ['https://app.test/callback'] })
      const webId = String((yield* json(web))['client_id'])
      const webForm = { ...asked(webId, challenge), redirect_uri: 'https://app.test/callback' }
      const webDenied = yield* textOf(
        yield* postForm('/oauth/authorize', { ...webForm, decision: 'deny' }, browser())
      )
      expect(webDenied).not.toContain('http-equiv="refresh"')
      expect(webDenied).toContain(
        '<a href="https://app.test/callback?error=access_denied&amp;state=x%26y&amp;iss=https%3A%2F%2Fgarmin.test">Le lui dire</a>'
      )
      const webAllowed = yield* textOf(
        yield* postForm('/oauth/authorize', { ...webForm, decision: 'allow' }, browser())
      )
      expect(backOf(webAllowed).origin).toBe('https://app.test')

      // Checked again on the way: nothing goes back for a request that cannot be trusted
      const refused = yield* postForm(
        '/oauth/authorize',
        { ...form, client_id: 'nope', decision: 'allow' },
        browser()
      )
      expect(refused.status).toBe(400)
      expect(yield* textOf(refused)).toContain('<h1>Demande refusée</h1>')
      // Past a small form's size: unread
      const large = yield* postForm(
        '/oauth/authorize',
        { ...form, state: Str.repeat('x', 5000), decision: 'allow' },
        browser()
      )
      expect(large.status).toBe(413)
    })
  )

  test.effect('trades the code once, with its PKCE verifier, for tokens that open the MCP', () =>
    Effect.gen(function* () {
      const clientId = yield* registered()
      const { verifier, challenge } = yield* pkce
      const code = Effect.gen(function* () {
        const allowed = yield* postForm(
          '/oauth/authorize',
          { ...asked(clientId, challenge), decision: 'allow' },
          browser()
        )
        return backOf(yield* textOf(allowed)).searchParams.get('code') ?? ''
      })
      const exchange = (fields: Record<string, string>) =>
        postForm('/oauth/token', {
          grant_type: 'authorization_code',
          client_id: clientId,
          redirect_uri: REDIRECT,
          resource: `${ORIGIN}/mcp`,
          ...fields,
        })

      // The wrong verifier spends the code
      const spent = yield* code
      const wrong = yield* exchange({ code: spent, code_verifier: (yield* pkce).verifier })
      expect(wrong.status).toBe(400)
      expect(wrong.headers.get('cache-control')).toBe('no-store')
      expect(yield* jsonOf(wrong)).toMatchObject({ error: 'invalid_grant' })
      expect((yield* exchange({ code: spent, code_verifier: verifier })).status).toBe(400)

      const missing = yield* exchange({ code: yield* code })
      expect(missing.status).toBe(400)
      expect(yield* jsonOf(missing)).toMatchObject({ error: 'invalid_request' })
      const anonymous = yield* postForm('/oauth/token', { grant_type: 'authorization_code' })
      expect(yield* jsonOf(anonymous)).toMatchObject({ error: 'invalid_request' })
      const other = yield* postForm('/oauth/token', {
        grant_type: 'client_credentials',
        client_id: clientId,
      })
      expect(other.status).toBe(400)
      expect(yield* jsonOf(other)).toMatchObject({ error: 'unsupported_grant_type' })
      // Past a small form's size, or without a length: unread
      expect(
        (yield* exchange({ code: Str.repeat('x', 5000), code_verifier: verifier })).status
      ).toBe(413)
      expect(
        (yield* postForm(
          '/oauth/token',
          { grant_type: 'authorization_code', client_id: clientId },
          { 'content-length': '' }
        )).status
      ).toBe(413)

      // No session and no same-site rule on the token endpoint: the client is not a browser
      const response = yield* postForm(
        '/oauth/token',
        {
          grant_type: 'authorization_code',
          client_id: clientId,
          code: yield* code,
          code_verifier: verifier,
          redirect_uri: REDIRECT,
        },
        { 'sec-fetch-site': 'cross-site' }
      )
      expect(response.status).toBe(200)
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(response.headers.get('cache-control')).toBe('no-store')
      const tokens = yield* json(response)
      expect(tokens).toMatchObject({
        access_token: expect.stringMatching(/^gma_/u),
        refresh_token: expect.stringMatching(/^gmr_/u),
        token_type: 'Bearer',
        expires_in: 3600,
        scope: 'mcp',
      })
      expect(yield* mcp(String(tokens['access_token']))).toBe(200)
      // A refresh token is no access token, and a refused one is told where to get another
      const refused = yield* get('/mcp', {
        authorization: `Bearer ${String(tokens['refresh_token'])}`,
      })
      expect(refused.status).toBe(401)
      expect(refused.headers.get('www-authenticate')).toBe(
        `Bearer error="invalid_token", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="mcp"`
      )
      // The token is for this site's MCP: not the same server under another name
      expect(
        (yield* get('/mcp', {
          host: 'other.test',
          authorization: `Bearer ${String(tokens['access_token'])}`,
        })).status
      ).toBe(401)
    })
  )

  test.effect('rotates the refresh token, and revokes the grant with either token', () =>
    Effect.gen(function* () {
      const { clientId, access, refresh } = yield* granted
      const refreshed = (token: string, client = clientId) =>
        postForm('/oauth/token', {
          grant_type: 'refresh_token',
          refresh_token: token,
          client_id: client,
        })
      const foreign = yield* refreshed(refresh, 'someone-else')
      expect(foreign.status).toBe(400)
      expect(yield* jsonOf(foreign)).toMatchObject({ error: 'invalid_grant' })

      const second = yield* refreshed(refresh)
      expect(second.status).toBe(200)
      const next = yield* json(second)
      expect(next['refresh_token']).not.toBe(refresh)
      expect(yield* mcp(String(next['access_token']))).toBe(200)
      expect(yield* mcp(access)).toBe(200)
      // The old one is spent
      expect((yield* refreshed(refresh)).status).toBe(400)
      expect(
        yield* json(
          yield* postForm('/oauth/token', { grant_type: 'refresh_token', client_id: clientId })
        )
      ).toMatchObject({ error: 'invalid_request' })

      // RFC 7009: always 200, whatever the token; the grant goes with its token
      const unknown = yield* postForm('/oauth/revoke', { token: 'gmr_unknown' })
      expect(unknown.status).toBe(200)
      expect(yield* textOf(unknown)).toBe('')
      expect((yield* postForm('/oauth/revoke', { other: 'x' })).status).toBe(200)
      expect(yield* mcp(String(next['access_token']))).toBe(200)
      expect((yield* postForm('/oauth/revoke', { token: Str.repeat('x', 5000) })).status).toBe(413)

      const revoked = yield* postForm(
        '/oauth/revoke',
        { token: String(next['refresh_token']) },
        { 'sec-fetch-site': 'cross-site' }
      )
      expect(revoked.status).toBe(200)
      expect(yield* mcp(String(next['access_token']))).toBe(401)
      expect(yield* mcp(access)).toBe(401)
      expect((yield* refreshed(String(next['refresh_token']))).status).toBe(400)

      // By its access token too
      const again = yield* granted
      expect(yield* mcp(again.access)).toBe(200)
      yield* postForm('/oauth/revoke', { token: again.access })
      expect(yield* mcp(again.access)).toBe(401)
      expect((yield* refreshed(again.refresh, again.clientId)).status).toBe(400)
    })
  )

  test.effect('revokes every grant with a new password', () =>
    Effect.gen(function* () {
      const { clientId, access, refresh } = yield* granted
      expect(yield* mcp(access)).toBe(200)
      const changed = yield* postForm(
        '/auth/password',
        { current: PASSWORD, password: 'a brand new password', again: 'a brand new password' },
        browser()
      )
      expect(changed.headers.get('location')).toBe('/password?changed=1')
      expect(yield* mcp(access)).toBe(401)
      const refreshed = yield* postForm('/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: refresh,
        client_id: clientId,
      })
      expect(yield* jsonOf(refreshed)).toMatchObject({ error: 'invalid_grant' })
    })
  )
})
