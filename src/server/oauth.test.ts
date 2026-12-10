import { createHash, randomBytes } from 'node:crypto'

import { Layer, ManagedRuntime } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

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

const runtime = ManagedRuntime.make(testLayer(Layer.merge(Auth.layer, OAuth.layer)))
const server = HttpRouter.toWebHandler(
  Layer.mergeAll(
    Gate.layer,
    Session.layer,
    OAuthRoutes.layer,
    HttpRouter.add('*', '/mcp', HttpServerResponse.text('mcp'))
  ).pipe(Layer.provide(Layer.effectContext(runtime.contextEffect))),
  { disableLogger: true }
)
afterAll(async () => {
  await server.dispose()
  await runtime.dispose()
})

// A request as the TLS proxy hands it over: the Host header names the site
const send = (
  path: string,
  { headers = {}, ...init }: { method?: string; headers?: Record<string, string>; body?: string }
) =>
  server.handler(new Request(`${ORIGIN}${path}`, { ...init, headers: { host: HOST, ...headers } }))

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

const json = async (response: Response) => (await response.json()) as Record<string, unknown>

// Each registration from its own address: they are throttled per address
let addresses = 0
const register = (body: unknown, headers: Record<string, string> = {}) =>
  post('/oauth/register', 'application/json', JSON.stringify(body), {
    'x-forwarded-for': `10.0.0.${(addresses += 1)}`,
    ...headers,
  })

const registered = async (name = 'Claude Code') => {
  const response = await register({ client_name: name, redirect_uris: [REDIRECT] })
  expect(response.status).toBe(201)
  return String((await json(response))['client_id'])
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}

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
  if (address === undefined) throw new Error(`no way back in: ${html}`)
  return new URL(address.replaceAll('&amp;', '&'))
}

// The whole round trip: registered, allowed by the owner, the code traded for tokens
const granted = async () => {
  const clientId = await registered()
  const { verifier, challenge } = pkce()
  const allowed = await postForm(
    '/oauth/authorize',
    { ...asked(clientId, challenge), decision: 'allow' },
    browser()
  )
  const code = backOf(await allowed.text()).searchParams.get('code') ?? ''
  const response = await postForm('/oauth/token', {
    grant_type: 'authorization_code',
    client_id: clientId,
    code,
    code_verifier: verifier,
    redirect_uri: REDIRECT,
    resource: `${ORIGIN}/mcp`,
  })
  expect(response.status).toBe(200)
  const tokens = await json(response)
  return {
    clientId,
    access: String(tokens['access_token']),
    refresh: String(tokens['refresh_token']),
  }
}

const mcp = async (token: string) =>
  (await get('/mcp', { authorization: `Bearer ${token}` })).status

