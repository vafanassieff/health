// The OAuth server's state (see oauth.ts), in its own SQLite file beside the password
// (AUTH_DATABASE_PATH): never in the app's database, which the MCP's SQL reads and which is
// rebuilt from data/. Its tables are created by src/migrations/auth/; these are their rows, as
// SQLite stores them. Tokens are kept as their SHA-256 only. Timestamps are ISO 8601 UTC text.

// The applications that registered themselves (RFC 7591): public clients, PKCE, no secret
export interface ClientRow {
  readonly id: string
  readonly name: string
  // Where the authorization may send the code back, a JSON array of strings: exact matches only
  readonly redirect_uris: string
  readonly created_at: string
}

// One authorization given on /authorize: its refresh token (rotated at each use: the previous one
// presented again means it leaked, and revokes the grant), until revoked (on /access, or by a new
// password)
export interface GrantRow {
  readonly id: string
  // Its client: the grant goes with it
  readonly client_id: string
  readonly scope: string
  // The MCP's URL the tokens are for (RFC 8707)
  readonly resource: string
  readonly created_at: string
  readonly used_at: string
  // One grant a refresh token
  readonly refresh_hash: string
  readonly refresh_expires_at: string
  readonly refreshed_at: string
  readonly previous_refresh_hash: string | null
}

// The short-lived bearer tokens of a grant
export interface AccessTokenRow {
  readonly hash: string
  // Its grant: the token goes with it
  readonly grant_id: string
  readonly expires_at: string
}
