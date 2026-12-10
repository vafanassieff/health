import { Context, Effect, Queue, Schema, Stream } from 'effect'

// What the strength pages ask of the browser besides its DOM: what it keeps from a visit to the
// next (a run under way, the sound switch, the angle chosen for an exercise), its beeps and
// vibrations, the screen kept on, a question asked. A reference whose default is the browser
// itself: nothing of it is touched before one of its effects runs, and the server runs no
// command and no subscription, so it never reaches it. A test provides its own.

export interface DeviceService {
  // What this browser keeps under a key, null when nothing (or when it keeps nothing at all)
  readonly read: (key: string) => Effect.Effect<string | null>
  // Kept, or forgotten with null
  readonly write: (key: string, value: string | null) => Effect.Effect<void>
  // The sound a tap allows: no browser plays any before one
  readonly unlockSound: Effect.Effect<void>
  readonly beep: (frequency: number, ms: number) => Effect.Effect<void>
  // A vibration's pattern, ms on and off
  readonly buzz: (pattern: ReadonlyArray<number>) => Effect.Effect<void>
  readonly confirm: (question: string) => Effect.Effect<boolean>
  // The screen kept on for as long as the stream runs (when the browser lets it)
  readonly awake: Stream.Stream<never>
}

// The browser said no (no storage in a private window, no vibration on a desktop)
class DeviceRefused extends Schema.TaggedError<DeviceRefused>()('DeviceRefused', {
  cause: Schema.Defect(),
}) {}

const refused = (cause: unknown) => new DeviceRefused({ cause })

// A call the browser may refuse
const attempt = <A>(call: () => A) => Effect.try({ try: call, catch: refused })

// Whether the page shows, now and each time it changes
const visibility = Stream.callback<DocumentVisibilityState>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const tell = () => {
        Queue.offerUnsafe(queue, document.visibilityState)
      }
      document.addEventListener('visibilitychange', tell)
      tell()
      return tell
    }),
    (tell) => Effect.sync(() => document.removeEventListener('visibilitychange', tell))
  )
)

// The screen kept on until the scope closes; not kept when the browser refuses
const screenLock = Effect.acquireRelease(
  Effect.tryPromise({ try: () => navigator.wakeLock.request('screen'), catch: refused }),
  (lock) => Effect.ignore(Effect.tryPromise({ try: () => lock.release(), catch: refused }))
).pipe(Effect.ignore)

const browser = (): DeviceService => {
  let audio: AudioContext | null = null
  return {
    read: (key) =>
      attempt(() => globalThis.localStorage.getItem(key)).pipe(Effect.orElseSucceed(() => null)),
    // Not kept when refused: the run goes on in this page
    write: (key, value) =>
      Effect.ignore(
        attempt(() => {
          if (value === null) {
            globalThis.localStorage.removeItem(key)
          } else {
            globalThis.localStorage.setItem(key, value)
          }
        })
      ),
    unlockSound: Effect.ignore(
      attempt(() => {
        audio ??= new AudioContext()
        void audio.resume()
      })
    ),
    beep: (frequency, ms) =>
      Effect.sync(() => {
        if (audio === null) {
          return
        }
        const oscillator = audio.createOscillator()
        const gain = audio.createGain()
        oscillator.frequency.value = frequency
        gain.gain.setValueAtTime(0.12, audio.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000)
        oscillator.connect(gain).connect(audio.destination)
        oscillator.start()
        oscillator.stop(audio.currentTime + ms / 1000)
      }),
    buzz: (pattern) => Effect.ignore(attempt(() => navigator.vibrate([...pattern]))),
    confirm: (question) =>
      // oxlint-disable-next-line eslint/no-alert -- the browser's own question is what a device asks
      attempt(() => globalThis.confirm(question)).pipe(Effect.orElseSucceed(() => false)),
    // Taken again each time the page comes back: the browser releases it when the page hides
    awake: Stream.suspend(() =>
      'wakeLock' in navigator
        ? visibility.pipe(
            Stream.filter((state) => state === 'visible'),
            Stream.mapEffect(() => screenLock),
            Stream.drain,
            Stream.scoped
          )
        : Stream.never
    ),
  }
}

export const Device = Context.Reference<DeviceService>('health/ui/strength/Device', {
  defaultValue: browser,
})
