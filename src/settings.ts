import { dirname, join } from 'node:path'

import { Config, Context, Effect, FileSystem, Layer, Semaphore } from 'effect'

import {
  DEFAULT_THEME,
  type Feature,
  FEATURES,
  parseFeatures,
  type SettingsJson,
  THEMES,
} from './features.ts'
import { writeAtomic } from './files.ts'

// What the user chose for the app (see features.ts): its look, and which of the optional parts
// are on. Chosen on /settings, kept in a file of its own beside the password (SETTINGS_PATH);
// HEALTH_THEME and HEALTH_FEATURES say what an app without that file starts with.

// The file's content, lenient: an unknown theme or feature (written by a later version) is left
// out rather than refusing the whole file
const decodeFile = (value: unknown): Partial<SettingsJson> => {
  if (typeof value !== 'object' || value === null) return {}
  const theme = 'theme' in value && THEMES.find((known) => known === value.theme)
  const features =
    'features' in value && Array.isArray(value.features)
      ? FEATURES.filter((known) => (value.features as ReadonlyArray<unknown>).includes(known))
      : undefined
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
      const passwordPath = yield* Config.String('PASSWORD_PATH').pipe(
        Config.withDefault(join('.tokens', 'password'))
      )
      const path = yield* Config.String('SETTINGS_PATH').pipe(
        Config.withDefault(join(dirname(passwordPath), 'settings.json'))
      )
      const theme = yield* Config.String('HEALTH_THEME').pipe(Config.withDefault(DEFAULT_THEME))
      const features = yield* Config.String('HEALTH_FEATURES').pipe(Config.withDefault(''))
      const defaults: SettingsJson = {
        theme: THEMES.find((known) => known === theme.trim().toLowerCase()) ?? DEFAULT_THEME,
        features: parseFeatures(features),
      }
      // No file: the defaults. An unreadable one stops the app rather than forgetting a choice.
      const stored = (yield* fs.exists(path))
        ? decodeFile(JSON.parse(yield* fs.readFileString(path)) as unknown)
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
              features: FEATURES.filter((feature) => next.features.includes(feature)),
            }
            yield* writeAtomic(fs, path, `${JSON.stringify(settings, null, 2)}\n`, {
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
