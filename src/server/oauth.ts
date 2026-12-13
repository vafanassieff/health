import { Effect, String as Str, Record as Rec, Array as Arr, pipe } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'
import type { HttpServerRequest } from 'effect/http'

import { OAuth, SCOPE } from '../oauth/oauth.ts'
import type { AuthorizeRequest, Authorization, Refusal } from '../oauth/oauth.ts'

import { capped, clientOf, formOf, publicOrigin, sized, tooLarge, urlOf } from './request.ts'

// The MCP's OAuth server over HTTP (see oauth/oauth.ts): the metadata MCP clients look for, the
// registration, the consent page and its form, the token and revocation endpoints. The gate
// (gate.ts) opens them all but the consent, which needs the web session.

type Request = HttpServerRequest.HttpServerRequest

const json = (body: unknown, status = 200) =>
  HttpServerResponse.jsonUnsafe(body, { status, headers: { 'cache-control': 'no-store' } })

// RFC 9728: the MCP, and who issues its tokens
const resourceMetadata = (origin: string) => ({
  resource: `${origin}/mcp`,
  authorization_servers: [origin],
  scopes_supported: [SCOPE],
  bearer_methods_supported: ['header'],
  resource_name: 'Health',
})

// RFC 8414: how to register, authorize and get tokens
const serverMetadata = (origin: string) => ({
  issuer: origin,
  authorization_endpoint: `${origin}/authorize`,
  token_endpoint: `${origin}/oauth/token`,
  registration_endpoint: `${origin}/oauth/register`,
  revocation_endpoint: `${origin}/oauth/revoke`,
  scopes_supported: [SCOPE],
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  authorization_response_iss_parameter_supported: true,
})

// A registration's JSON, 16 KiB at most, unread past that. As application/json only: a web page
// cannot send that from another site without a preflight, which fails (no CORS).
const MAX_JSON = 16_384
const jsonOf = (request: Request): Effect.Effect<unknown> =>
  /^application\/json\s*(?:;|$)/iu.test(request.headers['content-type'] ?? '') &&
  sized(request, MAX_JSON)
    ? request.json.pipe(
        capped(MAX_JSON),
        Effect.orElseSucceed(() => {})
      )
    : Effect.undefined

// The ampersand first: the others' entities carry one
const escapeHtml = (value: string) =>
  pipe(
    value,
    Str.replaceAll('&', '&amp;'),
    Str.replaceAll('<', '&lt;'),
    Str.replaceAll('>', '&gt;'),
    Str.replaceAll('"', '&quot;'),
    Str.replaceAll("'", '&#39;')
  )

// The OAuth pages: plain HTML from the server, styled like the app's paper theme (ink on paper,
// at night as the system asks the page reversed: its token values, light and dark, and its two
// typefaces from /fonts). Every value in them goes through escapeHtml.
const STYLE = `
@font-face{font-family:'Newsreader';font-weight:200 800;font-display:swap;src:url('/fonts/newsreader.woff2') format('woff2')}
@font-face{font-family:'Archivo';font-weight:100 900;font-display:swap;src:url('/fonts/archivo.woff2') format('woff2')}
:root{color-scheme:light;--page:#f5f5f3;--surface:#ffffff;--ink:#0a0a0a;--ink-2:#3a3a3a;--line:#c9c9c5;--axis:#8a8a86;--ring:#0a0a0a;--accent:#0a0a0a;--accent-ink:#f5f5f3;--critical:#b5370b;--serif:'Newsreader',Georgia,serif;font-family:'Archivo',system-ui,-apple-system,'Segoe UI',sans-serif}
@media(prefers-color-scheme:dark){:root{color-scheme:dark;--page:#141311;--surface:#1c1b18;--ink:#ece8df;--ink-2:#c4bfb4;--line:#403d37;--axis:#6f6b63;--ring:#ece8df;--accent:#ece8df;--accent-ink:#141311;--critical:#e8754b}}
body{margin:0;background:var(--page);color:var(--ink);-webkit-font-smoothing:antialiased}
.shell{max-width:460px;margin:0 auto;padding:14vh 20px 32px}
.card{border-top:1px solid var(--ink);padding:18px 0 0}
h1{font-family:var(--serif);font-weight:400;font-size:36px;line-height:1.05;letter-spacing:-.025em;text-transform:lowercase;margin:0 0 12px}
p{color:var(--ink-2);font-size:14px;line-height:1.55;margin:8px 0}
strong{color:var(--ink);font-weight:600}
ul{color:var(--ink-2);font-size:14px;line-height:1.55;padding-left:18px;margin:8px 0}
code{font-size:13px}
.actions{display:flex;gap:8px;margin-top:20px}
button{font:inherit;font-size:13.5px;font-weight:500;padding:11px 16px;border-radius:0;cursor:pointer;border:0}
.primary{background:var(--accent);color:var(--accent-ink)}
.secondary{background:transparent;color:var(--ink);box-shadow:inset 0 0 0 1px var(--ring)}
.error{color:var(--critical)}
a{color:var(--ink);text-underline-offset:3px}`

