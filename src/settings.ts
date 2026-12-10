import {
  Config,
  Context,
  Effect,
  FileSystem,
  Layer,
  Path,
  Schema,
  Semaphore,
  Array as Arr,
  Option,
  pipe,
  String as Str,
} from 'effect'

import { DEFAULT_THEME, FEATURES, parseFeatures, SettingsJson, THEMES } from './features.ts'
import type { Feature } from './features.ts'
import { writeAtomic } from './files.ts'

// What the user chose for the app (see features.ts): its look, and which of the optional parts
// are on. Chosen on /settings, kept in a file of its own beside the password (SETTINGS_PATH);
// HEALTH_THEME and HEALTH_FEATURES say what an app without that file starts with.

// The file's content, lenient: an unknown theme or feature (written by a later version) is left
// out rather than refusing the whole file
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))
// As the file is written: two spaces
const encodeFile = Schema.encodeEffect(Schema.fromJsonString(SettingsJson, { space: 2 }))

const decodeFile = (value: unknown): Partial<SettingsJson> => {
  if (typeof value !== 'object' || value === null) {
    return {}
  }
  const theme =
    'theme' in value &&
    Option.getOrUndefined(Arr.findFirst(THEMES, (known) => known === value.theme))
  const listed = 'features' in value && Arr.isArray(value.features) ? value.features : undefined
  const features =
    listed === undefined ? undefined : Arr.filter(FEATURES, (known) => listed.includes(known))
  return {
    ...(theme === false || theme === undefined ? {} : { theme }),
    ...(features === undefined ? {} : { features }),
  }
}

export class Settings extends Context.Service<
  Settings,
  {
    readonly get: Effect.Effect<SettingsJson>
    readonly enabled: (feature: Feature) => Effect.Effect<boolean>
    // Kept in the settings file (0600), in force at once
    readonly set: (next: SettingsJson) => Effect.Effect<SettingsJson>
  }
>()('health/Settings') {
  static readonly layer = Layer.effect(
    Settings,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const paths = yield* Path.Path
      const passwordPath = yield* Config.String('PASSWORD_PATH').pipe(
        Config.withDefault(paths.join('.tokens', 'password'))
      )
      const path = yield* Config.String('SETTINGS_PATH').pipe(
        Config.withDefault(paths.join(paths.dirname(passwordPath), 'settings.json'))
      )
      const theme = yield* Config.String('HEALTH_THEME').pipe(Config.withDefault(DEFAULT_THEME))
      const features = yield* Config.String('HEALTH_FEATURES').pipe(Config.withDefault(''))
      const defaults: SettingsJson = {
        theme:
          Option.getOrUndefined(
            Arr.findFirst(THEMES, (known) => known === pipe(theme, Str.trim, Str.toLowerCase))
          ) ?? DEFAULT_THEME,
        features: parseFeatures(features),
      }
      // No file: the defaults. An unreadable one stops the app rather than forgetting a choice.
      const stored = (yield* fs.exists(path))
        ? decodeFile(yield* decodeJson(yield* fs.readFileString(path)))
        : {}
      let current: SettingsJson = { ...defaults, ...stored }
      const writing = yield* Semaphore.make(1)
      return Settings.of({
        get: Effect.sync(() => current),
        enabled: (feature) => Effect.sync(() => current.features.includes(feature)),
        set: (next) =>
          Effect.gen(function* () {
            const settings: SettingsJson = {
              theme: next.theme,
              features: Arr.filter(FEATURES, (feature) => next.features.includes(feature)),
            }
            yield* writeAtomic(fs, path, `${yield* encodeFile(settings)}\n`, {
              mode: 0o600,
              dirMode: 0o700,
            })
            current = settings
            return settings
          }).pipe(writing.withPermits(1), Effect.orDie),
      })
    }).pipe(Effect.orDie)
  )
}
