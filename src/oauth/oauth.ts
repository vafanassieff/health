// oxlint-disable-next-line effecttsgo/node-builtin-import -- timingSafeEqual has no Effect equivalent
import { timingSafeEqual } from 'node:crypto'

import {
  Clock,
  Config,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Predicate,
  Schema,
  String as Str,
  Array as Arr,
  pipe,
} from 'effect'
import { Digest, SecureRandom } from 'effect/crypto'
import { Base64Url } from 'effect/encoding'
import type { SqlError } from 'effect/sql'

import { failureLog } from '../auth.ts'
import { connect, migrationsOf } from '../db.ts'

import type { AccessTokenRow, ClientRow, GrantRow } from './schema.ts'

// The MCP's OAuth 2.1 authorization server, as MCP clients (Claude Code) expect it: they find it
// from the MCP's 401 (RFC 9728, then RFC 8414), register themselves (RFC 7591, public clients),
// send the browser to /authorize, where the owner, logged in to the web app, allows them, then
// trade the code for tokens with PKCE (S256). Access tokens last an hour, refresh tokens 30 days,
// rotated at each use. Only their SHA-256 is kept, in AUTH_DATABASE_PATH. A new password revokes
// every grant (see server/session.ts); /access revokes one.

export const SCOPE = 'mcp'
const ACCESS_MS = 3_600_000
const REFRESH_MS = 30 * 86_400_000
const CODE_MS = 60_000
// Registrations nothing was ever authorized for: the newest only past 10 minutes (registering is
// open, throttled per address)
const IDLE_CLIENTS = 20
const YOUNG_MS = 600_000
// A previous refresh token presented this soon after its rotation: two processes of one client
// refreshing at once, not a leak
const RACE_MS = 30_000
const ACCESS_PREFIX = 'gma_'
const REFRESH_PREFIX = 'gmr_'

const migrationsFolder = migrationsOf('auth')

// RFC 6749's error answers (and RFC 7591's for the registration)
export type OAuthError = { readonly error: string; readonly error_description: string }
const failure = (error: string, description: string): OAuthError => ({
  error,
  error_description: description,
})

export interface RegisteredClient {
  readonly client_id: string
  readonly client_id_issued_at: number
  readonly client_name: string
  readonly redirect_uris: ReadonlyArray<string>
  readonly grant_types: ReadonlyArray<string>
  readonly response_types: ReadonlyArray<string>
  readonly token_endpoint_auth_method: 'none'
}

export interface TokenAnswer {
  readonly access_token: string
  readonly token_type: 'Bearer'
  readonly expires_in: number
  readonly refresh_token: string
  readonly scope: string
}

// /authorize's query, as given
export interface AuthorizeRequest {
  readonly response_type?: string | undefined
  readonly client_id?: string | undefined
  readonly redirect_uri?: string | undefined
  readonly code_challenge?: string | undefined
  readonly code_challenge_method?: string | undefined
  readonly state?: string | undefined
  readonly scope?: string | undefined
  readonly resource?: string | undefined
}

// A request fit to be shown to the owner, and approved
export interface Authorization {
  readonly client_id: string
  readonly client_name: string
  readonly redirect_uri: string
  readonly code_challenge: string
  readonly state: string | undefined
  readonly resource: string
}

// Why a request is not shown: never sent back to its redirect_uri, which may not be the client's
export type Refusal = 'client' | 'redirect' | 'response_type' | 'pkce' | 'resource' | 'state'

export interface GrantView {
  readonly id: string
  readonly client_name: string
  readonly redirect_host: string
  readonly created_at: string
  readonly used_at: string
}

// One of this server's tokens, by its look: never a password to check
export const isOAuthToken = (value: string) =>
  Str.startsWith(value, ACCESS_PREFIX) || Str.startsWith(value, REFRESH_PREFIX)

// The same MCP: a trailing slash aside
const sameResource = (asked: string, resource: string) =>
  Str.replace(asked, /\/$/u, '') === Str.replace(resource, /\/$/u, '')

const utf8 = new TextEncoder()
// A client's redirect URIs, from their JSON (this server wrote it: anything else is a defect)
const RedirectUris = Schema.fromJsonString(Schema.Array(Schema.String))
const redirectUrisOf = (client: Pick<ClientRow, 'redirect_uris'>) =>
  Effect.orDie(Schema.decodeEffect(RedirectUris)(client.redirect_uris))
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms))

