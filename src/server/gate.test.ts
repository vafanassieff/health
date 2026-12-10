import { Cause, Effect, Layer, Logger, ManagedRuntime } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'
import { afterAll, describe, expect, it } from 'vitest'

import { testLayer } from '../../test/fixtures.ts'
import { Auth, SESSION_COOKIE, type Verdict } from '../auth.ts'
import { OAuth } from '../oauth/oauth.ts'

import * as Gate from './gate.ts'
import { clientOf, originOf, publicOrigin, safeNext, secureCookie } from './request.ts'
import * as Session from './session.ts'

const HOST = 'garmin.test'

// A request as the TLS proxy hands it over: the Host header names the site
const requestOf = (
  path: string,
  { headers = {}, ...init }: { method?: string; headers?: Record<string, string>; body?: string }
) => new Request(`https://${HOST}${path}`, { ...init, headers: { host: HOST, ...headers } })

describe('the gate', () => {
  // A password and a session that answer at once: 'demo' is the password, 'many' one guess too
  // many, 'ok' the session cookie, 'gma_granted' an OAuth access token for this MCP
  let chosen = true
  const checked: Array<string> = []
  const unused = Effect.die('not the gate’s to call')
  const auth = Layer.succeed(
    Auth,
    Auth.of({
      hasPassword: Effect.sync(() => chosen),
      verifyBearer: (token) =>
        Effect.sync((): Verdict => {
          checked.push(token)
          return token === 'demo' ? 'ok' : token === 'many' ? 'throttled' : 'wrong'
        }),
      verifySession: (value) => Effect.succeed(value === 'ok'),
      verify: () => unused,
      issueSession: unused,
      logout: unused,
      setup: () => unused,
      change: () => unused,
    })
  )
  const oauth = Layer.succeed(
    OAuth,
    OAuth.of({
      verify: (token, resource) =>
        Effect.succeed(token === 'gma_granted' && resource === `https://${HOST}/mcp`),
      register: () => unused,
      check: () => unused,
      answer: () => unused,
      token: () => unused,
      revoke: () => unused,
      grants: unused,
      revokeGrant: () => unused,
      revokeAll: unused,
    })
  )
  // What the server logs: the message and what it says of the failure
  const logged: Array<string> = []
  const logger = Logger.layer([
    Logger.make(({ cause, message }) => {
      logged.push(`${String(message)} ${Cause.pretty(cause)}`)
    }),
  ])
  // Behind the gate, every path and method answers: what it lets through is a 200
  const THROUGH = 200
  const server = HttpRouter.toWebHandler(
    Layer.mergeAll(
      Gate.layer,
      HttpRouter.add('*', '*', HttpServerResponse.text('through')),
      HttpRouter.add('GET', '/broken', Effect.die(new Error('the disk is full'))),
      HttpRouter.add(
        'GET',
        '/cached',
        HttpServerResponse.text('kept', { headers: { 'cache-control': 'private, max-age=60' } })
      )
    ).pipe(Layer.provide(Layer.merge(auth, oauth)), Layer.provideMerge(logger)),
    { disableLogger: true }
  )
  afterAll(() => server.dispose())

  const answer = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    server.handler(requestOf(path, { headers, method }))
  const status = async (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    (await answer(path, headers, method)).status
  const session = { cookie: `${SESSION_COOKIE}=ok` }
  // No password chosen yet, for the time of `use`
  const unchosen = async (use: () => Promise<void>) => {
    chosen = false
    try {
      await use()
    } finally {
      chosen = true
    }
  }

  it('logs the reason of a 500, its path without the query, and nothing of what answers', async () => {
    logged.length = 0
    expect(await status('/broken?code=secret', session)).toBe(500)
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('GET /broken')
    expect(logged[0]).toContain('the disk is full')
    expect(logged[0]).not.toContain('secret')
    logged.length = 0
    expect(await status('/runs', session)).toBe(THROUGH)
    expect(await status('/runs')).toBe(401)
    expect(logged).toEqual([])
  })

  it('opens the health check, the login and the static files', async () => {
    expect(await status('/healthz')).toBe(THROUGH)
    expect(await status('/login')).toBe(THROUGH)
    expect(await status('/auth/login', {}, 'POST')).toBe(THROUGH)
    for (const path of [
      '/assets/index.js',
      '/themes/paper.css',
      '/fonts/archivo.woff2',
      '/models/mannequin.glb',
      '/favicon.ico',
      '/manifest.webmanifest',
      '/icon.svg',
      '/apple-touch-icon.png',
    ]) {
      expect(await status(path), path).toBe(THROUGH)
    }
    // A file of data/ is no static file, whatever its extension
    for (const path of ['/terrain/alps/12/2125/1460.png', '/anatomy/runner.glb', '/sleep.png/x']) {
      expect(await status(path), path).toBe(401)
    }
  })

  it('opens the MCP to the password or an OAuth token, as a bearer token only', async () => {
    expect(await status('/mcp')).toBe(401)
    const refused = await answer('/mcp', { authorization: 'Bearer nope' })
    expect(refused.status).toBe(401)
    expect(await refused.text()).toBe('Unauthorized\n')
    // RFC 9728: where to find the OAuth server
    expect(refused.headers.get('www-authenticate')).toBe(
      `Bearer error="invalid_token", resource_metadata="https://${HOST}/.well-known/oauth-protected-resource/mcp", scope="mcp"`
    )
    expect((await answer('/mcp')).headers.get('www-authenticate')).toMatch(
      /^Bearer resource_metadata="/u
    )
    expect(await status('/mcp', { authorization: 'Bearer demo' })).toBe(THROUGH)
    expect(await status('/mcp', { authorization: 'Bearer demo' }, 'POST')).toBe(THROUGH)
    expect(await status('/MCP/', { authorization: 'bearer demo' })).toBe(THROUGH)
    // The session cookie does not open the MCP
    expect(await status('/mcp', session)).toBe(401)
    const throttled = await answer('/mcp', { authorization: 'Bearer many' })
    expect(throttled.status).toBe(429)
    expect(throttled.headers.get('retry-after')).toBe('60')
    // An OAuth token for this MCP; one refused is never tried as the password
    expect(await status('/mcp', { authorization: 'Bearer gma_granted' })).toBe(THROUGH)
    expect(await status('/mcp', { authorization: 'Bearer gma_revoked' })).toBe(401)
    expect(checked).not.toContain('gma_revoked')
    expect(checked).not.toContain('gma_granted')
  })

  it('opens the API to a bearer token, or else the web session', async () => {
    const bearer = { authorization: 'Bearer demo' }
    expect(await status('/rpc', bearer, 'POST')).toBe(THROUGH)
    expect(await status('/rpc/web/dashboard', bearer, 'POST')).toBe(THROUGH)
    expect(await status('/api/activities', bearer)).toBe(THROUGH)
    expect(await status('/api/activities', { authorization: 'Bearer gma_granted' })).toBe(THROUGH)
    const refused = await answer('/api/openapi.json', { authorization: 'Bearer nope' })
    expect(refused.status).toBe(401)
    expect(refused.headers.get('www-authenticate')).toBe('Bearer error="invalid_token"')
    expect(await status('/RPC', { authorization: 'Bearer many' }, 'POST')).toBe(429)
    // A bearer is no CSRF: another site cannot send one
    expect(await status('/rpc', { ...bearer, 'sec-fetch-site': 'cross-site' }, 'POST')).toBe(
      THROUGH
    )
    // Without one: the session, from this site only
    expect(await status('/rpc', {}, 'POST')).toBe(401)
    expect(await status('/rpc', { ...session, 'sec-fetch-site': 'same-origin' }, 'POST')).toBe(
      THROUGH
    )
    expect(await status('/rpc', { ...session, 'sec-fetch-site': 'cross-site' }, 'POST')).toBe(403)
    // Not before a password exists
    await unchosen(async () => {
      expect(await status('/rpc', bearer, 'POST')).toBe(401)
    })
  })

  it('opens the OAuth endpoints, not the consent', async () => {
    for (const path of [
      '/.well-known/oauth-protected-resource',
      '/.well-known/oauth-protected-resource/mcp',
      '/.well-known/oauth-authorization-server',
    ]) {
      expect(await status(path), path).toBe(THROUGH)
    }
    for (const path of ['/oauth/register', '/oauth/token', '/oauth/revoke']) {
      expect(await status(path, {}, 'POST'), path).toBe(THROUGH)
      // They take no cookie: another site may call them
      expect(await status(path, { 'sec-fetch-site': 'cross-site' }, 'POST'), path).toBe(THROUGH)
    }
    expect(await status('/.well-known/security.txt')).toBe(401)
    // The consent needs the session, and its form this site
    const consent = await answer('/authorize?client_id=x', { accept: 'text/html' })
    expect(consent.status).toBe(302)
    expect(consent.headers.get('location')).toBe('/login?next=%2Fauthorize%3Fclient_id%3Dx')
    expect(await status('/authorize?client_id=x', { ...session, accept: 'text/html' })).toBe(
      THROUGH
    )
    expect(await status('/oauth/authorize', {}, 'POST')).toBe(401)
    expect(
      await status('/oauth/authorize', { ...session, 'sec-fetch-site': 'cross-site' }, 'POST')
    ).toBe(403)
    expect(
      await status('/oauth/authorize', { ...session, 'sec-fetch-site': 'same-origin' }, 'POST')
    ).toBe(THROUGH)
    // Not before a password exists
    await unchosen(async () => {
      const early = await answer('/oauth/register', {}, 'POST')
      expect(early.status).toBe(401)
      expect(await early.text()).toBe('No password yet: choose it at /setup\n')
      expect(await status('/.well-known/oauth-authorization-server')).toBe(401)
    })
  })

  it('offers only /setup until a password is chosen, never after', async () => {
    await unchosen(async () => {
      const page = await answer('/sleep', { accept: 'text/html' })
      expect(page.status).toBe(302)
      expect(page.headers.get('location')).toBe('/setup')
      expect((await answer('/login', { accept: 'text/html' })).headers.get('location')).toBe(
        '/setup'
      )
      expect(await status('/setup', { accept: 'text/html' })).toBe(THROUGH)
      expect(await status('/auth/setup', { 'sec-fetch-site': 'same-origin' }, 'POST')).toBe(THROUGH)
      expect(await status('/rpc', {}, 'POST')).toBe(401)
      expect(await status('/auth/login', {}, 'POST')).toBe(401)
      expect(await status('/mcp', { authorization: 'Bearer demo' })).toBe(401)
      // Even before a password: not from another site
      expect(await status('/auth/setup', { 'sec-fetch-site': 'cross-site' }, 'POST')).toBe(403)
      expect(await status('/healthz')).toBe(THROUGH)
      expect(await status('/assets/index.js')).toBe(THROUGH)
    })
    const setup = await answer('/setup', { ...session, accept: 'text/html' })
    expect(setup.headers.get('location')).toBe('/login')
    const again = await answer('/auth/setup', session, 'POST')
    expect(again.status).toBe(403)
    expect(await again.text()).toBe('The password is already chosen\n')
  })

  it('refuses a POST from another site, even with the session', async () => {
    const refused = await answer('/rpc', { ...session, 'sec-fetch-site': 'cross-site' }, 'POST')
    expect(refused.status).toBe(403)
    expect(await refused.text()).toBe('Forbidden: a request from another site\n')
    expect(await status('/rpc', { ...session, 'sec-fetch-site': 'same-site' }, 'POST')).toBe(403)
    expect(await status('/races', { ...session, 'sec-fetch-site': 'cross-site' }, 'POST')).toBe(403)
    expect(await status('/sleep', { ...session, 'sec-fetch-site': 'cross-site' }, 'DELETE')).toBe(
      403
    )
    expect(await status('/auth/logout', { 'sec-fetch-site': 'cross-site' }, 'POST')).toBe(403)
    expect(await status('/auth/login', { origin: 'https://evil.test' }, 'POST')).toBe(403)
    expect(await status('/auth/login', { origin: 'null' }, 'POST')).toBe(403)
    expect(await status('/rpc', { ...session, 'sec-fetch-site': 'same-origin' }, 'POST')).toBe(
      THROUGH
    )
    // A browser's own navigation (an address typed, a bookmark)
    expect(await status('/rpc', { ...session, 'sec-fetch-site': 'none' }, 'POST')).toBe(THROUGH)
    expect(await status('/rpc', { ...session, origin: `https://${HOST}` }, 'POST')).toBe(THROUGH)
    // A link from another site is a GET: it still opens the page
    expect(
      await status('/', { ...session, accept: 'text/html', 'sec-fetch-site': 'cross-site' })
    ).toBe(THROUGH)
  })

  it('sends a page without the session to the login, refuses anything else', async () => {
    const page = await answer('/garmin?x=1', { accept: 'text/html' })
    expect(page.status).toBe(302)
    expect(page.headers.get('location')).toBe('/login?next=%2Fgarmin%3Fx%3D1')
    const call = await answer('/rpc', {}, 'POST')
    expect(call.status).toBe(401)
    expect(await call.text()).toBe('Unauthorized: log in at /login\n')
    // Not a page: a script's fetch, a file
    expect(await status('/garmin')).toBe(401)
    expect(await status('/', { cookie: `${SESSION_COOKIE}=nope`, accept: 'text/html' })).toBe(302)
    expect(await status('/', { cookie: `a=b; ${SESSION_COOKIE}=ok`, accept: 'text/html' })).toBe(
      THROUGH
    )
    expect(await status('/rpc', session, 'POST')).toBe(THROUGH)
    for (const path of ['/withings/connect', '/withings/callback?code=x', '/demo/A/B/0.mp4']) {
      expect(await status(path), path).toBe(401)
      expect(await status(path, session), path).toBe(THROUGH)
    }
  })

  it('refuses a path the URL parser would rewrite: the router matches it as it came', async () => {
    // As a raw client sends it (a browser, like `new Request`, rewrites it first)
    const raw = (target: string) =>
      Effect.runPromise(
        Gate.gate(HttpServerRequest.fromWeb(requestOf('/', {})).modify({ url: target })).pipe(
          Effect.provide(Layer.merge(auth, oauth))
        )
      )
    // Each reads as an open path (/assets/x.js, /healthz, /login) but is another route's
    for (const target of [
      '/api/races/..\\..\\assets\\x.js',
      '/demo/%2e%2e/assets/x.js',
      '/terrain/../assets/x.js',
      '/anatomy/..\\healthz',
      '/races/..\\login?next=/',
      'https://garmin.test/assets/x.js',
    ]) {
      const refused = await raw(target)
      expect(refused?.status, target).toBe(400)
    }
    for (const target of ['/assets/x.js', '/healthz', '/login?next=%2Fsleep%3Fdays%3D90']) {
      expect(await raw(target), target).toBeUndefined()
    }
    expect((await raw('/races/trail%20des%20%C3%A9crins-2027'))?.status).toBe(401)
  })

  it('sets the security headers on every answer, a refusal or a route’s', async () => {
    for (const response of [await answer('/rpc', {}, 'POST'), await answer('/', session)]) {
      expect(Object.fromEntries(response.headers)).toMatchObject({
        'content-security-policy':
          "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        'x-frame-options': 'DENY',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'same-origin',
        'strict-transport-security': 'max-age=31536000',
        'cache-control': 'private, no-store',
      })
    }
    // Kept out of caches unless the answer says otherwise
    const cached = await answer('/cached', session)
    expect(cached.headers.get('cache-control')).toBe('private, max-age=60')
    expect(cached.headers.get('x-frame-options')).toBe('DENY')
  })
})

describe('what the routes read from a request', () => {
  const read = (url: string, headers: Record<string, string> = {}) =>
    HttpServerRequest.fromWeb(new Request(url, { headers }))

  it('only goes back to a path of this site', () => {
    expect(safeNext('/garmin')).toBe('/garmin')
    expect(safeNext('//evil.test')).toBe('/')
    expect(safeNext('/\\evil.test')).toBe('/')
    expect(safeNext('https://evil.test')).toBe('/')
    expect(safeNext(null)).toBe('/')
    expect(safeNext(undefined)).toBe('/')
    // A browser drops the tab and the newline: //evil.test
    expect(safeNext('/\t/evil.test')).toBe('/')
    expect(safeNext('/\n/evil.test')).toBe('/')
    // Dot segments that leave `//`
    expect(safeNext('/..//evil.test')).toBe('/')
    expect(safeNext('/%2e%2e//evil.test')).toBe('/')
    expect(safeNext('/.//evil.test')).toBe('/')
    expect(safeNext('/sleep?days=90')).toBe('/sleep?days=90')
  })

  it('reads the client from the proxy, the cookie Secure but on localhost', () => {
    expect(clientOf(read('http://x/', { 'x-forwarded-for': '6.6.6.6, 1.2.3.4' }))).toBe('1.2.3.4')
    expect(clientOf(read('http://x/'))).toBe('direct')
    // Behind the TLS proxy the app sees http
    expect(secureCookie(read('http://x/auth/login', { host: 'garmin.example' }))).toBe(true)
    expect(secureCookie(read('http://x/auth/login', { host: 'localhost:3000' }))).toBe(false)
    expect(secureCookie(read('http://x/auth/login', { host: '127.0.0.1:3000' }))).toBe(false)
  })

  it('names the site from the Host: https behind the proxy, as is on localhost', () => {
    expect(publicOrigin(read('http://x/mcp', { host: 'garmin.example' }))).toBe(
      'https://garmin.example'
    )
    expect(publicOrigin(read('http://x/mcp', { host: 'localhost:3000' }))).toBe(
      'http://localhost:3000'
    )
    expect(originOf('[::1]:3000')).toBe('http://[::1]:3000')
    expect(originOf(undefined)).toBe('http://localhost')
    expect(originOf('not a host')).toBe('http://localhost')
  })
})

describe('the session’s forms', () => {
  const PASSWORD = 'correct horse battery'
  const NEXT_PASSWORD = 'a brand new password'

  // The real password and OAuth services over a fresh directory: a wrong password's second is
  // waited
  const runtime = ManagedRuntime.make(testLayer(Layer.merge(Auth.layer, OAuth.layer)))
  const server = HttpRouter.toWebHandler(
    Layer.mergeAll(
      Gate.layer,
      Session.layer,
      HttpRouter.add('GET', '/garmin', HttpServerResponse.text('page')),
      HttpRouter.add('*', '/mcp', HttpServerResponse.text('mcp'))
    ).pipe(Layer.provide(Layer.effectContext(runtime.contextEffect))),
    { disableLogger: true }
  )
  afterAll(async () => {
    await server.dispose()
    await runtime.dispose()
  })

  const get = (path: string, headers: Record<string, string> = {}) =>
    server.handler(requestOf(path, { headers }))
  // A form as a browser posts it, with its length
  const post = (
    path: string,
    fields: Record<string, string>,
    headers: Record<string, string> = {}
  ) => {
    const body = new URLSearchParams(fields).toString()
    return server.handler(
      requestOf(path, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'content-length': String(Buffer.byteLength(body)),
          'sec-fetch-site': 'same-origin',
          ...headers,
        },
        body,
      })
    )
  }
  const location = (response: Response) => response.headers.get('location')
  // The session a 303 sets, as the Cookie header a browser sends back
  const cookieOf = (response: Response) => {
    const set = response.headers.get('set-cookie') ?? ''
    expect(set).toMatch(
      new RegExp(
        String.raw`^${SESSION_COOKIE}=\d+\.[\w-]+; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`,
        'u'
      )
    )
    return { cookie: set.slice(0, set.indexOf(';')) }
  }
  const opens = async (headers: Record<string, string>) => (await get('/garmin', headers)).status

  let session = { cookie: '' }

  it('chooses the first password on /setup, once, and logs that browser in', async () => {
    const page = await get('/', { accept: 'text/html' })
    expect(page.status).toBe(302)
    expect(location(page)).toBe('/setup')
    expect(location(await post('/auth/setup', { password: PASSWORD, again: 'another' }))).toBe(
      '/setup?error=mismatch'
    )
    expect(location(await post('/auth/setup', { password: '', again: '' }))).toBe(
      '/setup?error=empty'
    )
    // Past a small form's size, or without a length: unread
    const large = await post('/auth/setup', { password: 'x'.repeat(5000), again: 'x' })
    expect(large.status).toBe(413)
    const unsized = await post(
      '/auth/setup',
      { password: PASSWORD, again: PASSWORD },
      { 'content-length': '' }
    )
    expect(unsized.status).toBe(413)

    const chosen = await post('/auth/setup', { password: PASSWORD, again: PASSWORD })
    expect(chosen.status).toBe(303)
    expect(location(chosen)).toBe('/garmin')
    expect(chosen.headers.get('set-cookie')).toMatch(/; Secure$/u)
    session = cookieOf(chosen)
    expect(await opens(session)).toBe(200)
    expect(await opens({})).toBe(401)
    // Never a second one
    const again = await post('/auth/setup', { password: 'someone else', again: 'someone else' })
    expect(again.status).toBe(403)
    // The password is the MCP's bearer token too
    expect((await get('/mcp', { authorization: `Bearer ${PASSWORD}` })).status).toBe(200)
  })

  it('logs in with the password, back to where the visitor was going', async () => {
    const page = await get('/garmin?x=1', { accept: 'text/html' })
    expect(location(page)).toBe('/login?next=%2Fgarmin%3Fx%3D1')
    const wrong = await post('/auth/login', { password: 'not it', next: '/sleep?days=90' })
    expect(wrong.status).toBe(303)
    expect(location(wrong)).toBe('/login?error=wrong&next=%2Fsleep%3Fdays%3D90')
    expect(wrong.headers.get('set-cookie')).toBeNull()
    expect(location(await post('/auth/login', { next: '/sleep' }))).toBe(
      '/login?error=wrong&next=%2Fsleep'
    )

    const right = await post('/auth/login', { password: PASSWORD, next: '/garmin?x=1' })
    expect(right.status).toBe(303)
    expect(location(right)).toBe('/garmin?x=1')
    expect(await opens(cookieOf(right))).toBe(200)
    // Never to another site, and to the home page without a path
    expect(location(await post('/auth/login', { password: PASSWORD, next: '//evil.test' }))).toBe(
      '/'
    )
    expect(location(await post('/auth/login', { password: PASSWORD }))).toBe('/')
    // On localhost the cookie is not Secure: the browser would not send it back over http
    const local = await post(
      '/auth/login',
      { password: PASSWORD },
      { host: 'localhost:3000', origin: 'http://localhost:3000' }
    )
    expect(local.headers.get('set-cookie')).toMatch(/; Max-Age=2592000$/u)
    // Not from another site
    const foreign = await post(
      '/auth/login',
      { password: PASSWORD },
      { 'sec-fetch-site': 'cross-site' }
    )
    expect(foreign.status).toBe(403)
  })

  it('changes the password for the current one, logging the other browsers out', async () => {
    expect(
      (await post('/auth/password', { current: PASSWORD, password: 'x', again: 'x' })).status
    ).toBe(401)
    const change = (fields: Record<string, string>) => post('/auth/password', fields, session)
    expect(
      location(await change({ current: PASSWORD, password: NEXT_PASSWORD, again: 'another' }))
    ).toBe('/password?error=mismatch')
    expect(
      location(await change({ current: 'not it', password: NEXT_PASSWORD, again: NEXT_PASSWORD }))
    ).toBe('/password?error=wrong')
    expect(location(await change({ current: PASSWORD, password: '', again: '' }))).toBe(
      '/password?error=empty'
    )
    const other = cookieOf(await post('/auth/login', { password: PASSWORD }))

    const changed = await change({
      current: PASSWORD,
      password: NEXT_PASSWORD,
      again: NEXT_PASSWORD,
    })
    expect(changed.status).toBe(303)
    expect(location(changed)).toBe('/password?changed=1')
    // This browser stays logged in, with a new session; the others are logged out
    const kept = cookieOf(changed)
    expect(await opens(kept)).toBe(200)
    expect(await opens(session)).toBe(401)
    expect(await opens(other)).toBe(401)
    session = kept
    expect((await get('/mcp', { authorization: `Bearer ${PASSWORD}` })).status).toBe(401)
    expect((await get('/mcp', { authorization: `Bearer ${NEXT_PASSWORD}` })).status).toBe(200)
  })

  it('logs every browser out, and forgets this one’s cookie', async () => {
    expect((await post('/auth/logout', {})).status).toBe(401)
    const other = cookieOf(await post('/auth/login', { password: NEXT_PASSWORD }))
    const out = await post('/auth/logout', {}, session)
    expect(out.status).toBe(303)
    expect(location(out)).toBe('/login')
    expect(out.headers.get('set-cookie')).toBe(
      `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure`
    )
    expect(await opens(session)).toBe(401)
    expect(await opens(other)).toBe(401)
    // The MCP's token stays
    expect((await get('/mcp', { authorization: `Bearer ${NEXT_PASSWORD}` })).status).toBe(200)
  })

  it('answers 404 for what no route knows, behind the session all the same', async () => {
    expect((await get('/nope')).status).toBe(401)
    const again = cookieOf(await post('/auth/login', { password: NEXT_PASSWORD }))
    const missing = await get('/nope', again)
    expect(missing.status).toBe(404)
    expect(await missing.text()).toBe('Not found\n')
    expect(missing.headers.get('x-frame-options')).toBe('DENY')
  })
})