describe('the OAuth server over HTTP', () => {
  it('is closed until a password is chosen', async () => {
    const early = await get('/.well-known/oauth-authorization-server')
    expect(early.status).toBe(401)
    expect(await early.text()).toBe('No password yet: choose it at /setup\n')
    expect((await register({ client_name: 'Early', redirect_uris: [REDIRECT] })).status).toBe(401)
    const chosen = await runtime.runPromise(Auth.use((auth) => auth.setup(PASSWORD)))
    if (typeof chosen === 'string') throw new TypeError(chosen)
    session = { cookie: `${SESSION_COOKIE}=${chosen.value}` }
  })

  it('publishes the metadata MCP clients look for, at the address they asked', async () => {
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
      const response = await get(path)
      expect(response.status, path).toBe(200)
      expect(response.headers.get('content-type')).toBe('application/json')
      expect(response.headers.get('cache-control')).toBe('no-store')
      expect(await response.json(), path).toEqual(resource)
    }
    const authorization = await get('/.well-known/oauth-authorization-server')
    expect(authorization.status).toBe(200)
    expect(authorization.headers.get('cache-control')).toBe('no-store')
    expect(await authorization.json()).toEqual({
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
    const local = await get('/.well-known/oauth-protected-resource/mcp', {
      host: 'localhost:3000',
    })
    expect(await local.json()).toMatchObject({
      resource: 'http://localhost:3000/mcp',
      authorization_servers: ['http://localhost:3000'],
    })
    // Nothing else under /.well-known, and no other method
    expect((await get('/.well-known/openid-configuration')).status).toBe(401)
    expect((await get('/.well-known/openid-configuration', session)).status).toBe(404)
    expect((await postForm('/.well-known/oauth-authorization-server', { a: 'b' })).status).toBe(404)
  })

  it('registers a client from its JSON, and nothing else', async () => {
    const response = await register({ client_name: 'Claude Code', redirect_uris: [REDIRECT] })
    expect(response.status).toBe(201)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({
      client_id: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      client_name: 'Claude Code',
      redirect_uris: [REDIRECT],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    })
    // No session and no same-site rule: a client is not a browser
    expect(
      (
        await register(
          { redirect_uris: [REDIRECT] },
          { 'content-type': 'application/json; charset=utf-8', 'sec-fetch-site': 'cross-site' }
        )
      ).status
    ).toBe(201)

    const unsafe = await register({ redirect_uris: ['http://evil.test/callback'] })
    expect(unsafe.status).toBe(400)
    expect(await unsafe.json()).toMatchObject({ error: 'invalid_redirect_uri' })
    // As application/json only (a form from another site cannot send that), of 16 KiB at most
    const body = JSON.stringify({ redirect_uris: [REDIRECT] })
    for (const refused of [
      await post('/oauth/register', 'text/plain', body, { 'x-forwarded-for': '10.1.0.1' }),
      await post('/oauth/register', 'application/x-www-form-urlencoded', body, {
        'x-forwarded-for': '10.1.0.2',
      }),
      await post('/oauth/register', 'application/json', '{not json', {
        'x-forwarded-for': '10.1.0.3',
      }),
      await register({ redirect_uris: [REDIRECT], padding: 'x'.repeat(16_384) }),
      await register({ redirect_uris: [REDIRECT] }, { 'content-length': '' }),
    ]) {
      expect(refused.status).toBe(400)
      expect(await refused.json()).toEqual({
        error: 'invalid_client_metadata',
        error_description: 'A JSON object is expected.',
      })
    }
    // Ten a minute from one address
    const from = { 'x-forwarded-for': '6.6.6.6, 10.2.0.1' }
    for (let index = 0; index < 10; index += 1) {
      expect((await register({ redirect_uris: [REDIRECT] }, from)).status).toBe(201)
    }
    const throttled = await register({ redirect_uris: [REDIRECT] }, from)
    expect(throttled.status).toBe(429)
    expect(await throttled.json()).toEqual({
      error: 'slow_down',
      error_description: 'Too many registrations.',
    })
  })

  it('asks the owner, logged in, before any code', async () => {
    const clientId = await registered('<b>Claude</b> & Code')
    const { challenge } = pkce()
    const query = new URLSearchParams(asked(clientId, challenge)).toString()
    // Without the session: the login first, then back here
    const visitor = await get(`/authorize?${query}`, { accept: 'text/html' })
    expect(visitor.status).toBe(302)
    expect(visitor.headers.get('location')).toBe(
      `/login?next=${encodeURIComponent(`/authorize?${query}`)}`
    )

    const consent = await get(`/authorize?${query}`, { ...session, accept: 'text/html' })
    expect(consent.status).toBe(200)
    expect(consent.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(consent.headers.get('cache-control')).toBe('private, no-store')
    const html = await consent.text()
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
      state: [{ state: 'x'.repeat(1025) }, 'state est trop long'],
    } as const
    for (const [name, [change, message]] of Object.entries(refusals)) {
      const refused = await get(
        `/authorize?${new URLSearchParams({ ...asked(clientId, challenge), ...change }).toString()}`,
        session
      )
      expect(refused.status, name).toBe(400)
      const page = await refused.text()
      expect(page, name).toContain('<title>Demande refusée · Health</title>')
      expect(page, name).toContain(message)
    }
  })

  it('goes back to the client with a code, or with the refusal', async () => {
    const clientId = await registered()
    const { challenge } = pkce()
    const form = asked(clientId, challenge)
    // The form is the consent page's: the session, from this site
    expect((await postForm('/oauth/authorize', { ...form, decision: 'allow' })).status).toBe(401)
    expect(
      (
        await postForm(
          '/oauth/authorize',
          { ...form, decision: 'allow' },
          { ...session, 'sec-fetch-site': 'cross-site' }
        )
      ).status
    ).toBe(403)

    const allowed = await postForm('/oauth/authorize', { ...form, decision: 'allow' }, browser())
    expect(allowed.status).toBe(200)
    expect(allowed.headers.get('content-type')).toBe('text/html; charset=utf-8')
    const page = await allowed.text()
    expect(page).toContain('<title>Accès autorisé · Health</title>')
    const back = backOf(page)
    expect(back.origin + back.pathname).toBe(REDIRECT)
    expect(back.searchParams.get('code')).toMatch(/^[\w-]{43}$/u)
    expect(back.searchParams.get('state')).toBe('x&y')
    // RFC 9207: which server answers
    expect(back.searchParams.get('iss')).toBe(ORIGIN)
    expect(page).toContain(`<a href="${back.toString().replaceAll('&', '&amp;')}">Continuer</a>`)

    // Denied: a local app hears it at once
    const denied = await postForm('/oauth/authorize', { ...form, decision: 'deny' }, browser())
    expect(denied.status).toBe(200)
    const refusal = await denied.text()
    expect(refusal).toContain('<title>Accès refusé · Health</title>')
    expect(backOf(refusal).searchParams.get('error')).toBe('access_denied')
    expect(backOf(refusal).searchParams.get('code')).toBeNull()
    // Anything but `allow` is a refusal
    const silent = await postForm('/oauth/authorize', form, browser())
    expect(backOf(await silent.text()).searchParams.get('error')).toBe('access_denied')

    // A web client is not gone back to at once when denied: a link, to follow or not
    const web = await register({ redirect_uris: ['https://app.test/callback'] })
    const webId = String((await json(web))['client_id'])
    const webForm = { ...asked(webId, challenge), redirect_uri: 'https://app.test/callback' }
    const webDenied = await (
      await postForm('/oauth/authorize', { ...webForm, decision: 'deny' }, browser())
    ).text()
    expect(webDenied).not.toContain('http-equiv="refresh"')
    expect(webDenied).toContain(
      '<a href="https://app.test/callback?error=access_denied&amp;state=x%26y&amp;iss=https%3A%2F%2Fgarmin.test">Le lui dire</a>'
    )
    const webAllowed = await (
      await postForm('/oauth/authorize', { ...webForm, decision: 'allow' }, browser())
    ).text()
    expect(backOf(webAllowed).origin).toBe('https://app.test')

    // Checked again on the way: nothing goes back for a request that cannot be trusted
    const refused = await postForm(
      '/oauth/authorize',
      { ...form, client_id: 'nope', decision: 'allow' },
      browser()
    )
    expect(refused.status).toBe(400)
    expect(await refused.text()).toContain('<h1>Demande refusée</h1>')
    // Past a small form's size: unread
    const large = await postForm(
      '/oauth/authorize',
      { ...form, state: 'x'.repeat(5000), decision: 'allow' },
      browser()
    )
    expect(large.status).toBe(413)
  })

  it('trades the code once, with its PKCE verifier, for tokens that open the MCP', async () => {
    const clientId = await registered()
    const { verifier, challenge } = pkce()
    const code = async () => {
      const allowed = await postForm(
        '/oauth/authorize',
        { ...asked(clientId, challenge), decision: 'allow' },
        browser()
      )
      return backOf(await allowed.text()).searchParams.get('code') ?? ''
    }
    const exchange = (fields: Record<string, string>) =>
      postForm('/oauth/token', {
        grant_type: 'authorization_code',
        client_id: clientId,
        redirect_uri: REDIRECT,
        resource: `${ORIGIN}/mcp`,
        ...fields,
      })

    // The wrong verifier spends the code
    const spent = await code()
    const wrong = await exchange({ code: spent, code_verifier: pkce().verifier })
    expect(wrong.status).toBe(400)
    expect(wrong.headers.get('cache-control')).toBe('no-store')
    expect(await wrong.json()).toMatchObject({ error: 'invalid_grant' })
    expect((await exchange({ code: spent, code_verifier: verifier })).status).toBe(400)

    const missing = await exchange({ code: await code() })
    expect(missing.status).toBe(400)
    expect(await missing.json()).toMatchObject({ error: 'invalid_request' })
    const anonymous = await postForm('/oauth/token', { grant_type: 'authorization_code' })
    expect(await anonymous.json()).toMatchObject({ error: 'invalid_request' })
    const other = await postForm('/oauth/token', {
      grant_type: 'client_credentials',
      client_id: clientId,
    })
    expect(other.status).toBe(400)
    expect(await other.json()).toMatchObject({ error: 'unsupported_grant_type' })
    // Past a small form's size, or without a length: unread
    expect((await exchange({ code: 'x'.repeat(5000), code_verifier: verifier })).status).toBe(413)
    expect(
      (
        await postForm(
          '/oauth/token',
          { grant_type: 'authorization_code', client_id: clientId },
          { 'content-length': '' }
        )
      ).status
    ).toBe(413)

    // No session and no same-site rule on the token endpoint: the client is not a browser
    const response = await postForm(
      '/oauth/token',
      {
        grant_type: 'authorization_code',
        client_id: clientId,
        code: await code(),
        code_verifier: verifier,
        redirect_uri: REDIRECT,
      },
      { 'sec-fetch-site': 'cross-site' }
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(response.headers.get('cache-control')).toBe('no-store')
    const tokens = await json(response)
    expect(tokens).toMatchObject({
      access_token: expect.stringMatching(/^gma_/u),
      refresh_token: expect.stringMatching(/^gmr_/u),
      token_type: 'Bearer',
      expires_in: 3600,
      scope: 'mcp',
    })
    expect(await mcp(String(tokens['access_token']))).toBe(200)
    // A refresh token is no access token, and a refused one is told where to get another
    const refused = await get('/mcp', {
      authorization: `Bearer ${String(tokens['refresh_token'])}`,
    })
    expect(refused.status).toBe(401)
    expect(refused.headers.get('www-authenticate')).toBe(
      `Bearer error="invalid_token", resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/mcp", scope="mcp"`
    )
    // The token is for this site's MCP: not the same server under another name
    expect(
      (
        await get('/mcp', {
          host: 'other.test',
          authorization: `Bearer ${String(tokens['access_token'])}`,
        })
      ).status
    ).toBe(401)
  })

  it('rotates the refresh token, and revokes the grant with either token', async () => {
    const { clientId, access, refresh } = await granted()
    const refreshed = (token: string, client = clientId) =>
      postForm('/oauth/token', {
        grant_type: 'refresh_token',
        refresh_token: token,
        client_id: client,
      })
    const foreign = await refreshed(refresh, 'someone-else')
    expect(foreign.status).toBe(400)
    expect(await foreign.json()).toMatchObject({ error: 'invalid_grant' })

    const second = await refreshed(refresh)
    expect(second.status).toBe(200)
    const next = await json(second)
    expect(next['refresh_token']).not.toBe(refresh)
    expect(await mcp(String(next['access_token']))).toBe(200)
    expect(await mcp(access)).toBe(200)
    // The old one is spent
    expect((await refreshed(refresh)).status).toBe(400)
    expect(
      await json(
        await postForm('/oauth/token', { grant_type: 'refresh_token', client_id: clientId })
      )
    ).toMatchObject({ error: 'invalid_request' })

    // RFC 7009: always 200, whatever the token; the grant goes with its token
    const unknown = await postForm('/oauth/revoke', { token: 'gmr_unknown' })
    expect(unknown.status).toBe(200)
    expect(await unknown.text()).toBe('')
    expect((await postForm('/oauth/revoke', { other: 'x' })).status).toBe(200)
    expect(await mcp(String(next['access_token']))).toBe(200)
    expect((await postForm('/oauth/revoke', { token: 'x'.repeat(5000) })).status).toBe(413)

    const revoked = await postForm(
      '/oauth/revoke',
      { token: String(next['refresh_token']) },
      { 'sec-fetch-site': 'cross-site' }
    )
    expect(revoked.status).toBe(200)
    expect(await mcp(String(next['access_token']))).toBe(401)
    expect(await mcp(access)).toBe(401)
    expect((await refreshed(String(next['refresh_token']))).status).toBe(400)

    // By its access token too
    const again = await granted()
    expect(await mcp(again.access)).toBe(200)
    await postForm('/oauth/revoke', { token: again.access })
    expect(await mcp(again.access)).toBe(401)
    expect((await refreshed(again.refresh, again.clientId)).status).toBe(400)
  })

  it('revokes every grant with a new password', async () => {
    const { clientId, access, refresh } = await granted()
    expect(await mcp(access)).toBe(200)
    const changed = await postForm(
      '/auth/password',
      { current: PASSWORD, password: 'a brand new password', again: 'a brand new password' },
      browser()
    )
    expect(changed.headers.get('location')).toBe('/password?changed=1')
    expect(await mcp(access)).toBe(401)
    const refreshed = await postForm('/oauth/token', {
      grant_type: 'refresh_token',
      refresh_token: refresh,
      client_id: clientId,
    })
    expect(await refreshed.json()).toMatchObject({ error: 'invalid_grant' })
  })
})
