import process from 'node:process'

import * as NodeStream from '@effect/platform-node/NodeStream'
import {
  Cause,
  Config,
  Console,
  Effect,
  FileSystem,
  Path,
  Predicate,
  Schema,
  Stream,
  String as Str,
  Array as Arr,
  pipe,
} from 'effect'
import { Argument, Command } from 'effect/cli'
import yauzl from 'yauzl'

import { exportActivity } from './connect.ts'
import type { ActivitySummary } from './connect.ts'
import { writeAtomic } from './files.ts'
import { activityStart } from './fit.ts'
import { describe as describeIngest, Ingest, Storage } from './ingest.ts'
import { runMain } from './main.ts'

// Garmin's "Export your data" zip (account settings → data management) → data/, then ingested:
//   node src/export.ts <export.zip>
// - DI_CONNECT/DI-Connect-Fitness/*summarizedActivities*.json: one summary per activity, written
//   to connect/activities/YYYY/<id>.export.json (the sync's own summary wins over it, see ingest.ts)
// - DI_CONNECT/DI-Connect-Uploaded-Files/*.zip: every file the devices uploaded. An activity's FIT
//   file is matched to its Connect activity by its start (the files are not named by activity id)
//   and written to fit/YYYY/<id>.fit, unless the sync already has it; one no summary matches goes
//   to fit/unmatched/, kept but not ingested. Other FIT files (settings, monitoring) and GPX/TCX
//   files are skipped.
// - DI-Connect-Wellness, -Aggregator and -Metrics JSON files (sleep, daily summaries, HRV,
//   readiness, VO2max, race predictions, weight): extracted as they are to export/<zip name>/.
// Importing the same export again rewrites the same files: nothing is counted twice.

export class ExportError extends Schema.TaggedError<ExportError>()('ExportError', {
  message: Schema.String,
}) {}

export interface ExportSummary {
  readonly summaries: number
  readonly fitMatched: number
  readonly fitKept: number
  readonly fitUnmatched: number
  readonly fitSkipped: number
  readonly wellnessFiles: number
}

type Entry = {
  readonly name: string
  // In memory: a JSON or FIT file, refused past MAX_IN_MEMORY (a zip bomb)
  readonly read: Effect.Effect<Buffer, ExportError>
  // Streamed to a file, refused past MAX_ON_DISK: the inner zips of uploads
  readonly saveTo: (path: string) => Effect.Effect<void, ExportError>
}

// The biggest summaries file of an export is a few MB, a FIT file a few
const MAX_IN_MEMORY = 256 * 1024 * 1024
// An inner zip of uploads is a few GB at most: past that it would only fill the disk
const MAX_ON_DISK = 8 * 1024 * 1024 * 1024

// What the zip library, a stream or the file system refused, by its message
const failed = (cause: unknown) =>
  new ExportError({ message: cause instanceof Error ? cause.message : String(cause) })

// A zip read entry by entry, closed with its scope
const openZip = (path: string) =>
  Effect.acquireRelease(
    Effect.callback<yauzl.ZipFile, ExportError>((resume) => {
      yauzl.open(path, { lazyEntries: true, autoClose: false }, (error, zip) => {
        resume(error === null ? Effect.succeed(zip) : Effect.fail(failed(error)))
      })
    }),
    (zip) =>
      Effect.sync(() => {
        zip.close()
      })
  )

// The next entry of a zip opened with lazyEntries, done at its end
const nextEntry = (zip: yauzl.ZipFile) =>
  Effect.callback<yauzl.Entry, ExportError | Cause.Done>((resume) => {
    const forget = () => {
      zip.removeAllListeners('entry').removeAllListeners('end').removeAllListeners('error')
    }
    const settle = (result: Effect.Effect<yauzl.Entry, ExportError | Cause.Done>) => {
      forget()
      resume(result)
    }
    zip.once('entry', (entry: yauzl.Entry) => {
      settle(Effect.succeed(entry))
    })
    zip.once('end', () => {
      settle(Cause.done())
    })
    zip.once('error', (error: Error) => {
      settle(Effect.fail(failed(error)))
    })
    zip.readEntry()
    return Effect.sync(forget)
  })

