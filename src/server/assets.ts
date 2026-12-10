import { Context, Effect, FileSystem, Layer, Path, Schema, Array as Arr } from 'effect'

// What a page loads to come alive in the browser (ui/client.ts): from Vite's dev server, or from
// the build (`pnpm build`, into dist/client with its manifest)

export const clientDir = Effect.map(Path.Path, (path) =>
  path.join(import.meta.dirname, '..', '..', 'dist', 'client')
)
const ENTRY = 'src/ui/client.ts'

const Manifest = Schema.Record(
  Schema.String,
  Schema.Struct({
    file: Schema.String,
    css: Schema.optionalKey(Schema.Array(Schema.String)),
    imports: Schema.optionalKey(Schema.Array(Schema.String)),
  })
)

export class Assets extends Context.Service<
  Assets,
  {
    // Tags for the document's head: the styles the scripts bring, the modules to fetch early
    readonly head: string
    // Tags for the end of the body: the entry module
    readonly scripts: string
  }
>()('health/server/Assets') {
  // `vite dev` serves the sources, hot reload included
  static readonly layerDev = Layer.succeed(
    Assets,
    Assets.of({
      head: '',
      scripts: `<script type="module" src="/@vite/client"></script><script type="module" src="/${ENTRY}"></script>`,
    })
  )

  // The build's files, named after their content
  static readonly layerBuilt = Layer.effect(
    Assets,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const manifest = yield* fs
        .readFileString(path.join(yield* clientDir, '.vite', 'manifest.json'))
        .pipe(Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest))))
      const entry = manifest[ENTRY]
      if (entry === undefined) {
        return yield* Effect.die(new Error(`${ENTRY} is not in the build`))
      }
      const styles = Arr.map(entry.css ?? [], (file) => `<link rel="stylesheet" href="/${file}">`)
      const preloads = Arr.flatMap(entry.imports ?? [], (name) => {
        const file = manifest[name]?.file
        return file === undefined ? [] : [`<link rel="modulepreload" href="/${file}">`]
      })
      return Assets.of({
        head: Arr.join([...styles, ...preloads], ''),
        scripts: `<script type="module" src="/${entry.file}"></script>`,
      })
    }).pipe(
      Effect.mapError(
        (cause) => new Error('The client is not built: run `pnpm build` first', { cause })
      ),
      Effect.orDie
    )
  )
}
