// @vitest-environment happy-dom
import { assert, describe, it as test } from '@effect/vitest'
import { Effect, Layer, Schema } from 'effect'
import { TestClock } from 'effect/testing'
import { HtmlLocator, HtmlPlay } from 'effect/ui/html/testing'
import { Locator, TestHost } from 'effect/ui/testing'

import { over } from '../../../test/over.ts'
import { Refused } from '../../api/rpcs.ts'
import { instantOf } from '../../caffeine/intake.ts'
import type { SessionRun } from '../../strength/strength.ts'
import { apiOf } from '../testing.ts'

import { fresh } from './run.ts'
import type { Run } from './run.ts'
import { SessionPlayer } from './session-player.ts'
import { deviceOf, exerciseOf, jsonOf, SESSION, stepOf } from './testing.ts'

// The session player on a test host: a made-up session run whole against the test's clock, the
// browser a device that keeps in memory what it is asked

const STORE = 'garmin.renfo.player'
const SOUND = 'garmin.renfo.sound'

const hostOf = (api: ReturnType<typeof apiOf>, device: ReturnType<typeof deviceOf>) =>
  Layer.mergeAll(api, device.layer).pipe(Layer.provideMerge(TestHost.layer()))

const button = (name: string | RegExp) => HtmlLocator.role('button', { name })
const title = (name: string) => HtmlLocator.role('heading', { name, level: 1 })
const clock = Locator.className('player-clock')
const load = HtmlLocator.role('textbox', { name: 'Charge par main (haltères)' })
const reps = HtmlLocator.role('textbox', { name: 'Répétitions faites' })

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))

// The run this browser holds, as the player wrote it
const keptIn = Effect.fnUntraced(function* (device: ReturnType<typeof deviceOf>) {
  const text = device.device.store.get(STORE)
  return text === undefined ? null : yield* decodeJson(text)
})

// A run kept at the first set of squats, started at the epoch
const atSquats: Run = { ...fresh(SESSION), started: instantOf(0), index: 1, phase: 'work' }