// An entry's content as Node streams it, refused past `limit`: yauzl checks that the entry
// inflates to the size it declares
const contentOf = (zip: yauzl.ZipFile, entry: yauzl.Entry, limit: number) =>
  entry.uncompressedSize > limit
    ? Effect.fail(
        new ExportError({
          message: `${entry.fileName}: ${entry.uncompressedSize} bytes, too big`,
        })
      )
    : Effect.callback<NodeJS.ReadableStream, ExportError>((resume) => {
        zip.openReadStream(entry, (error, stream) => {
          resume(error === null ? Effect.succeed(stream) : Effect.fail(failed(error)))
        })
      })

// Every file of a zip, one at a time: an export is gigabytes, never read whole
const entries = (path: string) =>
  Stream.unwrap(
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const zip = yield* openZip(path)
      return Stream.fromEffectRepeat(nextEntry(zip)).pipe(
        Stream.filter((entry) => !Str.endsWith(entry.fileName, '/')),
        Stream.map((entry): Entry => ({
          name: entry.fileName,
          read: Effect.flatMap(contentOf(zip, entry, MAX_IN_MEMORY), (readable) =>
            Effect.map(
              NodeStream.toArrayBuffer(() => readable, { onError: failed }),
              (bytes) => Buffer.from(bytes)
            )
          ),
          saveTo: (target) =>
            Effect.flatMap(contentOf(zip, entry, MAX_ON_DISK), (readable) =>
              Stream.run(
                NodeStream.fromReadable({ evaluate: () => readable, onError: failed }),
                fs.sink(target)
              )
            ).pipe(Effect.mapError(failed)),
        }))
      )
    })
  )

const Json = Schema.fromJsonString(Schema.Unknown)
const decodeJson = Schema.decodeUnknownEffect(Json)
const encodeJson = Schema.encodeEffect(Json)

const isSummaries = (name: string) =>
  /DI-Connect-Fitness\/[^/]*summarizedActivities[^/]*\.json$/u.test(name)
const isUploads = (name: string) => /DI-Connect-Uploaded-Files\/[^/]*\.zip$/u.test(name)
// Written under export/ by their name in the zip: yauzl refuses `..`, absolute names and
// backslashes, so the name stays inside
const isWellness = (name: string) =>
  /(?:^|\/)DI-Connect-(Wellness|Aggregator|Metrics)\/.*\.json$/u.test(name)

// Activities by start second, to match FIT files: exact, else the nearest within a minute
const matcher = (summaries: ReadonlyArray<ActivitySummary>) => {
  const byStart = new Map(
    Arr.map(summaries, (s) => [Math.round(Date.parse(s.start_time) / 1000), s])
  )
  return (start: string): ActivitySummary | undefined => {
    const second = Math.round(Date.parse(start) / 1000)
    for (let delta = 0; delta <= 60; delta += 1) {
      const found = byStart.get(second - delta) ?? byStart.get(second + delta)
      if (found !== undefined) {
        return found
      }
    }
    return undefined
  }
}

