import { Layer } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'

import * as Mcp from '../api/mcp.ts'
import { tools } from '../api/public.ts'
import * as Rest from '../api/rest.ts'
import * as Rpc from '../api/rpc.ts'

import * as Files from './files.ts'
import * as Gate from './gate.ts'
import * as OAuth from './oauth.ts'
import * as Pages from './pages.ts'
import * as Session from './session.ts'
import * as Strava from './strava.ts'
import * as Upload from './upload.ts'
import * as Withings from './withings.ts'

// Every route of the app on one router, behind the gate: the MCP and its OAuth server, the REST
// API and its OpenAPI document, the pages' calls, the session's forms, the Withings and Strava
// connections, a race's GPX upload, the files of data/, and the pages themselves with the static
// files. They need the app's services (app.ts) and the page's assets (assets.ts).

// The container's health check: the server answers
const Health = HttpRouter.add('GET', '/healthz', HttpServerResponse.text('ok\n'))

export const Routes = Layer.mergeAll(
  Gate.layer,
  Health,
  Session.layer,
  OAuth.layer,
  Withings.layer,
  Strava.layer,
  Upload.layer,
  Files.layer,
  Mcp.layer(tools),
  Rest.layer(tools),
  Rpc.layer,
  Pages.layer
).pipe(Layer.provide(Rpc.Handlers))