// An https address, or http on this machine (a native app's loopback, RFC 8252); no fragment
export const redirectAllowed = (uri: string) => {
  if (uri.length > 512) {
    return false
  }
  try {
    const url = new URL(uri)
    if (url.hash !== '' || url.username !== '' || url.password !== '') {
      return false
    }
    if (url.protocol === 'https:') {
      return true
    }
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  } catch {
    return false
  }
}

const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/u
const challengePattern = /^[A-Za-z0-9_-]{43}$/u

// PKCE S256: the verifier's SHA-256, base64url, is the challenge given to /authorize
export const pkceMatches = Effect.fnUntraced(function* (verifier: string, challenge: string) {
  if (!verifierPattern.test(verifier)) {
    return false
  }
  const digest = yield* Digest.Digest
  const hash = yield* digest.digest(Digest.sha256, utf8.encode(verifier))
  const computed = Buffer.from(Base64Url.encode(hash))
  const expected = Buffer.from(challenge)
  return computed.length === expected.length && timingSafeEqual(computed, expected)
})

interface PendingCode {
  readonly client_id: string
  readonly redirect_uri: string
  readonly code_challenge: string
  readonly resource: string
  readonly expires: number
}

export class OAuth extends Context.Service<
  OAuth,
  {
    // An application registering itself, from `client` (see auth.ts's clientOf)
    readonly register: (
      body: unknown,
      client: string
    ) => Effect.Effect<RegisteredClient | OAuthError | 'throttled'>
    // An authorization request for the MCP at `resource`, checked
    readonly check: (
      request: AuthorizeRequest,
      resource: string
    ) => Effect.Effect<Authorization | Refusal>
    // Where the browser goes back to: the client's redirect_uri with a code, or with access_denied
    readonly answer: (
      request: AuthorizeRequest,
      resource: string,
      issuer: string,
      allowed: boolean
    ) => Effect.Effect<{ readonly location: string } | Refusal>
    // The token endpoint: a code or a refresh token for tokens (of the MCP the code was for)
    readonly token: (
      field: (name: string) => string | null
    ) => Effect.Effect<TokenAnswer | OAuthError>
    // RFC 7009: the grant of an access or refresh token, revoked
    readonly revoke: (token: string) => Effect.Effect<void>
    // An access token for the MCP at `resource`
    readonly verify: (token: string, resource: string) => Effect.Effect<boolean>
    readonly grants: Effect.Effect<ReadonlyArray<GrantView>>
    readonly revokeGrant: (id: string) => Effect.Effect<void>
    readonly revokeAll: Effect.Effect<void>
  }