describe('SessionPlayer', () => {
  test.effect('opens on the session’s overview, nothing started', () => {
    const device = deviceOf()
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })
      yield* play.expect(title('Séance A')).toExist()
      yield* play.expect(Locator.className('player-block')).toHaveText('Phase 1 · force')
      yield* play
        .expect(Locator.className('sub'))
        .toHaveText('Environ 12 min · 1 exercice · échauffement et étirements guidés')
      yield* play
        .expect(Locator.className('place'))
        .toHaveText(/^Mieux à la salle · Les charges y sont\. Version maison →$/u)
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Version maison →' }))
        .toHaveAttribute('href', '/renfo/seance?variant=maison')
      yield* play
        .expect(HtmlLocator.role('listitem'))
        .toHaveText(/^Squat gobelet2 × 10 · 10 kg par main · haltèresGarde 10 kg/u)
      yield* play.expect(button('▶ Commencer')).toExist()
      assert.isNull(yield* keptIn(device))
      assert.isFalse(device.device.awake)
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('runs a session whole and writes it in the logbook', () => {
    const device = deviceOf()
    const saved: Array<unknown> = []
    const api = apiOf({
      StrengthSave: (log) =>
        Effect.sync(() => {
          saved.push(log)
        }),
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })

      // The warm-up drill counts down by itself, three beeps before its end
      yield* play.click(button('▶ Commencer'))
      yield* play.expect(title('Montées sur pointes')).toExist()
      yield* play.expect(Locator.className('player-block')).toHaveText('Échauffement')
      yield* play.expect(Locator.className('player-target')).toHaveText('30 s')
      yield* play.expect(clock).toHaveText('0:30')
      yield* play.expect(Locator.text('1 / 3 · 0:00')).toExist()
      assert.strictEqual(device.device.unlocked, 1)
      assert.isTrue(device.device.awake)
      assert.deepInclude(yield* keptIn(device), { phase: 'work', index: 0, clockFrom: 0 })

      yield* TestClock.adjust('20 seconds')
      yield* play.expect(clock).toHaveText('0:10')
      assert.deepStrictEqual(device.device.beeps, [])
      yield* TestClock.adjust('10 seconds')
      assert.deepStrictEqual(device.device.beeps, [660, 660, 660, 990])
      assert.deepStrictEqual(device.device.buzzes, [[300]])

      // Its rest, the first set under it
      yield* play.expect(Locator.className('player-block')).toHaveText('Repos')
      yield* play.expect(clock).toHaveText('0:05')
      yield* play
        .expect(Locator.className('player-next'))
        .toHaveText(/Squat gobeletSérie 1 sur 2 · 10 répétitions · 10 kg par main · haltères$/u)
      yield* play.click(button('+15 s'))
      yield* play.expect(clock).toHaveText('0:20')
      yield* play.click(button('Passer le repos'))

      // The first set: two kilos more than advised, and easy
      yield* play.expect(title('Squat gobelet')).toExist()
      yield* play.expect(Locator.className('player-block')).toHaveText('Série 1 sur 2')
      yield* play.expect(Locator.className('player-target')).toHaveText('10 répétitions')
      yield* play.expect(load).toHaveValue('10')
      yield* play.expect(reps).toHaveValue('10')
      yield* play.click(button('Charge par main (haltères) : plus 2'))
      yield* play.expect(load).toHaveValue('12')
      yield* play.click(button('Facile'))
      yield* play.expect(button('Facile')).toHaveAttribute('aria-pressed', 'true')
      yield* TestClock.adjust('40 seconds')
      yield* play.expect(Locator.text('2 / 3 · 1:10')).toExist()
      yield* play.click(button('Série faite'))

      // A minute's rest: the next set's load moved with how this one went
      yield* play.expect(clock).toHaveText('1:00')
      yield* play
        .expect(Locator.className('player-next'))
        .toHaveText(/Série 2 sur 2 · 10 répétitions · 14 kg par main · haltères$/u)
      assert.deepInclude(yield* keptIn(device), { phase: 'rest', index: 1, restEnds: 130_000 })
      yield* TestClock.adjust('1 minute')
      assert.deepStrictEqual(device.device.beeps, [660, 660, 660, 990, 660, 660, 660, 990])
      assert.deepStrictEqual(device.device.buzzes, [[300], [200, 100, 200]])

      // The second set, two reps short
      yield* play.expect(Locator.className('player-block')).toHaveText('Série 2 sur 2')
      yield* play.expect(load).toHaveValue('14')
      yield* play.type(reps, '8')
      yield* play.click(button('Série faite'))

      // The summary, then the logbook
      yield* play.expect(Locator.className('player-block')).toHaveText('Terminé')
      yield* play
        .expect(Locator.className('player-totals'))
        .toHaveText('Durée2:10Séries notées2Volume232kg')
      yield* play
        .expect(HtmlLocator.role('listitem'))
        .toHaveText('Squat gobelet10 à 12 kg, 8 à 14 kg')
      assert.isFalse(device.device.awake)
      yield* play.type(
        HtmlLocator.role('textbox', { name: 'Une note (comment c’était, une gêne…)' }),
        ' Genou tranquille. '
      )
      yield* play.click(button('Enregistrer la séance'))
      yield* play
        .expect(HtmlLocator.role('status'))
        .toHaveText('Séance enregistrée dans le carnet.')
      yield* play
        .expect(HtmlLocator.role('link', { name: 'Retour au renfo' }))
        .toHaveAttribute('href', '/renfo')
      yield* play.expect(button('Enregistrer la séance')).toBeAbsent()

      const set = {
        exercise: 'squat',
        name: 'Squat gobelet',
        side: null,
        seconds: null,
        target_reps: 10,
        target_seconds: null,
        target_kg: 10,
        equipment: 'dumbbell',
      }
      assert.deepStrictEqual(saved, [
        {
          time: '1970-01-01T00:00:00.000Z',
          finished: '1970-01-01T00:02:10.000Z',
          source: 'program',
          session: 'A',
          title: 'Séance A',
          variant: 'gym',
          sets: [
            { ...set, set: 1, reps: 10, weight_kg: 12, effort: 'easy' },
            { ...set, set: 2, reps: 8, weight_kg: 14, effort: null },
          ],
          note: 'Genou tranquille.',
        },
      ])
      // In the logbook, no longer in this browser
      assert.isNull(yield* keptIn(device))
    }).pipe(over(hostOf(api, device)))
  })

  test.effect('keeps the session when the logbook refuses it', () => {
    const device = deviceOf({ store: { [STORE]: jsonOf(atSquats) } })
    let refuse = true
    const api = apiOf({
      StrengthSave: () =>
        refuse
          ? Effect.fail(new Refused({ status: 500, message: 'Le carnet est en lecture seule.' }))
          : Effect.void,
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })
      yield* play.click(button('Série faite'))
      yield* play.click(button('Finir la séance'))
      yield* play.click(button('Enregistrer la séance'))
      yield* play.expect(Locator.className('error')).toHaveText('Le carnet est en lecture seule.')
      assert.deepInclude(yield* keptIn(device), { phase: 'done' })

      refuse = false
      yield* play.click(button('Enregistrer la séance'))
      yield* play.expect(Locator.className('error')).toBeAbsent()
      yield* play
        .expect(HtmlLocator.role('status'))
        .toHaveText('Séance enregistrée dans le carnet.')
      assert.isNull(yield* keptIn(device))
    }).pipe(over(hostOf(api, device)))
  })

  test.effect('comes back where this browser left it, the sound as it was', () => {
    const device = deviceOf({
      store: {
        [STORE]: jsonOf({
          ...atSquats,
          entries: { 'squat-0-1': { reps: 9, kg: 12, seconds: null, effort: 'hard' } },
          kg: { squat: 12 },
        }),
        [SOUND]: 'off',
      },
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })
      yield* play.expect(title('Squat gobelet')).toExist()
      yield* play.expect(load).toHaveValue('12')
      yield* play.expect(reps).toHaveValue('9')
      yield* play.expect(button('Dur')).toHaveAttribute('aria-pressed', 'true')
      yield* play.expect(button('Son coupé')).toHaveAttribute('aria-pressed', 'false')
      assert.isTrue(device.device.awake)

      // Cut, a clock's end still vibrates
      yield* play.click(button('Série faite'))
      yield* TestClock.adjust('1 minute')
      yield* play.expect(Locator.className('player-block')).toHaveText('Série 2 sur 2')
      assert.deepStrictEqual(device.device.beeps, [])
      assert.deepStrictEqual(device.device.buzzes, [[200, 100, 200]])

      yield* play.click(button('Son coupé'))
      yield* play.expect(button('Son activé')).toHaveAttribute('aria-pressed', 'true')
      assert.isFalse(device.device.store.has(SOUND))
      yield* play.click(button('Son activé'))
      assert.strictEqual(device.device.store.get(SOUND), 'off')
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('leaves aside what another session kept', () => {
    const device = deviceOf({
      store: { [STORE]: jsonOf({ ...atSquats, key: 'program/B/gym' }) },
    })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })
      yield* play.expect(button('▶ Commencer')).toExist()
      // The other session's run stays until this one starts
      assert.deepInclude(yield* keptIn(device), { key: 'program/B/gym' })
      yield* play.click(button('▶ Commencer'))
      assert.deepInclude(yield* keptIn(device), { key: 'program/A/gym', index: 0 })
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('moves between steps: skipped, back, ended early and taken up again', () => {
    const device = deviceOf({ store: { [STORE]: jsonOf(atSquats) } })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })
      yield* play.expect(Locator.text('2 / 3', { exact: false })).toExist()
      yield* play.click(button('Passer'))
      yield* play.expect(Locator.className('player-block')).toHaveText('Série 2 sur 2')

      // Ended with nothing done: nothing to write
      yield* play.click(button('Finir la séance'))
      yield* play.expect(Locator.className('player-block')).toHaveText('Terminé')
      yield* play.expect(Locator.text('Aucune série notée : rien à enregistrer.')).toExist()
      yield* play.expect(button('Enregistrer la séance')).toBeDisabled()
      yield* play.expect(Locator.text('Volume')).toBeAbsent()

      yield* play.click(button('Revenir à la séance'))
      yield* play.expect(Locator.className('player-block')).toHaveText('Série 2 sur 2')
      yield* play.click(button('◀ Précédent'))
      yield* play.expect(Locator.className('player-block')).toHaveText('Série 1 sur 2')

      // A set is typed; a second tap on how it felt takes it back
      yield* play.type(load, '12,5')
      yield* play.click(button('Juste'))
      yield* play.expect(button('Juste')).toHaveAttribute('aria-pressed', 'true')
      yield* play.click(button('Juste'))
      yield* play.expect(button('Juste')).toHaveAttribute('aria-pressed', 'false')
      yield* play.click(button('Répétitions faites : moins 1'))
      yield* play.expect(reps).toHaveValue('9')
      assert.deepInclude(yield* keptIn(device), {
        entries: { 'squat-0-1': { reps: 9, kg: 12.5, seconds: null, effort: null } },
      })
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('starts a hold’s clock on a tap, and ends it early with its seconds', () => {
    const hold: SessionRun = {
      ...SESSION,
      steps: [
        stepOf({
          key: 'plank-0-1',
          exercise: 'plank',
          name: 'Gainage',
          reps: null,
          seconds: 45,
          rest_s: 20,
        }),
        ...SESSION.steps.slice(1),
      ],
      exercises: {
        ...SESSION.exercises,
        plank: exerciseOf({
          id: 'plank',
          name: 'Gainage',
          advice: { equipment: 'bodyweight', per_hand: false, step_kg: null, kg: null, reps: null },
        }),
      },
    }
    const device = deviceOf()
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: hold })
      yield* play.click(button('▶ Commencer'))
      yield* play.expect(clock).toHaveText('0:45')
      yield* play.expect(button('Série faite')).toBeAbsent()
      yield* play.expect(HtmlLocator.role('textbox')).toBeAbsent()

      // The clock waits for its tap
      yield* TestClock.adjust('10 seconds')
      yield* play.expect(clock).toHaveText('0:45')
      yield* play.click(button('▶ Démarrer 45 s'))
      yield* TestClock.adjust('31 seconds')
      yield* play.expect(clock).toHaveText('0:14')
      yield* play.click(button('Terminer maintenant'))
      yield* play.expect(Locator.className('player-block')).toHaveText('Repos')
      yield* play.expect(clock).toHaveText('0:20')
      assert.deepInclude(yield* keptIn(device), {
        entries: { 'plank-0-1': { reps: null, kg: null, seconds: 31, effort: null } },
      })
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('asks before a session under way is erased', () => {
    const device = deviceOf({ confirm: false })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })
      yield* play.click(button('▶ Commencer'))
      yield* play.click(button('Recommencer la séance'))
      assert.deepStrictEqual(device.device.questions, ['Effacer cette séance et recommencer ?'])
      // Refused: the session goes on
      yield* play.expect(title('Montées sur pointes')).toExist()
      assert.deepInclude(yield* keptIn(device), { phase: 'work' })
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('erases a session and starts over once confirmed', () => {
    const device = deviceOf({ confirm: true })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session: SESSION })
      yield* play.click(button('▶ Commencer'))
      yield* play.click(button('Finir la séance'))
      yield* play.click(button('Abandonner'))
      assert.deepStrictEqual(device.device.questions, ['Effacer cette séance et recommencer ?'])
      yield* play.expect(button('▶ Commencer')).toExist()
      assert.isNull(yield* keptIn(device))
      assert.isFalse(device.device.awake)
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('shows what hurts and how the exercise went last time', () => {
    const squat = exerciseOf({
      id: 'squat',
      name: 'Squat gobelet',
      flag: {
        exercise_id: 'squat',
        exercise: 'Squat gobelet',
        structures: [{ structure: 'Genou gauche', role: 'primary', pain: 4, day: '2026-03-09' }],
        regression: 'Squat sur chaise, sans charge.',
      },
      advice: { last: { day: '2026-03-08', summary: '2 × 10 à 10 kg' } },
    })
    const device = deviceOf({ store: { [STORE]: jsonOf(atSquats) } })
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, {
        session: { ...SESSION, exercises: { squat } },
      })
      yield* play
        .expect(Locator.className('renfo-warn'))
        .toHaveText('Règle des 3/10 (4/10) : Squat sur chaise, sans charge.')
      yield* play.expect(Locator.text('Dernière fois : 2 × 10 à 10 kg')).toExist()
      yield* play
        .expect(Locator.className('player-more'))
        .toHaveText(
          'Plus facile, plus dur, musclesPlus facile : Sans charge.Plus dur : Sur une jambe.Muscles : Quadriceps, fessiers'
        )
    }).pipe(over(hostOf(apiOf({}), device)))
  })

  test.effect('writes a machine’s settings from the set it is used for', () => {
    const press = exerciseOf({
      id: 'press',
      name: 'Presse à cuisses',
      machine: { note: 'Siège 4', step_kg: null },
      advice: { equipment: 'machine', per_hand: false, step_kg: 5, kg: 60 },
    })
    const session: SessionRun = {
      ...SESSION,
      steps: [stepOf({ key: 'press-0-1', exercise: 'press', name: 'Presse à cuisses' })],
      exercises: { press },
    }
    const device = deviceOf()
    const written: Array<unknown> = []
    let refuse = true
    const api = apiOf({
      StrengthMachine: (settings) =>
        Effect.suspend(() => {
          written.push(settings)
          return refuse ? Effect.fail(new Refused({ status: 500, message: 'Non.' })) : Effect.void
        }),
    })
    // The settings are folded under their summary: read and typed as they are
    const folded = (role: 'textbox' | 'button' | 'status', name?: string) =>
      HtmlLocator.role(role, { ...(name === undefined ? {} : { name }), hidden: true })
    const settings = folded('textbox', 'Ce que tu règles (siège, dossier, goupille…)')
    return Effect.gen(function* () {
      const play = yield* HtmlPlay.make(SessionPlayer, { session })
      yield* play.click(button('▶ Commencer'))
      yield* play.expect(Locator.text('Réglages : Siège 4')).toExist()
      yield* play.expect(settings).toHaveValue('Siège 4')
      yield* play.expect(folded('textbox', 'Pas de charge de cette machine')).toHaveValue('5')

      yield* play.type(settings, 'Siège 5, goupille au 7')
      yield* play.click(folded('button', 'Pas de charge de cette machine : plus 0,5'))
      yield* play.click(folded('button', 'Enregistrer les réglages'))
      yield* play.expect(folded('status')).toHaveText('Pas enregistré, réessaie.')

      refuse = false
      yield* play.click(folded('button', 'Enregistrer les réglages'))
      yield* play.expect(folded('status')).toHaveText('Enregistré.')
      const sent = { exercise: 'press', note: 'Siège 5, goupille au 7', step_kg: 5.5 }
      assert.deepStrictEqual(written, [sent, sent])
    }).pipe(over(hostOf(api, device)))
  })
})
