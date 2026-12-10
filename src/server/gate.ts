import { Effect, Record as Rec, Array as Arr, String as Str, Option } from 'effect'
import type { Cause } from 'effect'
import { HttpRouter, HttpServerError, HttpServerRequest, HttpServerResponse } from 'effect/http'

import { Auth, SESSION_COOKIE } from '../auth.ts'
import type { Verdict } from '../auth.ts'
import { isOAuthToken, OAuth } from '../oauth/oauth.ts'

import { bearerOf, clientOf, publicOrigin, urlOf } from './request.ts'

// The password in front of everything, and the headers of every answer.

type Request = HttpServerRequest.HttpServerRequest

// On every answer: not framed by another site (clickjacking on the Garmin login form), no MIME
// sniffing, no URL sent to other sites, HTTPS only once seen over HTTPS, and pages of health data
// kept out of caches (unless the answer says otherwise)
const HEADERS: Record<string, string> = {
  'content-security-policy':
    "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
  'x-frame-options': 'DENY',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'strict-transport-security': 'max-age=31536000',
  'cache-control': 'private, no-store',
}

const secured = (response: HttpServerResponse.HttpServerResponse) =>
  HttpServerResponse.setHeaders(
    response,
    Rec.fromEntries(
      Arr.filter(Rec.toEntries(HEADERS), ([name]) => response.headers[name] === undefined)
    )
  )

const text = (body: string, status: number, headers: Record<string, string> = {}) =>
  HttpServerResponse.text(body, { status, headers })

// The OAuth server's open endpoints (see oauth/oauth.ts): its metadata, the registration, the
// token and revocation endpoints. They take no cookie: no CSRF.
const OAUTH_OPEN: ReadonlySet<string> = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-authorization-server',
  '/oauth/register',
  '/oauth/token',
  '/oauth/revoke',
])

// What a browser fetches before any login: the built scripts, the themes and their fonts, the
// icons and the manifest
const OPEN =
  /^\/(?:assets|themes|fonts|models)\/|^\/(?:favicon\.ico|manifest\.webmanifest|[\w-]+\.(?:png|svg))$/u

// A state-changing request from another site (CSRF): browsers say where it comes from with
// Sec-Fetch-Site, older ones with Origin. Without either, not a browser: it needs the cookie.
const crossSite = (request: Request, url: URL) => {
  const site = request.headers['sec-fetch-site']
  if (site !== undefined) {
    return site !== 'same-origin' && site !== 'none'
  }
  const origin = request.headers.origin
  if (origin === undefined) {
    return false
  }
  try {
    return new URL(origin).host !== url.host
  } catch {
    return true
  }
}

// An OAuth access token for this MCP, else the password (throttled)
const verifyBearer = Effect.fn('Gate.verifyBearer')(function* (token: string, request: Request) {
  const oauth = yield* OAuth
  if (yield* oauth.verify(token, `${publicOrigin(request)}/mcp`)) {
    return 'ok' satisfies Verdict
  }
  // An OAuth token refused is not a wrong password: no scrypt, no throttle
  if (isOAuthToken(token)) {
    return 'wrong' satisfies Verdict
  }
  const auth = yield* Auth
  return yield* auth.verifyBearer(token, clientOf(request))
})

const throttled = text('Too many wrong passwords: try again in a minute\n', 429, {
  'retry-after': '60',
})