>()('health/OAuth') {
  static readonly layer = Layer.effect(
    OAuth,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const digest = yield* Digest.Digest
      const random = yield* SecureRandom.SecureRandom
      const passwordPath = yield* Config.String('PASSWORD_PATH').pipe(
        Config.withDefault(path.join('.tokens', 'password'))
      )
      const file = yield* Config.String('AUTH_DATABASE_PATH').pipe(
        Config.withDefault(path.join(path.dirname(passwordPath), 'auth.db'))
      )
      yield* Effect.orDie(fs.makeDirectory(path.dirname(file), { recursive: true, mode: 0o700 }))
      const { sql, transaction } = yield* connect(file, yield* migrationsFolder, {
        foreignKeys: true,
      }).pipe(Effect.orDie)
      // A failing query is a defect: the request fails, nothing is half done (a read is one
      // statement, the writes of a request one transaction)
      const read = Effect.orDie
      const write = <A>(effect: Effect.Effect<A, SqlError.SqlError>) =>
        Effect.orDie(transaction(effect))
      const now = Clock.currentTimeMillis
      const sha256 = (value: string) => digest.digestHex(Digest.sha256, utf8.encode(value))
      // 32 random bytes: a code, a token after its prefix
      const secret = Effect.map(random.randomBytes(32), Base64Url.encode)
      const randomToken = (prefix: string) => Effect.map(secret, (value) => `${prefix}${value}`)

      // Codes live a minute, in memory: one use each
      const codes = new Map<string, PendingCode>()
      // Registrations, per address and in all: 10 and 60 a minute
      const registrations = failureLog()

      const register = Effect.fn('OAuth.register')(function* (body: unknown, from: string) {
        const at = yield* now
        if (registrations.blocked(from, at)) {
          return 'throttled' as const
        }
        registrations.record(from, at)
        if (!Predicate.isObject(body)) {
          return failure('invalid_client_metadata', 'A JSON object is expected.')
        }
        const metadata = body
        const uris = metadata['redirect_uris']
        if (
          !Arr.isArray(uris) ||
          uris.length === 0 ||
          uris.length > 5 ||
          !Arr.every(uris, (uri): uri is string => typeof uri === 'string' && redirectAllowed(uri))
        ) {
          return failure(
            'invalid_redirect_uri',
            'One to five redirect URIs: https, or http on localhost.'
          )
        }
        const grantTypes = metadata['grant_types']
        if (
          grantTypes !== undefined &&
          !(Arr.isArray(grantTypes) && grantTypes.includes('authorization_code'))
        ) {
          return failure('invalid_client_metadata', 'Only the authorization code grant.')
        }
        const named = metadata['client_name']
        const name =
          typeof named === 'string' && Str.trim(named) !== ''
            ? pipe(named, Str.trim, Str.slice(0, 100))
            : 'Application MCP'
        const id = yield* random.uuidV4()
        const redirectUris = yield* Effect.orDie(Schema.encodeEffect(RedirectUris)(uris))
        yield* write(
          Effect.gen(function* () {
            yield* sql`INSERT INTO clients ${sql.insert({
              id,
              name,
              redirect_uris: redirectUris,
              created_at: iso(at),
            })}`
            // The idle registrations past the newest IDLE_CLIENTS, but the young ones (one may be
            // on its way through /authorize)
            yield* sql`
              DELETE FROM clients WHERE id IN (
                SELECT id FROM clients
                WHERE id NOT IN (SELECT client_id FROM grants)
                  AND created_at <= ${iso(at - YOUNG_MS)}
                ORDER BY created_at DESC LIMIT -1 OFFSET ${IDLE_CLIENTS})`
          })
        )
        return {
          client_id: id,
          client_id_issued_at: Math.floor(at / 1000),
          client_name: name,
          redirect_uris: uris,
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        } satisfies RegisteredClient
      })

      const check = Effect.fn('OAuth.check')(function* (
        request: AuthorizeRequest,
        resource: string
      ) {
        const [client] =
          request.client_id === undefined
            ? []
            : yield* read(sql<Pick<ClientRow, 'id' | 'name' | 'redirect_uris'>>`
                SELECT id, name, redirect_uris FROM clients WHERE id = ${request.client_id}`)
        if (client === undefined) {
          return 'client' satisfies Refusal
        }
        const redirect = request.redirect_uri
        if (redirect === undefined || !Arr.contains(yield* redirectUrisOf(client), redirect)) {
          return 'redirect' satisfies Refusal
        }
        if (request.response_type !== 'code') {
          return 'response_type' satisfies Refusal
        }
        const challenge = request.code_challenge
        if (
          request.code_challenge_method !== 'S256' ||
          challenge === undefined ||
          !challengePattern.test(challenge)
        ) {
          return 'pkce' satisfies Refusal
        }
        if (request.resource !== undefined && !sameResource(request.resource, resource)) {
          return 'resource' satisfies Refusal
        }
        if (request.state !== undefined && request.state.length > 1024) {
          return 'state' satisfies Refusal
        }
        return {
          client_id: client.id,
          client_name: client.name,
          redirect_uri: redirect,
          code_challenge: challenge,
          state: request.state,
          resource,
        } satisfies Authorization
      })

      const answer = Effect.fn('OAuth.answer')(function* (
        request: AuthorizeRequest,
        resource: string,
        issuer: string,
        allowed: boolean
      ) {
        const checked = yield* check(request, resource)
        if (typeof checked === 'string') {
          return checked
        }
        const back = new URL(checked.redirect_uri)
        if (allowed) {
          const at = yield* now
          for (const [key, pending] of codes) {
            if (pending.expires <= at) {
              codes.delete(key)
            }
          }
          const code = yield* secret
          codes.set(yield* sha256(code), {
            client_id: checked.client_id,
            redirect_uri: checked.redirect_uri,
            code_challenge: checked.code_challenge,
            resource: checked.resource,
            expires: at + CODE_MS,
          })
          back.searchParams.set('code', code)
        } else {
          back.searchParams.set('error', 'access_denied')
        }
        if (checked.state !== undefined) {
          back.searchParams.set('state', checked.state)
        }
        // RFC 9207: which server answers
        back.searchParams.set('iss', issuer)
        return { location: back.toString() }
      })

      const matches = (verifier: string, challenge: string) =>
        Effect.provideService(pkceMatches(verifier, challenge), Digest.Digest, digest)

      // New tokens: an access token, and a refresh token to put on the grant
      const mint = Effect.fnUntraced(function* (at: number) {
        const access = yield* randomToken(ACCESS_PREFIX)
        const refresh = yield* randomToken(REFRESH_PREFIX)
        return {
          access: { hash: yield* sha256(access), expires_at: iso(at + ACCESS_MS) },
          refresh: { hash: yield* sha256(refresh), expires_at: iso(at + REFRESH_MS) },
          answer: {
            access_token: access,
            token_type: 'Bearer',
            expires_in: ACCESS_MS / 1000,
            refresh_token: refresh,
            scope: SCOPE,
          } satisfies TokenAnswer,
        }
      })

      // The expired: access tokens, and grants whose refresh token expired
      const sweep = (at: number) =>
        write(
          Effect.gen(function* () {
            yield* sql`DELETE FROM access_tokens WHERE expires_at <= ${iso(at)}`
            yield* sql`DELETE FROM grants WHERE refresh_expires_at <= ${iso(at)}`
          })
        )

      const token = Effect.fn('OAuth.token')(function* (field: (name: string) => string | null) {
        const at = yield* now
        yield* sweep(at)
        const clientId = field('client_id')
        const asked = field('resource')
        if (clientId === null) {
          return failure('invalid_request', 'client_id is missing.')
        }
        switch (field('grant_type') ?? '') {
          case 'authorization_code': {
            const code = field('code')
            const verifier = field('code_verifier')
            if (code === null || verifier === null) {
              return failure('invalid_request', 'code and code_verifier are required.')
            }
            const key = yield* sha256(code)
            const pending = codes.get(key)
            codes.delete(key)
            if (
              pending === undefined ||
              pending.expires <= at ||
              pending.client_id !== clientId ||
              pending.redirect_uri !== field('redirect_uri') ||
              !(yield* matches(verifier, pending.code_challenge)) ||
              (asked !== null && !sameResource(asked, pending.resource))
            ) {
              return failure('invalid_grant', 'The code is invalid, used or expired.')
            }
            const minted = yield* mint(at)
            const created = yield* write(
              Effect.gen(function* () {
                const [client] = yield* sql<Pick<ClientRow, 'id'>>`
                  SELECT id FROM clients WHERE id = ${clientId}`
                if (client === undefined) {
                  return false
                }
                const grantId = yield* random.uuidV4()
                yield* sql`INSERT INTO grants ${sql.insert({
                  id: grantId,
                  client_id: clientId,
                  scope: SCOPE,
                  resource: pending.resource,
                  created_at: iso(at),
                  used_at: iso(at),
                  refresh_hash: minted.refresh.hash,
                  refresh_expires_at: minted.refresh.expires_at,
                  refreshed_at: iso(at),
                })}`
                yield* sql`INSERT INTO access_tokens ${sql.insert({
                  ...minted.access,
                  grant_id: grantId,
                })}`
                return true
              })
            )
            if (!created) {
              return failure('invalid_client', 'The client is no longer registered.')
            }
            return minted.answer
          }
          case 'refresh_token': {
            const refresh = field('refresh_token')
            if (refresh === null) {
              return failure('invalid_request', 'refresh_token is required.')
            }
            const hash = yield* sha256(refresh)
            const minted = yield* mint(at)
            // One transaction: two refreshes with one token never both win
            const rotated = yield* write(
              Effect.gen(function* () {
                const [grant] = yield* sql<
                  Pick<GrantRow, 'id' | 'client_id' | 'resource' | 'refresh_expires_at'>
                >`
                  SELECT id, client_id, resource, refresh_expires_at FROM grants
                  WHERE refresh_hash = ${hash}`
                if (grant === undefined) {
                  // Spent already: a leak, unless a concurrent refresh just rotated it
                  const [spent] = yield* sql<Pick<GrantRow, 'id' | 'refreshed_at'>>`
                    SELECT id, refreshed_at FROM grants WHERE previous_refresh_hash = ${hash}`
                  if (spent !== undefined && Date.parse(spent.refreshed_at) <= at - RACE_MS) {
                    yield* sql`DELETE FROM grants WHERE id = ${spent.id}`
                  }
                  return false
                }
                if (
                  grant.refresh_expires_at <= iso(at) ||
                  grant.client_id !== clientId ||
                  (asked !== null && !sameResource(asked, grant.resource))
                ) {
                  return false
                }
                yield* sql`UPDATE grants SET ${sql.update({
                  refresh_hash: minted.refresh.hash,
                  refresh_expires_at: minted.refresh.expires_at,
                  previous_refresh_hash: hash,
                  refreshed_at: iso(at),
                  used_at: iso(at),
                })} WHERE id = ${grant.id}`
                yield* sql`INSERT INTO access_tokens ${sql.insert({
                  ...minted.access,
                  grant_id: grant.id,
                })}`
                return true
              })
            )
            if (!rotated) {
              return failure('invalid_grant', 'The refresh token is invalid, used or expired.')
            }
            return minted.answer
          }
          default: {
            return failure('unsupported_grant_type', 'authorization_code or refresh_token only.')
          }
        }
      })

      const revoke = Effect.fn('OAuth.revoke')(function* (given: string) {
        const hash = yield* sha256(given)
        yield* write(
          Effect.gen(function* () {
            const [access] = yield* sql<Pick<AccessTokenRow, 'grant_id'>>`
              SELECT grant_id FROM access_tokens WHERE hash = ${hash}`
            if (access !== undefined) {
              yield* sql`DELETE FROM grants WHERE id = ${access.grant_id}`
            }
            yield* sql`DELETE FROM grants WHERE refresh_hash = ${hash}`
          })
        )
      })

      const verify = Effect.fn('OAuth.verify')(function* (given: string, resource: string) {
        if (!Str.startsWith(given, ACCESS_PREFIX)) {
          return false
        }
        const at = yield* now
        const hash = yield* sha256(given)
        const [found] = yield* read(sql<Pick<GrantRow, 'id' | 'resource'>>`
          SELECT g.id, g.resource FROM access_tokens t JOIN grants g ON g.id = t.grant_id
          WHERE t.hash = ${hash} AND t.expires_at > ${iso(at)}`)
        if (found === undefined || found.resource !== resource) {
          return false
        }
        yield* write(sql`UPDATE grants SET used_at = ${iso(at)} WHERE id = ${found.id}`)
        return true
      })

      const list = read(sql<Omit<GrantView, 'redirect_host'> & Pick<ClientRow, 'redirect_uris'>>`
        SELECT g.id, c.name AS client_name, c.redirect_uris, g.created_at, g.used_at
        FROM grants g JOIN clients c ON c.id = g.client_id
        ORDER BY g.used_at DESC`).pipe(
        Effect.flatMap(
          Effect.forEach(({ redirect_uris, ...row }) =>
            Effect.map(redirectUrisOf({ redirect_uris }), (uris): GrantView => ({
              ...row,
              redirect_host: Arr.head(uris).pipe(
                Option.map((uri) => new URL(uri).host),
                Option.getOrElse(() => '')
              ),
            }))
          )
        )
      )

      return OAuth.of({
        register,
        check,
        answer,
        token,
        revoke,
        verify,
        grants: list,
        revokeGrant: (id) => Effect.asVoid(write(sql`DELETE FROM grants WHERE id = ${id}`)),
        revokeAll: Effect.asVoid(
          Effect.andThen(
            write(sql`DELETE FROM grants`),
            Effect.sync(() => codes.clear())
          )
        ),
      })
    })
  ).pipe(Layer.provide(Layer.merge(Digest.layerWebCrypto, SecureRandom.layerWebCrypto)))
}
