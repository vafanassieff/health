import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Order,
  Path,
  Schema,
  Semaphore,
  String as Str,
  Array as Arr,
  pipe,
} from 'effect'

import { addDays } from '../days.ts'
import { writeAtomic } from '../files.ts'

import { overlapping, StatusJson, statusPath } from './status.ts'
import type { StatusKey, StatusPeriod } from './status.ts'

// The status periods' store (the MCP's set_status, status and delete_status, the home page's
// « C'est fini », the morning's read): one file per period in data/status/, written beside itself
// then renamed, read on each request, never copied into SQLite. Set twice with the same first day
// and kind, a period is one file, rewritten; deleted by that key. A period overlapping another of
// its kind is refused (status.ts's overlapping says why).

export class StatusNotFound extends Schema.TaggedError<StatusNotFound>()('StatusNotFound', {
  message: Schema.String,
}) {}

// A period refused: it overlaps another of its kind, or cannot end on the day asked
export class StatusRefused extends Schema.TaggedError<StatusRefused>()('StatusRefused', {
  message: Schema.String,
}) {}

const StatusFile = Schema.fromJsonString(StatusJson)
const decodeFile = Schema.decodeUnknownOption(StatusFile)
const encodeFile = Schema.encodeEffect(StatusFile)

const overlapMessage = (status: StatusPeriod, other: StatusPeriod) => {
  const until = other.to === undefined ? 'until further notice' : `to ${other.to}`
  const fix =
    other.from < status.from
      ? `End that one first: set_status with its from (${other.from}), its kind and to: ${addDays(status.from, -1)} at the latest.`
      : `Delete that one first if it was a mistake (delete_status), or end this one before ${other.from}.`
  return `Nothing saved: the ${status.kind} period from ${other.from} ${until} overlaps it, and a kind has one period at a time. ${fix}`
}

// The latest first day first, then by kind
const latestFirst = Order.combine(
  Order.mapInput(Order.flip(Order.String), (status: StatusPeriod) => status.from),
  Order.mapInput(Order.String, (status: StatusPeriod) => status.kind)
)

export class Statuses extends Context.Service<
  Statuses,
  {
    // Every period on file, the latest first day first; a file that does not read is left out
    readonly list: Effect.Effect<ReadonlyArray<StatusPeriod>>
    // The period as written
    readonly set: (
      status: StatusPeriod
    ) => Effect.Effect<StatusPeriod, Schema.SchemaError | StatusRefused>
    // The period ended on `day` (its last day), as written; unchanged when it ends by then already
    readonly end: (
      key: StatusKey,
      day: string
    ) => Effect.Effect<StatusPeriod, StatusNotFound | StatusRefused>
    // The period removed, as its file had it
    readonly remove: (key: StatusKey) => Effect.Effect<StatusPeriod, StatusNotFound>
  }
>()('health/Statuses') {
  static readonly layer = Layer.effect(
    Statuses,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const dataDir = yield* Config.String('DATA_DIR')
      const lock = yield* Semaphore.make(1)
      const directory = path.join(dataDir, 'status')
      const fileOf = (key: StatusKey) => path.join(dataDir, statusPath(key))

      const readOne = (name: string) =>
        fs.readFileString(path.join(directory, name)).pipe(
          Effect.map(decodeFile),
          Effect.orElseSucceed(() => Option.none<StatusPeriod>()),
          Effect.tap((status) =>
            Option.isNone(status)
              ? Effect.logWarning(`status: data/status/${name} is not a status period`)
              : Effect.void
          )
        )

      const list = Effect.gen(function* () {
        const names = yield* fs
          .readDirectory(directory)
          .pipe(
            Effect.catch((error) =>
              error.reason._tag === 'NotFound'
                ? Effect.succeed<ReadonlyArray<string>>([])
                : Effect.as(Effect.logWarning('status: data/status unreadable', error), [])
            )
          )
        const read = yield* Effect.forEach(
          Arr.filter(names, (name) => Str.endsWith(name, '.json')),
          readOne
        )
        return pipe(read, Arr.getSomes, (found) => Arr.sort(found, latestFirst))
      })

      const write = (status: StatusPeriod) =>
        encodeFile(status).pipe(
          Effect.flatMap((json) => writeAtomic(fs, fileOf(status), json)),
          Effect.orDie
        )

      // The period on file under its key, or StatusNotFound
      const saved = Effect.fnUntraced(function* (key: StatusKey) {
        const text = yield* fs.readFileString(fileOf(key)).pipe(Effect.option)
        const read = Option.flatMap(text, decodeFile)
        if (Option.isNone(read)) {
          return yield* new StatusNotFound({ message: `No ${key.kind} status from ${key.from}.` })
        }
        return read.value
      })

      const set = Effect.fn('Statuses.set')(function* (input: StatusPeriod) {
        const status = yield* Schema.decodeEffect(StatusJson)(input)
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const other = Arr.head(overlapping(yield* list, status))
            if (Option.isSome(other)) {
              return yield* new StatusRefused({ message: overlapMessage(status, other.value) })
            }
            yield* write(status)
            return status
          })
        )
      })

      const end = Effect.fn('Statuses.end')(function* (key: StatusKey, day: string) {
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const status = yield* saved(key)
            if (status.from > day) {
              return yield* new StatusRefused({
                message: `The ${status.kind} status from ${status.from} has not begun: delete it instead.`,
              })
            }
            if (status.to !== undefined && status.to <= day) {
              return status
            }
            const ended = { ...status, to: day }
            yield* write(ended)
            return ended
          })
        )
      })

      const remove = Effect.fn('Statuses.remove')(function* (key: StatusKey) {
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const status = yield* saved(key)
            yield* fs.remove(fileOf(key)).pipe(Effect.orDie)
            return status
          })
        )
      })

      return Statuses.of({ list, set, end, remove })
    })
  )
}