const page = (
  title: string,
  body: string,
  { status = 200, head = '' }: { readonly status?: number; readonly head?: string } = {}
) =>
  HttpServerResponse.text(
    `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer">${head}<title>${escapeHtml(title)} · Health</title><style>${STYLE}</style></head><body><div class="shell"><div class="card">${body}</div></div></body></html>`,
    { status, contentType: 'text/html; charset=utf-8' }
  )

const AUTHORIZE_FIELDS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'code_challenge',
  'code_challenge_method',
  'state',
  'scope',
  'resource',
] as const

// The request's fields, from a query or a form (checked by OAuth.check)
const authorizeRequest = (field: (name: string) => string | null | undefined): AuthorizeRequest =>
  Rec.fromEntries(
    Arr.flatMap(AUTHORIZE_FIELDS, (name) => {
      const value = field(name)
      return typeof value === 'string' ? [[name, value]] : []
    })
  )

const REFUSALS: Record<Refusal, string> = {
  client: "Cette application n'est pas enregistrée (ou plus) : reconnecte-la depuis son côté.",
  redirect: "L'adresse de retour ne correspond pas à celle que l'application a enregistrée.",
  response_type: 'Seul le flux « code » est accepté.',
  pkce: 'La demande doit porter un défi PKCE (S256).',
  resource: 'La demande vise un autre serveur que ce MCP.',
  state: 'Le paramètre state est trop long.',
}

const refusedPage = (refusal: Refusal) =>
  page(
    'Demande refusée',
    `<h1>Demande refusée</h1><p class="error">${escapeHtml(REFUSALS[refusal])}</p><p><a href="/">Retour à l'app</a></p>`,
    { status: 400 }
  )

// /authorize's page: who asks, what for, allow or deny (posted to /oauth/authorize)
const consentPage = (request: AuthorizeRequest, authorization: Authorization) => {
  const hidden = pipe(
    AUTHORIZE_FIELDS,
    Arr.flatMap((name) => {
      const value = request[name]
      return value === undefined
        ? []
        : [`<input type="hidden" name="${name}" value="${escapeHtml(value)}">`]
    }),
    Arr.join('')
  )
  const back = new URL(authorization.redirect_uri)
  return page(
    'Autoriser une application',
    `<h1>Autoriser ${escapeHtml(authorization.client_name)} ?</h1>
<p><strong>${escapeHtml(authorization.client_name)}</strong> demande l'accès au MCP Health.</p>
<ul>
<li>Il pourra lire toutes tes données : activités, sommeil, santé, synchronisations.</li>
<li>Lecture seule : il ne peut rien modifier, ni sur Garmin ni ici.</li>
<li>Jusqu'à ce que tu le révoques sur <a href="/access">Accès MCP</a>, ou changes le mot de passe.</li>
</ul>
<p>Retour vers <code>${escapeHtml(back.host)}</code>. Si tu n'as pas lancé cette connexion, refuse.</p>
<form method="post" action="/oauth/authorize">${hidden}<div class="actions"><button class="primary" type="submit" name="decision" value="allow">Autoriser</button><button class="secondary" type="submit" name="decision" value="deny">Refuser</button></div></form>`
  )
}

