import { ByteSize, Effect, Option, Array as Arr, String as Str, pipe } from 'effect'
import { HttpServerRequest, HttpServerResponse, UrlParams } from 'effect/http'

// What the server's routes read from a request, behind the TLS proxy.

type Request = HttpServerRequest.HttpServerRequest

// The request's URL (the Host header names the site)
export const urlOf = (request: Request) =>
  Option.getOrElse(HttpServerRequest.toURL(request), () => new URL('http://localhost/'))

// Who is guessing: the address the reverse proxy saw, the last of X-Forwarded-For, which a
// client cannot forge; without a proxy, one bucket for all
export const clientOf = (request: Request) => {
  const last = pipe(
    request.headers['x-forwarded-for'] ?? '',
    Str.split(','),
    Arr.lastNonEmpty,
    Str.trim
  )
  return last === '' ? 'direct' : last
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])

const local = (request: Request) => LOCAL.has(urlOf(request).hostname)

// The app's address as its clients see it, from the Host they named: https behind the TLS proxy,
// as is on localhost. The MCP's URL (`${origin}/mcp`) is the resource OAuth tokens are for.
export const originOf = (host: string | undefined) => {
  const url = URL.parse(`http://${host ?? 'localhost'}/`) ?? new URL('http://localhost/')
  return LOCAL.has(url.hostname) ? url.origin : `https://${url.host}`
}

export const publicOrigin = (request: Request) => originOf(request.headers.host)

// A cookie is Secure but on http://localhost (the app behind a TLS proxy sees http)
export const secureCookie = (request: Request) => !local(request)

export const bearerOf = (request: Request) =>
  /^Bearer (.+)$/iu.exec(request.headers.authorization ?? '')?.[1]

// Where to go back after the login: a path of this site only. Printable ASCII only (a browser
// drops a tab, so `/<tab>/evil.test` would be `//evil.test`), and what it resolves to stays here.
const HERE = 'http://health.invalid'
export const safeNext = (next: string | null | undefined) => {
  if (typeof next !== 'string' || !/^\/[!-~]*$/u.test(next)) {
    return '/'
  }
  const url = new URL(next, HERE)
  // `/..//evil.test` resolves to the path `//evil.test`: another site again
  const path = `${url.pathname}${url.search}${url.hash}`
  return url.origin === HERE && /^\/(?![/\\])/u.test(path) ? path : '/'
}

// Whether the body says its size, `max` bytes at most: without a length, or past it, it is not
// read
export const sized = (request: Request, max: number) => {
  const length = Number(request.headers['content-length'])
  return Number.isInteger(length) && length > 0 && length <= max
}

// The read stops at `max` bytes too, whatever the length the client declared
export const capped = (max: number) =>
  Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.bytes(max))

// A small form by default (a password or two and a path, an OAuth request)
const MAX_FORM = 4096

// A urlencoded form's fields, each one's first value; undefined past `max` bytes or without a
// length (unread), or when it cannot be read
export const formOf = (request: Request, max = MAX_FORM) =>
  sized(request, max)
    ? request.urlParamsBody.pipe(
        capped(max),
        Effect.map(
          (params) => (name: string) => Option.getOrUndefined(UrlParams.getFirst(params, name))
        ),
        Effect.orElseSucceed(() => {})
      )
    : Effect.undefined

// The answer to a form `formOf` did not read
export const tooLarge = HttpServerResponse.text('Payload too large\n', { status: 413 })

// After a POST: the browser goes on with a GET
export const seeOther = (location: string) => HttpServerResponse.redirect(location, { status: 303 })
