import {
  Array as Arr,
  Clock,
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Option,
  Path,
  Record as Rec,
  Schema,
  Semaphore,
} from 'effect'

import { instantOf } from '../caffeine/intake.ts'
import type { Instant } from '../caffeine/intake.ts'
import { writeAtomic } from '../files.ts'
import { Ingest } from '../ingest.ts'

import { logPath, MACHINES_PATH, MachinesJson, SessionLogJson } from './log.ts'
import type { Machine, Machines, SessionLog } from './log.ts'

// The logbook's writer (the session player of the Renfo page): a session done is written to its
// own file in data/strength/log/, then ingested; one logged by mistake is deleted by its time, file
// and rows. Its file is never written over another's: two sessions started in the same millisecond
// take the next free one. And the machines' settings, one file for all of them.

// A session the logbook cannot take (its message says why, for the page)
export class LogRefused extends Schema.TaggedError<LogRefused>()('LogRefused', {
  message: Schema.String,
}) {}

export class LogNotFound extends Schema.TaggedError<LogNotFound>()('LogNotFound', {
  message: Schema.String,
}) {}

// A session started this long ahead of the server's clock is refused (a phone's clock drifts)
const AHEAD_MS = 5 * 60 * 1000

const LogFile = Schema.fromJsonString(SessionLogJson)
const decodeFile = Schema.decodeUnknownOption(LogFile)
const encodeFile = Schema.encodeEffect(LogFile)
const MachinesFile = Schema.fromJsonString(MachinesJson, { space: 2 })
const decodeMachines = Schema.decodeUnknownEffect(MachinesFile)
const encodeMachines = Schema.encodeEffect(MachinesFile)

export class Logbook extends Context.Service<
  Logbook,
  {
    // The session as written
    readonly save: (input: SessionLog) => Effect.Effect<SessionLog, LogRefused>
    // The session removed
    readonly remove: (time: Instant) => Effect.Effect<SessionLog, LogNotFound>
    // Every machine's settings; none without the file, an unreadable file logged and read as none
    readonly machines: Effect.Effect<Machines>
    // One exercise's settings replaced (null: forgotten); every machine's after
    readonly setMachine: (
      exercise: string,
      machine: Machine | null
    ) => Effect.Effect<Machines, LogRefused>
  }
>()('health/Logbook') {
  static readonly layer = Layer.effect(
    Logbook,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const path = yield* Path.Path
      const ingest = yield* Ingest
      const dataDir = yield* Config.String('DATA_DIR')
      const lock = yield* Semaphore.make(1)
      const machinesFile = path.join(dataDir, MACHINES_PATH)

      const fileOf = (time: Instant) => path.join(dataDir, logPath(time))

      // The first instant from `at` whose file is free
      const freeTime = (at: number) =>
        Effect.gen(function* () {
          let ms = at
          while (yield* fs.exists(fileOf(instantOf(ms)))) {
            ms += 1
          }
          return instantOf(ms)
        }).pipe(Effect.orDie)

      // On disk, it is done: the ingest every 5 minutes files it if this one fails
      const reingest = ingest.run().pipe(
        Effect.asVoid,
        Effect.catchTag('SqlError', (error) =>
          Effect.logWarning('strength log: file written, its ingest deferred', error)
        )
      )

      const save = Effect.fn('Logbook.save')(function* (input: SessionLog) {
        const now = yield* Clock.currentTimeMillis
        const started = Date.parse(input.time)
        if (started > now + AHEAD_MS || Date.parse(input.finished) > now + AHEAD_MS) {
          return yield* new LogRefused({ message: 'Une séance dans le futur : vérifie l’heure.' })
        }
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const time = yield* freeTime(started)
            const saved: SessionLog = {
              ...input,
              time,
              finished: input.finished < time ? time : input.finished,
            }
            yield* encodeFile(saved).pipe(
              Effect.flatMap((text) => writeAtomic(fs, fileOf(time), text)),
              Effect.orDie
            )
            yield* reingest
            return saved
          })
        )
      })

      const remove = Effect.fn('Logbook.remove')(function* (time: Instant) {
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const text = yield* fs.readFileString(fileOf(time)).pipe(Effect.option)
            const saved = Option.flatMap(text, decodeFile)
            if (Option.isNone(saved)) {
              return yield* new LogNotFound({ message: `No strength session at ${time}.` })
            }
            yield* fs.remove(fileOf(time)).pipe(Effect.orDie)
            yield* reingest
            return saved.value
          })
        )
      })

      const machines = fs.readFileString(machinesFile).pipe(
        Effect.flatMap(decodeMachines),
        Effect.catch((error) =>
          error._tag === 'PlatformError' && error.reason._tag === 'NotFound'
            ? Effect.succeed({})
            : Effect.as(Effect.logWarning(`${MACHINES_PATH} unreadable`, error), {})
        )
      )

      const setMachine = Effect.fn('Logbook.setMachine')(function* (
        exercise: string,
        machine: Machine | null
      ) {
        return yield* lock.withPermits(1)(
          Effect.gen(function* () {
            const others = Arr.filter(Rec.toEntries(yield* machines), ([id]) => id !== exercise)
            const kept =
              machine === null || (machine.note === null && machine.step_kg === null)
                ? others
                : [...others, [exercise, machine] as const]
            const next = yield* Schema.decodeEffect(MachinesJson)(Rec.fromEntries(kept)).pipe(
              Effect.mapError((error) => new LogRefused({ message: error.message }))
            )
            yield* encodeMachines(next).pipe(
              Effect.flatMap((text) => writeAtomic(fs, machinesFile, `${text}\n`)),
              Effect.orDie
            )
            return next
          })
        )
      })

      return Logbook.of({ save, remove, machines, setMachine })
    })
  )
}