// The path as the client sent it, which the router matches
const sentPath = (request: Request) => {
  const end = Option.getOrElse(Str.search(request.url, /[?#]/u), () => -1)
  return end === -1 ? request.url : Str.slice(request.url, 0, end)
}

// What stops a request: its answer, or nothing to let it through
type Refusal = Option.Option<HttpServerResponse.HttpServerResponse>
const through: Refusal = Option.none()
const refuse = (body: string, status: number, headers: Record<string, string> = {}): Refusal =>
  Option.some(text(body, status, headers))
const redirect = (location: string): Refusal =>
  Option.some(HttpServerResponse.redirect(location, { status: 302 }))

// A bearer token's verdict: it opens, or one guess too many, or `unauthorized`
const bearerGate = (verdict: Verdict, unauthorized: Refusal): Refusal => {
  if (verdict === 'ok') {
    return through
  }
  return verdict === 'throttled' ? Option.some(throttled) : unauthorized
}

// The static files, the login page and its form are open, and until a password is chosen only
// the page that chooses it; everything else (pages, /authorize, the pages' calls) needs the web
// session, a page redirecting to the login
const sessionGate = Effect.fnUntraced(function* (request: Request, url: URL) {
  const auth = yield* Auth
  const path = url.pathname
  const page = request.method === 'GET' && Str.includes(request.headers.accept ?? '', 'text/html')
  if (OPEN.test(path)) {
    return through
  }
  const setup = path === '/setup' || path === '/auth/setup'
  // No password yet: only the page that chooses it
  if (!(yield* auth.hasPassword)) {
    if (setup) {
      return through
    }
    return page ? redirect('/setup') : refuse('No password yet: choose it at /setup\n', 401)
  }
  if (setup) {
    return page ? redirect('/login') : refuse('The password is already chosen\n', 403)
  }
  if (path === '/login' || path === '/auth/login') {
    return through
  }
  const session = request.cookies[SESSION_COOKIE]
  if (session !== undefined && (yield* auth.verifySession(session))) {
    return through
  }
  if (page) {
    return redirect(`/login?next=${encodeURIComponent(path + url.search)}`)
  }
  return refuse('Unauthorized: log in at /login\n', 401)
})

// The health check is open; the MCP takes an OAuth access token or the password as a bearer
// token, its 401 pointing to the OAuth metadata; the OAuth endpoints are open once a password
// exists; the API (/rpc, /api) takes a bearer token too, or else the web session; a POST (or any
// other method that changes something) from another site is refused; the rest is the web
// session's (see sessionGate). None lets the request through.
export const gate = Effect.fn('Gate.gate')(function* (request: Request) {
  const auth = yield* Auth
  const url = urlOf(request)
  const path = url.pathname
  // The rules below read the path the URL parser gives, which rewrites a backslash or a dot
  // segment (`/api/races/..\..\assets\x` reads `/assets/x`, open); the router matches the path
  // as sent, another route's. A browser rewrites it before sending: any other client is refused.
  if (sentPath(request) !== path) {
    return refuse('Bad request\n', 400)
  }
  if (path === '/healthz') {
    return through
  }
  const bearer = bearerOf(request)
  // As the router matches it: any case, trailing slash
  if (/^\/mcp\/?$/iu.test(path)) {
    const verdict: Verdict =
      bearer === undefined || !(yield* auth.hasPassword)
        ? 'wrong'
        : yield* verifyBearer(bearer, request)
    // RFC 9728: where the client finds how to get a token
    const metadata = `resource_metadata="${publicOrigin(request)}/.well-known/oauth-protected-resource/mcp"`
    return bearerGate(
      verdict,
      refuse('Unauthorized\n', 401, {
        'www-authenticate': `Bearer ${bearer === undefined ? '' : 'error="invalid_token", '}${metadata}, scope="mcp"`,
      })
    )
  }
  if (OAUTH_OPEN.has(path)) {
    return (yield* auth.hasPassword)
      ? through
      : refuse('No password yet: choose it at /setup\n', 401)
  }
  // The API (RPC, OpenAPI) with a bearer token, as the MCP: a script's. Without one, the web
  // session below (a page's calls). A bearer is no CSRF: another site cannot send one.
  if (/^\/(?:rpc|api)(?:\/|$)/iu.test(path) && bearer !== undefined) {
    const verdict: Verdict = (yield* auth.hasPassword)
      ? yield* verifyBearer(bearer, request)
      : 'wrong'
    return bearerGate(
      verdict,
      refuse('Unauthorized\n', 401, { 'www-authenticate': 'Bearer error="invalid_token"' })
    )
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method) && crossSite(request, url)) {
    return refuse('Forbidden: a request from another site\n', 403)
  }
  return yield* sessionGate(request, url)
})

const notFound = (error: unknown) =>
  HttpServerError.isHttpServerError(error) && error.reason._tag === 'RouteNotFound'

// A route that failed: the answer is a 500 with nothing in it, and the server writes no line a
// request, so the reason is logged here. The path alone: a query can carry a code or a token.
const failed = (request: Request, cause: Cause.Cause<unknown>) =>
  Effect.flatMap(HttpServerError.causeResponse(cause), ([response]) =>
    response.status === 500
      ? Effect.logError(`${request.method} ${urlOf(request).pathname}`, cause)
      : Effect.void
  )

// In front of every route, the unknown ones included
export const layer = HttpRouter.middleware(
  Effect.gen(function* () {
    const context = yield* Effect.context<Auth | OAuth>()
    return (handler) =>
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest
        const refused = yield* gate(request).pipe(Effect.provideContext(context))
        if (Option.isSome(refused)) {
          return secured(refused.value)
        }
        return secured(
          yield* handler.pipe(
            Effect.catchIf(notFound, () => Effect.succeed(text('Not found\n', 404))),
            Effect.tapCause((cause) => failed(request, cause))
          )
        )
      })
  }),
  { global: true }
)
