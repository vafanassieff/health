import { Effect, Option, Array as Arr, String as Str } from 'effect'
import { HttpRouter, HttpServerResponse, HttpStaticServer } from 'effect/http'
import { RpcClient, RpcTest } from 'effect/rpc'
import { Router } from 'effect/ui'
import { HtmlServer } from 'effect/ui/html'

import { WebRpcs } from '../api/rpcs.ts'
import { Settings } from '../settings.ts'
import { App } from '../ui/app.ts'
import { AppRoute, FEATURE_OF } from '../ui/routes.ts'
import { Api } from '../ui/rpc.ts'

import { Assets, clientDir } from './assets.ts'

// The pages, rendered on the server with their data and brought alive in the browser by
// ui/client.ts; and, for any other GET, the build's static files (the scripts, the themes, the
// fonts, the icons).

// Every page of the app: no indexing, a phone's home-screen app (no service worker: health data
// is never cached offline)
const HEAD = Arr.join(
  [
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
    '<meta name="robots" content="noindex">',
    '<meta name="mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="apple-mobile-web-app-status-bar-style" content="default">',
    '<meta name="apple-mobile-web-app-title" content="Health">',
    '<link rel="manifest" href="/manifest.webmanifest">',
    '<link rel="icon" href="/icon.svg" type="image/svg+xml">',
    '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
  ],
  ''
)

// The page's own head (title, theme) and markup come escaped from the render; its state is every
// query the render settled, for the browser to start from
const document = (page: HtmlServer.Rendered<unknown>, assets: typeof Assets.Service) =>
  `<!doctype html><html ${page.htmlAttributes}><head>${HEAD}${page.head}${assets.head}</head><body ${page.bodyAttributes}><div id="app">${page.html}</div><script type="application/json" id="state">${HtmlServer.serializeState(page.state)}</script>${assets.scripts}</body></html>`

const html = (body: string, status: number) =>
  HttpServerResponse.text(body, { status, contentType: 'text/html; charset=utf-8' })

export const layer = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const settings = yield* Settings
    const assets = yield* Assets
    // The pages' calls answered in process: same handlers as /rpc, no HTTP
    const api = yield* RpcTest.makeClient(WebRpcs)
    const files = yield* HttpStaticServer.make({ root: yield* clientDir, index: undefined }).pipe(
      Effect.option
    )
    // One deadline for the page's data; what misses it loads in the browser
    const render = HtmlServer.renderToHtml(App, Router.props(AppRoute), { budget: '3 seconds' })

    yield* router.add('GET', '*', (request) => {
      const resolved = AppRoute.resolve(request.url)
      if (Option.isNone(resolved)) {
        return Effect.succeed(html('Not found', 404))
      }
      const { invalid, notFound, redirected, route } = resolved.value
      if (notFound && Option.isSome(files)) {
        // Not a page: a file of the build, cached for a year when its name carries its hash
        return files.value.pipe(
          Effect.map((response) =>
            HttpServerResponse.setHeader(
              response,
              'cache-control',
              Str.startsWith(request.url, '/assets/')
                ? 'public, max-age=31536000, immutable'
                : 'no-cache'
            )
          ),
          Effect.catch(() => page(404))
        )
      }
      if (redirected || invalid.length > 0) {
        return Effect.succeed(
          HttpServerResponse.redirect(AppRoute.print(route), {
            status: invalid.length > 0 ? 302 : 301,
          })
        )
      }
      const feature = FEATURE_OF[route._tag]
      if (feature === undefined) {
        return page(notFound ? 404 : 200)
      }
      // A page of a part that is off does not exist
      return Effect.flatMap(settings.enabled(feature), (on) => page(on ? 200 : 404))

      function page(status: number) {
        return render.pipe(
          // oxlint-disable-next-line effecttsgo/strict-effect-provide -- the render's entry point: a router a request
          Effect.provide(Router.static({ routes: AppRoute, url: request.url })),
          Effect.provideService(Api, api),
          // The site's name, for the calls that print its address (the MCP's URL)
          RpcClient.withHeaders({ host: request.headers.host ?? 'localhost' }),
          Effect.map((rendered) => html(document(rendered, assets), status))
        )
      }
    })
  })
)
