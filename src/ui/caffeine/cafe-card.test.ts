import { assert, describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { Command, Component } from 'effect/ui'
import { HtmlLocator, HtmlScene } from 'effect/ui/html/testing'
import { Locator, Story } from 'effect/ui/testing'

import { Refused } from '../../api/rpcs.ts'
import { instantOf } from '../../caffeine/intake.ts'

import { CafeCard, CafeCardMessage, DeleteCaffeine, LogCaffeine } from './cafe-card.ts'
import { intakeOf, todayOf } from './testing.ts'

// The Café card alone, through its view: what it says of the day, and each write it asks for. The
// pages' tests run the same writes for real.

const espresso = intakeOf('07:12', 'espresso', 63)
const filter = intakeOf('08:40', 'filter', 95)

// A write and its arguments, to match the pending one: what it maps to plays no part in the match
const silent = { onSuccess: () => Component.noop, onFailure: () => Component.noop }
const logging = (input: Parameters<typeof LogCaffeine.make>[0]) =>
  LogCaffeine.make(input).pipe(Command.match(silent))
const deleting = (input: Parameters<typeof DeleteCaffeine.make>[0]) =>
  DeleteCaffeine.make(input).pipe(Command.match(silent))

const quick = (name: RegExp) => HtmlLocator.role('button', { name })
const alert = HtmlLocator.role('alert')
const mg = HtmlLocator.label('Caféine en mg (vide : celle du catalogue)')
const time = HtmlLocator.label('Heure (vide : maintenant)')
const starting = (text: string) => Locator.text(text, { exact: false })

describe('CafeCard', () => {
  test.effect('tells the day: its total, what is left in the body and the cut-off', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([espresso]) })
      s.expect(HtmlLocator.role('heading', { name: 'Café', level: 2 }))
        .toExist()
        // It is /cafe's card: no link to the page it is on
        .expect(HtmlLocator.role('link'))
        .toBeAbsent()
        .expect(starting("aujourd'hui ·"))
        .toHaveText("63 mg aujourd'hui · 1 boisson · limite 400 mg / jour (EFSA)")
        .expect(starting('Dans le corps maintenant'))
        .toHaveText(
          'Dans le corps maintenant : ~32 mg · au coucher (23:30, conseil sommeil de ce soir) : ~8 mg'
        )
        .expect(Locator.className('good'))
        .toHaveText('Dernier café conseillé avant 13:52')
        .expect(starting('Estimations'))
        .toHaveText(
          "Estimations (demi-vie moyenne 5 h, EFSA 2015). Seuil affiché : un café filtre (95 mg) bu avant 13:52 n'en laisse que 25 mg au coucher. Repère des études : 8,8 h avant le coucher, soit 14:42 (Gardiner et al. 2023)."
        )
        .expect(HtmlLocator.role('button', { name: 'Supprimer : Espresso de 07:12' }))
        .toExist()
        .expect(Locator.className('status'))
        .toHaveCount(1)
        .expect(alert)
        .toBeAbsent()
    })
  )

  test.effect('says so on a day with nothing noted, and counts several drinks', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([]) })
      s.expect(starting("aujourd'hui ·"))
        .toHaveText("0 mg aujourd'hui · 0 boissons · limite 400 mg / jour (EFSA)")
        .expect(Locator.text("Rien de noté aujourd'hui."))
        .toExist()
        .expect(HtmlLocator.role('list', { name: "Aujourd'hui" }))
        .toBeAbsent()
        .props({ today: todayOf([espresso, filter]) })
        .expect(starting("aujourd'hui ·"))
        .toHaveText("158 mg aujourd'hui · 2 boissons · limite 400 mg / jour (EFSA)")
        .expect(HtmlLocator.role('listitem'))
        .toHaveCount(2)
    })
  )

  test.effect('compact, says the day in one line, its drinks behind « + café »', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([espresso]), compact: true })
      const add = HtmlLocator.role('button', { name: '+ café' })
      s.expect(Locator.className('cafe-line-row'))
        .toHaveText('Café · 63 mg, 1 boisson · le dernier avant 13:52+ café')
        .expect(add)
        .toHaveAttribute('aria-expanded', 'false')
        .expect(quick(/^Double long/u))
        .toBeAbsent()
        .click(add)
        .expect(add)
        .toHaveAttribute('aria-expanded', 'true')
        .expect(quick(/^Double long/u))
        .toExist()
        .expect(starting('Estimations'))
        .toBeAbsent()
        .expect(Locator.text('Autre…'))
        .toBeAbsent()
        .expect(mg)
        .toBeAbsent()
        .expect(HtmlLocator.role('list', { name: "Aujourd'hui" }))
        .toBeAbsent()
        .props({ today: todayOf([], { cutoff_passed: true }), compact: true })
        .expect(Locator.className('cafe-line-row'))
        .toHaveText('Café · 0 mg, 0 boisson · seuil de 13:52 passé+ café')
    })
  )

  test.effect('compact, warns only of what asks for a change today', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, {
        today: todayOf([intakeOf('08:00', 'custom', 250), intakeOf('11:10', 'custom', 180)], {
          short_night: { kind: 'short', sleep_h: 5.5, warning: true },
        }),
        compact: true,
      })
      s.expect(Locator.className('bad'))
        .toHaveText("Plus de 400 mg aujourd'hui")
        .expect(Locator.className('wait'))
        .toHaveText('Nuit courte (5 h 30) et déjà 2 boissons')
        .expect(starting("d'un coup"))
        .toBeAbsent()
    })
  )

  test.effect('warns of a day over the limit, a strong dose and a cut-off behind', () =>
    Effect.gen(function* () {
      const strong = intakeOf('08:00', 'custom', 250)
      const s = yield* HtmlScene.make(CafeCard, {
        today: todayOf([strong, intakeOf('15:10', 'custom', 180)], {
          cutoff_passed: true,
          bedtime_source: { kind: 'default', reason: 'too few nights' },
        }),
      })
      s.expect(Locator.className('bad'))
        .toHaveText("Plus de 400 mg aujourd'hui")
        .expect(starting("d'un coup"))
        .toHaveText("Plus de 200 mg d'un coup (08:00)")
        .expect(starting('Seuil passé'))
        .toHaveText('Seuil passé : le dernier café était conseillé avant 13:52')
        .expect(starting('Dans le corps maintenant'))
        .toHaveText(/au coucher \(23:30, par défaut, trop peu de nuits\)/u)
        .expect(Locator.className('good'))
        .toBeAbsent()
    })
  )

  test.effect('reads last night: not synced yet, short with coffees, or nothing to say', () =>
    Effect.gen(function* () {
      const two = [espresso, filter]
      const s = yield* HtmlScene.make(CafeCard, {
        today: todayOf(two, { short_night: { kind: 'unknown' } }),
      })
      s.expect(Locator.text("La nuit dernière n'est pas encore synchronisée par la montre."))
        .toExist()
        .props({
          today: todayOf(two, { short_night: { kind: 'short', sleep_h: 5.5, warning: true } }),
        })
        .expect(starting('Nuit courte'))
        .toHaveText('Nuit courte (5 h 30) et déjà 2 boissons')
        .expect(starting('La caféine masque la fatigue'))
        .toHaveText(
          /Le mieux : plus de café après 13:52, 10 à 20 min dehors .* viser le coucher de 23:30 ce soir\. Dormir trop peu fait manger environ 385 kcal de plus par jour/u
        )
        .props({
          today: todayOf(two, {
            cutoff_passed: true,
            short_night: { kind: 'short', sleep_h: 5.5, warning: true },
          }),
        })
        .expect(starting('La caféine masque la fatigue'))
        .toHaveText(/Le mieux : plus de café aujourd'hui \(le seuil de 13:52 est passé\), 10 à 20/u)
        // A short night before the second drink starts no loop yet
        .props({
          today: todayOf([espresso], {
            short_night: { kind: 'short', sleep_h: 5.5, warning: false },
          }),
        })
        .expect(starting('Nuit courte'))
        .toBeAbsent()
        .expect(starting('La nuit dernière'))
        .toBeAbsent()
    })
  )

  test.effect('holds every button while a drink is saved, then offers to undo it', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([espresso]) })
      s.click(quick(/^Café filtre/u))
        .expectExact(logging({ kind: 'filter' }))
        .expect(quick(/^Café filtre/u))
        .toBeDisabled()
        .expect(quick(/^Espresso/u))
        .toBeDisabled()
        .expect(HtmlLocator.role('button', { name: 'Supprimer : Espresso de 07:12' }))
        .toBeDisabled()
        // The day comes back with the drink in it, then the write's answer
        .props({ today: todayOf([espresso, filter]) })
        .resolve(LogCaffeine, { time: filter.time, kind: 'filter', mg: 95 })
        .expectNone()
        .expect(quick(/^Café filtre/u))
        .toBeDisabled(false)
        .expect(HtmlLocator.role('button', { name: 'Annuler : Café filtre / allongé de 08:40' }))
        .toBeDisabled(false)
        .click('Annuler : Café filtre / allongé de 08:40')
        .expectExact(deleting({ time: filter.time }))
        .props({ today: todayOf([espresso]) })
        .resolve(DeleteCaffeine, { time: filter.time, kind: 'filter', mg: 95 })
        .expect(starting('Annuler'))
        .toBeAbsent()
        .expect(HtmlLocator.role('listitem'))
        .toHaveCount(1)
    })
  )

  test.effect('offers no undo for a drink that is not in the day', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([espresso]) })
      // Logged at a time of yesterday: saved, and not one of today's
      s.click(quick(/^Thé noir/u))
        .resolve(LogCaffeine, {
          time: instantOf(Date.parse('2026-03-09T21:00:00.000Z')),
          kind: 'black_tea',
          mg: 47,
        })
        .expect(starting('Annuler'))
        .toBeAbsent()
        .expect(quick(/^Thé noir/u))
        .toBeDisabled(false)
    })
  )

  test.effect('stops a custom drink out of range before any call', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([]) })
      s.type(mg, '2000')
        .submit(mg)
        .expectNone()
        .expect(alert)
        .toHaveText('La caféine se compte entre 1 et 1000 mg.')
        .type(mg, '0')
        .submit(mg)
        .expectNone()
        .expect(alert)
        .toHaveText('La caféine se compte entre 1 et 1000 mg.')
        .type(mg, '120')
        .type(time, '25:00')
        .submit(mg)
        .expectNone()
        .expect(alert)
        .toHaveText("L'heure s'écrit HH:MM.")
        .type(time, '08:15')
        .submit(mg)
        .expectExact(logging({ kind: 'custom', mg: 120, time: '08:15' }))
        // A write that starts clears the last refusal
        .expect(alert)
        .toBeAbsent()
        .expect(HtmlLocator.role('button', { name: 'Ajouter', hidden: true }))
        .toBeDisabled()
        .resolve(LogCaffeine, {
          time: intakeOf('08:15', 'custom', 120).time,
          kind: 'custom',
          mg: 120,
        })
        // What was typed stays for the next one
        .expect(mg)
        .toHaveValue('120')
        .expect(time)
        .toHaveValue('08:15')
    })
  )

  test.effect('logs a drink of the catalog from the custom form, its fields left empty', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([]) })
      const kind = HtmlLocator.label('Boisson', { exact: false })
      s.expect(kind)
        .toHaveValue('custom')
        .change(kind, 'red_bull')
        .expect(kind)
        .toHaveValue('red_bull')
        .submit(kind)
        .expectExact(logging({ kind: 'red_bull' }))
        .resolve(LogCaffeine, {
          time: intakeOf('09:20', 'red_bull', 80).time,
          kind: 'red_bull',
          mg: 80,
        })
        .expectNone()
    })
  )

  test.effect('says why a write was refused, and lets go of the buttons', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(CafeCard, { today: todayOf([espresso]) })
      const remove = HtmlLocator.role('button', { name: 'Supprimer : Espresso de 07:12' })
      s.click(remove)
        .expectExact(deleting({ time: espresso.time }))
        .fail(DeleteCaffeine, new Refused({ status: 404, message: 'Aucune prise à cette heure.' }))
        .expect(alert)
        .toHaveText('Aucune prise à cette heure.')
        .expect(remove)
        .toBeDisabled(false)
        .click(quick(/^Capsule/u))
        .expect(alert)
        .toBeAbsent()
        .fail(LogCaffeine, new Refused({ status: 400, message: 'Le jour est dans le futur.' }))
        .expect(alert)
        .toHaveText('Le jour est dans le futur.')
        .expect(quick(/^Capsule/u))
        .toBeDisabled(false)
    })
  )

  test.effect('logs one drink for a double tap', () =>
    Effect.gen(function* () {
      const s = yield* Story.make(CafeCard, { today: todayOf([espresso]) })
      // The second tap lands before the view has disabled the button
      s.send(CafeCardMessage.SubmittedQuick({ kind: 'espresso' }))
        .keepPending(LogCaffeine)
        .send(CafeCardMessage.SubmittedQuick({ kind: 'espresso' }))
        .send(CafeCardMessage.ClickedDelete({ time: espresso.time }))
        .expectExact(logging({ kind: 'espresso' }))
      assert.isTrue(s.model.pending)
      s.resolve(LogCaffeine, { time: espresso.time, kind: 'espresso', mg: 63 }).expectNone()
      assert.deepStrictEqual(s.model, {
        last: espresso.time,
        pending: false,
        error: null,
        open: false,
        kind: 'custom',
        mg: '',
        time: '',
      })
    })
  )
})