// Back to the client (its loopback redirect, out of this site): a page that goes there, as a
// redirect answering the consent form would be stopped by the CSP's form-action 'self'. Denied,
// only a local app is gone back to at once: a web address gets a link to follow, or not.
const backTo = (location: string, allowed: boolean) => {
  const href = escapeHtml(location)
  const title = allowed ? 'Accès autorisé' : 'Accès refusé'
  const atOnce = allowed || new URL(location).protocol === 'http:'
  return page(
    title,
    atOnce
      ? `<h1>${title}</h1><p>Retour vers l'application… <a href="${href}">Continuer</a></p>`
      : `<h1>${title}</h1><p>L'application n'a reçu aucun accès. <a href="${href}">Le lui dire</a> · <a href="/">Retour à l'app</a></p>`,
    atOnce ? { head: `<meta http-equiv="refresh" content="0;url=${href}">` } : {}
  )
}

export const layer = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const oauth = yield* OAuth

    // The metadata MCP clients look for: the MCP's (RFC 9728, at the root and suffixed with its
    // path), then its authorization server's (RFC 8414)
    const resource = (request: Request) =>
      Effect.succeed(json(resourceMetadata(publicOrigin(request))))
    yield* router.add('GET', '/.well-known/oauth-protected-resource', resource)
    yield* router.add('GET', '/.well-known/oauth-protected-resource/mcp', resource)
    yield* router.add('GET', '/.well-known/oauth-authorization-server', (request) =>
      Effect.succeed(json(serverMetadata(publicOrigin(request))))
    )

    // RFC 7591: an MCP client registers itself (open, as clients expect, throttled per address)
    yield* router.add(
      'POST',
      '/oauth/register',
      Effect.fnUntraced(function* (request) {
        const answer = yield* oauth.register(yield* jsonOf(request), clientOf(request))
        if (answer === 'throttled') {
          return json({ error: 'slow_down', error_description: 'Too many registrations.' }, 429)
        }
        return 'error' in answer ? json(answer, 400) : json(answer, 201)
      })
    )

    // The authorization endpoint, behind the web session: the gate sends a visitor without one
    // to the login first. The query is read as is.
    yield* router.add(
      'GET',
      '/authorize',
      Effect.fnUntraced(function* (request) {
        const query = urlOf(request).searchParams
        const asked = authorizeRequest((name) => query.get(name))
        const checked = yield* oauth.check(asked, `${publicOrigin(request)}/mcp`)
        return typeof checked === 'string' ? refusedPage(checked) : consentPage(asked, checked)
      })
    )

    // The consent form's POST, behind the web session and from this site only (see gate.ts): the
    // request checked again, then back to the client with a code, or access_denied
    yield* router.add(
      'POST',
      '/oauth/authorize',
      Effect.fnUntraced(function* (request) {
        const field = yield* formOf(request)
        if (field === undefined) {
          return tooLarge
        }
        const origin = publicOrigin(request)
        const allowed = field('decision') === 'allow'
        const answer = yield* oauth.answer(
          authorizeRequest(field),
          `${origin}/mcp`,
          origin,
          allowed
        )
        return typeof answer === 'string' ? refusedPage(answer) : backTo(answer.location, allowed)
      })
    )

    // The token endpoint: a code (with its PKCE verifier) or a refresh token for new tokens
    yield* router.add(
      'POST',
      '/oauth/token',
      Effect.fnUntraced(function* (request) {
        const field = yield* formOf(request)
        if (field === undefined) {
          return tooLarge
        }
        const answer = yield* oauth.token((name) => field(name) ?? null)
        if (!('error' in answer)) {
          return json(answer)
        }
        return json(answer, answer.error === 'invalid_client' ? 401 : 400)
      })
    )

    // RFC 7009: a client gives back its token; the grant goes with it. Always 200.
    yield* router.add(
      'POST',
      '/oauth/revoke',
      Effect.fnUntraced(function* (request) {
        const field = yield* formOf(request)
        if (field === undefined) {
          return tooLarge
        }
        const token = field('token')
        if (token !== undefined) {
          yield* oauth.revoke(token)
        }
        return HttpServerResponse.empty({ status: 200 })
      })
    )
  })
)