export const importExport = (
  zipPath: string,
  dataDir: string
): Effect.Effect<ExportSummary, ExportError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const paths = yield* Path.Path
    const exportName = Str.replace(paths.basename(zipPath), /\.zip$/iu, '')
    let wellnessFiles = 0

    // First the summaries (and the wellness files on the way): the FIT files are matched to them
    const summaries: Array<ActivitySummary> = []
    yield* Stream.runForEach(
      entries(zipPath),
      Effect.fnUntraced(function* (entry) {
        if (isSummaries(entry.name)) {
          const bytes = yield* entry.read
          const json = yield* decodeJson(bytes.toString('utf8'))
          const wrappers = Arr.isArray(json) ? json : [json]
          for (const wrapper of wrappers) {
            if (!Predicate.hasProperty(wrapper, 'summarizedActivitiesExport')) {
              continue
            }
            const items = wrapper.summarizedActivitiesExport
            if (!Arr.isArray(items)) {
              continue
            }
            for (const item of items) {
              const summary = exportActivity(item)
              if (summary._tag === 'None') {
                continue
              }
              summaries.push(summary.value)
              const { id, day } = summary.value
              yield* writeAtomic(
                fs,
                paths.join(
                  dataDir,
                  'connect/activities',
                  Str.slice(day ?? '0000', 0, 4),
                  `${id}.export.json`
                ),
                yield* encodeJson(item)
              )
            }
          }
        } else if (isWellness(entry.name)) {
          yield* writeAtomic(
            fs,
            paths.join(dataDir, 'export', exportName, entry.name),
            yield* entry.read
          )
          wellnessFiles += 1
        }
      })
    )

    const match = matcher(summaries)
    const counts = { fitMatched: 0, fitKept: 0, fitUnmatched: 0, fitSkipped: 0 }
    const importUpload = Effect.fnUntraced(function* (upload: Entry) {
      if (!pipe(upload.name, Str.toLowerCase, Str.endsWith('.fit'))) {
        counts.fitSkipped += 1
        return
      }
      const bytes = yield* upload.read
      const start = yield* Effect.try({ try: () => activityStart(bytes), catch: failed })
      if (start === null) {
        counts.fitSkipped += 1
        return
      }
      const summary = match(start)
      if (summary === undefined) {
        yield* writeAtomic(
          fs,
          paths.join(dataDir, 'fit/unmatched', paths.basename(upload.name)),
          bytes
        )
        counts.fitUnmatched += 1
        return
      }
      const target = paths.join(
        dataDir,
        'fit',
        Str.slice(summary.day ?? '0000', 0, 4),
        `${summary.id}.fit`
      )
      if (yield* Effect.isSuccess(fs.stat(target))) {
        counts.fitKept += 1
        return
      }
      yield* writeAtomic(fs, target, bytes)
      counts.fitMatched += 1
    })
    yield* Effect.scoped(
      Effect.gen(function* () {
        const scratch = yield* fs.makeTempDirectoryScoped({ prefix: 'garmin-export-' })
        yield* Stream.runForEach(
          entries(zipPath),
          Effect.fnUntraced(function* (entry) {
            if (!isUploads(entry.name)) {
              return
            }
            // An inner zip of uploads, read from disk like the outer one
            const inner = paths.join(scratch, paths.basename(entry.name))
            yield* entry.saveTo(inner)
            yield* Stream.runForEach(entries(inner), importUpload)
            yield* fs.remove(inner, { force: true })
          })
        )
      })
    )
    return { summaries: summaries.length, wellnessFiles, ...counts }
  }).pipe(Effect.mapError(failed))

const describeExport = (summary: ExportSummary) =>
  Arr.join(
    [
      `${summary.summaries} activity summaries`,
      `FIT files: ${summary.fitMatched} new, ${summary.fitKept} already synced, ${summary.fitUnmatched} unmatched (fit/unmatched/), ${summary.fitSkipped} skipped (not an activity)`,
      `${summary.wellnessFiles} wellness files`,
    ],
    '\n'
  )

const backfill = Command.make(
  'backfill',
  {
    zip: Argument.File('export', { mustExist: true }).pipe(
      Argument.withDescription('The zip of Garmin\'s "Export your data"')
    ),
  },
  Effect.fn(function* ({ zip }) {
    const dataDir = yield* Config.String('DATA_DIR')
    const summary = yield* importExport(zip, dataDir)
    yield* Console.log(describeExport(summary))
    const ingested = yield* Ingest.use((ingest) => ingest.run())
    yield* Console.log(`Ingested ${describeIngest(ingested)}`)
    for (const error of ingested.errors) {
      yield* Console.error(error)
    }
    if (ingested.errors.length > 0) {
      process.exitCode = 1
    }
  })
).pipe(
  Command.withDescription(
    "Import a Garmin export zip into DATA_DIR (activities' FIT files and summaries, wellness), then ingest it"
  )
)

if (import.meta.main) {
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- the entry point
  backfill.pipe(Command.run({ version: '1.0.0' }), Effect.provide(Storage), runMain)
}
