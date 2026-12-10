import { Effect, Option } from 'effect'
import { HttpRouter, HttpServerRequest, HttpServerResponse, UrlParams } from 'effect/http'

import { Auth, SESSION_COOKIE, type Session } from '../auth.ts'
import { OAuth } from '../oauth/oauth.ts'

import { clientOf, safeNext, secureCookie } from './request.ts'

// The web session's forms (plain POSTs, each answered by a redirect): the login, the logout, the
// first password and its change. The pages are ui/pages/{Login,Setup,Password}Page.ts.

type Request = HttpServerRequest.HttpServerRequest

const MAX_FORM = 4096

// A small form's fields (a password or two and a path): none past MAX_FORM bytes, unread
const formOf = (request: Request) =>
  Effect.gen(function* () {
    const length = Number(request.headers['content-length'])
    if (!Number.isInteger(length) || length <= 0 || length > MAX_FORM) return undefined
    const params = yield* request.urlParamsBody
    return (name: string) => {
      const value = Option.getOrUndefined(UrlParams.getFirst(params, name))
      return typeof value === 'string' ? value : undefined
    }
  }).pipe(Effect.orElseSucceed(() => undefined))

const tooLarge = HttpServerResponse.text('Payload too large\n', { status: 413 })

const seeOther = (location: string) => HttpServerResponse.redirect(location, { status: 303 })

// The session cookie for a browser: 30 days, or none (maxAge 0)
const withSession = (
  response: HttpServerResponse.HttpServerResponse,
  request: Request,
  session: Session
) =>
  HttpServerResponse.setHeader(
    response,
    'set-cookie',
    `${SESSION_COOKIE}=${session.value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${session.maxAge}${secureCookie(request) ? '; Secure' : ''}`
  )

export const layer = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const auth = yield* Auth
    const oauth = yield* OAuth

    // The password, then the session cookie and back to where the visitor was going
    yield* router.add(
      'POST',
      '/auth/login',
      Effect.fnUntraced(function* (request) {
        const field = yield* formOf(request)
        if (field === undefined) return tooLarge
        const password = field('password')
        const next = safeNext(field('next'))
        const verdict =
          password === undefined ? 'wrong' : yield* auth.verify(password, clientOf(request))
        if (verdict !== 'ok') {
          const error = verdict === 'throttled' ? 'busy' : 'wrong'
          return seeOther(`/login?error=${error}&next=${encodeURIComponent(next)}`)
        }
        return withSession(seeOther(next), request, yield* auth.issueSession)
      })
    )

    // Logs every browser out (behind the gate: only with a session), and forgets this one's
    // cookie. Failing, this browser is logged out all the same.
    yield* router.add(
      'POST',
      '/auth/logout',
      Effect.fnUntraced(function* (request) {
        yield* auth.logout.pipe(Effect.catchCause((cause) => Effect.logError('logout', cause)))
        return withSession(seeOther('/login'), request, { value: '', maxAge: 0 })
      })
    )

    // The first password, only while there is none (see gate.ts): then the session, and on to
    // connecting the Garmin account
    yield* router.add(
      'POST',
      '/auth/setup',
      Effect.fnUntraced(function* (request) {
        const field = yield* formOf(request)
        if (field === undefined) return tooLarge
        const password = field('password') ?? ''
        if (password !== field('again')) return seeOther('/setup?error=mismatch')
        const outcome = yield* auth.setup(password)
        if (outcome === 'exists') return seeOther('/login')
        if (typeof outcome === 'string') return seeOther(`/setup?error=${outcome}`)
        return withSession(seeOther('/garmin'), request, outcome)
      })
    )

    // A new password, for the current one: this browser keeps a session, every other one and
    // the MCP's clients must log in again (the password's, or OAuth's: every grant is revoked)
    yield* router.add(
      'POST',
      '/auth/password',
      Effect.fnUntraced(function* (request) {
        const field = yield* formOf(request)
        if (field === undefined) return tooLarge
        const next = field('password') ?? ''
        if (next !== field('again')) return seeOther('/password?error=mismatch')
        const outcome = yield* auth.change(field('current') ?? '', next, clientOf(request))
        if (typeof outcome === 'string') return seeOther(`/password?error=${outcome}`)
        yield* oauth.revokeAll
        return withSession(seeOther('/password?changed=1'), request, outcome)
      })
    )
  })
)
