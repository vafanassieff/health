import { Schema } from 'effect'
import { Rpc, RpcGroup } from 'effect/rpc'

import { SettingsJson } from '../features.ts'

// The web pages' calls (behind the web session): what their queries read and their buttons do,
// as an RPC group the browser and the server share. This module reaches the browser: it imports
// values only from modules that run there (schemas, constants), and types from anywhere.

// A call's answer as its handler built it: typed for the pages, sent as JSON without a schema of
// its own. Plain data only (no Date, no Map, no undefined in a list).
export const Json = <A>() => Schema.Unknown as unknown as Schema.Codec<A>

// What a call refuses with: a message for the user (see tool.ts's refusalOf)
export class Refused extends Schema.TaggedError<Refused>()('Refused', {
  status: Schema.Literals([400, 404, 500]),
  message: Schema.String,
}) {}

export class WebRpcs extends RpcGroup.make(
  Rpc.make('Settings', { success: SettingsJson }),
  Rpc.make('SaveSettings', { payload: SettingsJson, success: SettingsJson })
) {}
