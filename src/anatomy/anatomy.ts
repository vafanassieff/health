import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Schema,
  Record as Rec,
  pipe,
  String as Str,
  Array as Arr,
} from 'effect'
import type { PlatformError } from 'effect/PlatformError'

import { SIDES } from '../journal/body-terms.ts'

import { TISSUES } from './catalog.ts'
import type { Catalog } from './catalog.ts'

// The anatomy model of the body map, in DATA_DIR/anatomy/ (CC BY-SA, outside git like all of
// data/): runner.glb and structures.json, served read-only to the page, and the catalog the journal
// checks a pinned pain against. Without the folder, the map is off and no pain is checked.

const ANATOMY_FILES = {
  'runner.glb': 'model/gltf-binary',
  'structures.json': 'application/json',
} as const
export type AnatomyFile = keyof typeof ANATOMY_FILES

// A requested name, served only if it is one of the files: never joined to a path as it came
const isAnatomyFile = (name: string): name is AnatomyFile =>
  Rec.has<string, string>(ANATOMY_FILES, name)
export const anatomyFile = (name: string): AnatomyFile | null => (isAnatomyFile(name) ? name : null)

export type AnatomyAnswer =
  | { readonly _tag: 'Missing' }
  // structures.json is there but is not the catalog: never handed to the page
  | { readonly _tag: 'Broken'; readonly message: string }
  | { readonly _tag: 'NotModified'; readonly etag: string }
  | {
      readonly _tag: 'Found'
      readonly etag: string
      readonly type: (typeof ANATOMY_FILES)[AnatomyFile]
      readonly bytes: Uint8Array<ArrayBuffer>
    }

// structures.json is there but cannot be read as the catalog
export class CatalogBroken extends Schema.TaggedError<CatalogBroken>()('CatalogBroken', {
  message: Schema.String,
}) {}

const CatalogJson = Schema.Record(
  Schema.String,
  Schema.Struct({
    latin: Schema.String,
    english: Schema.String,
    french: Schema.String,
    french_alt: Schema.NullOr(Schema.String),
    kind: Schema.Literals(TISSUES),
    side: Schema.Literals(SIDES),
    region: Schema.String,
  })
)
const decodeCatalog = Schema.decodeUnknownEffect(Schema.fromJsonString(CatalogJson))
const parseCatalog = (text: string): Effect.Effect<Catalog, CatalogBroken> =>
  decodeCatalog(text).pipe(
    Effect.mapError((error) => new CatalogBroken({ message: error.message }))
  )

// If-None-Match is a list of tags, compared weakly (RFC 9110 §13.1.2)
const matches = (ifNoneMatch: string | null, etag: string) =>
  ifNoneMatch !== null &&
  pipe(
    ifNoneMatch,
    Str.split(','),
    Arr.some((tag) => pipe(tag, Str.trim, Str.replace(/^W\//u, '')) === etag)
  )

// Node reads a file into a Buffer over a plain ArrayBuffer, never a shared one
const isPlain = (bytes: Uint8Array): bytes is Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer

// A missing file is none; any other failure to read data/ is a fault
const notFound = <A>(error: PlatformError) =>
  error.reason._tag === 'NotFound' ? Effect.succeed(Option.none<A>()) : Effect.die(error)

export class Anatomy extends Context.Service<
  Anatomy,
  {
    // None: no model in DATA_DIR/anatomy
    readonly catalog: Effect.Effect<Option.Option<Catalog>, CatalogBroken>
    // Its ETag from its size and mtime; its bytes read only when the client's copy is not current;
    // structures.json only when it is the catalog
    readonly file: (file: AnatomyFile, ifNoneMatch: string | null) => Effect.Effect<AnatomyAnswer>
  }
>()('health/Anatomy') {
  static readonly layer = Layer.effect(
    Anatomy,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const directory = path.join(yield* Config.String('DATA_DIR'), 'anatomy')

      const catalog = fs.readFileString(path.join(directory, 'structures.json')).pipe(
        Effect.asSome,
        Effect.catchTag('PlatformError', notFound<string>),
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.succeedNone,
            onSome: (text) => Effect.asSome(parseCatalog(text)),
          })
        )
      )

      const file = Effect.fn('Anatomy.file')(function* (
        name: AnatomyFile,
        ifNoneMatch: string | null
      ) {
        const target = path.join(directory, name)
        const info = yield* fs
          .stat(target)
          .pipe(Effect.asSome, Effect.catchTag('PlatformError', notFound<FileSystem.File.Info>))
        if (Option.isNone(info)) {
          return { _tag: 'Missing' } as const
        }
        const mtime = Option.match(info.value.mtime, {
          onNone: () => 0,
          onSome: (d) => d.getTime(),
        })
        const etag = `"${info.value.size}-${mtime}"`
        if (matches(ifNoneMatch, etag)) {
          return { _tag: 'NotModified', etag } as const
        }
        const read = yield* fs.readFile(target).pipe(Effect.orDie)
        const bytes = isPlain(read) ? read : new Uint8Array(read)
        // The catalog checked in the very bytes served
        if (name === 'structures.json') {
          const broken = yield* parseCatalog(new TextDecoder().decode(bytes)).pipe(
            Effect.as(null),
            Effect.catchTag('CatalogBroken', (error) => Effect.succeed(error.message))
          )
          if (broken !== null) {
            return { _tag: 'Broken', message: broken } as const
          }
        }
        return { _tag: 'Found', etag, type: ANATOMY_FILES[name], bytes } as const
      })

      return Anatomy.of({ catalog, file })
    })
  )
}

// The catalog for a reader (the history, the home page): an unreadable one is logged and read as
// none, the names then fall back to the ids
export const readableCatalog = (anatomy: {
  readonly catalog: Effect.Effect<Option.Option<Catalog>, CatalogBroken>
}): Effect.Effect<Catalog | null> =>
  anatomy.catalog.pipe(
    Effect.map(Option.getOrNull),
    Effect.catchTag('CatalogBroken', (error) =>
      Effect.logWarning('anatomy: structures.json unreadable', error.message).pipe(Effect.as(null))
    )
  )
