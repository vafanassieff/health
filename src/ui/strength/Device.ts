import { Context, Effect, Stream } from 'effect'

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

// A call the browser may refuse (no storage in a private window, no vibration on a desktop)
const attempt = <A>(call: () => A, otherwise: A) =>
  Effect.try(call).pipe(Effect.orElseSucceed(() => otherwise))

const browser = (): DeviceService => {
  let audio: AudioContext | null = null
  return {
    read: (key) => attempt(() => globalThis.localStorage.getItem(key), null),
    // Not kept when refused: the run goes on in this page
    write: (key, value) =>
      attempt(() => {
        if (value === null) globalThis.localStorage.removeItem(key)
        else globalThis.localStorage.setItem(key, value)
      }, undefined),
    unlockSound: attempt(() => {
      audio ??= new AudioContext()
      void audio.resume()
    }, undefined),
    beep: (frequency, ms) =>
      Effect.sync(() => {
        if (audio === null) return
        const oscillator = audio.createOscillator()
        const gain = audio.createGain()
        oscillator.frequency.value = frequency
        gain.gain.setValueAtTime(0.12, audio.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + ms / 1000)
        oscillator.connect(gain).connect(audio.destination)
        oscillator.start()
        oscillator.stop(audio.currentTime + ms / 1000)
      }),
    buzz: (pattern) => attempt(() => navigator.vibrate([...pattern]), false).pipe(Effect.asVoid),
    confirm: (question) => attempt(() => globalThis.confirm(question), false),
    // Taken again each time the page comes back: the browser releases it when the page hides
    awake: Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (!('wakeLock' in navigator)) return () => undefined
          let lock: WakeLockSentinel | null = null
          let gone = false
          const take = () => {
            if (document.visibilityState !== 'visible') return
            navigator.wakeLock
              .request('screen')
              .then(async (taken) => {
                if (gone) return taken.release()
                lock = taken
                return undefined
              })
              .catch(() => undefined)
          }
          take()
          document.addEventListener('visibilitychange', take)
          return () => {
            gone = true
            document.removeEventListener('visibilitychange', take)
            void lock?.release()
          }
        }),
        (release) => Effect.sync(release)
      )
    ),
  }
}

export const Device = Context.Reference<DeviceService>('health/ui/strength/Device', {
  defaultValue: browser,
})
