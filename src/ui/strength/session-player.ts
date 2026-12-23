import {
  Clock,
  Effect,
  Schema,
  Stream,
  Record as Rec,
  Array as Arr,
  Option,
  pipe,
  String as Str,
} from 'effect'
import { Command, Component, Subscription, UiRpc, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { Json, WebRpcs } from '../../api/rpcs.ts'
import { instantOf } from '../../caffeine/intake.ts'
import { duration, fmt } from '../../format.ts'
import { clipUrl } from '../../strength/demos.ts'
import { PLACE_LABEL } from '../../strength/dose.ts'
import { lightSearch } from '../../strength/lighter.ts'
import { EFFORT_LABEL, EFFORTS, EQUIPMENT_LABEL, setsSummary } from '../../strength/loads.ts'
import type { RunExercise, SessionRun } from '../../strength/strength.ts'
import { StrengthTag } from '../queries/tags.ts'
import { AppRoute } from '../routes.ts'
import { Api } from '../rpc.ts'

import { Demonstration } from './demo-view.ts'
import { Device } from './device.ts'
import { MachineNote } from './machine-note.ts'
import { Move3D } from './move-3d.ts'
import {
  addRest,
  advance,
  back,
  begin,
  byExercise,
  currentOf,
  edit,
  elapsedOf,
  end,
  finish,
  fresh,
  kept,
  loggedSets,
  restored,
  resume,
  Run,
  secondsLeft,
  skip,
  startClock,
  tick,
  volumeOf,
} from './run.ts'
import { Stepper } from './stepper.ts'
import { doseText, loadLabel, setLabel, targetLabel } from './words.ts'

// The session player: a session step by step as a coach app runs it. Each set shows its target
// and the load to put on; the reps, the load and how it felt are typed in one tap each; the rest
// counts down, the next step under it; timed holds and drills count down too, three beeps before
// the end. The load moves set by set with how the last one went (loads.ts's nextSetKg). The run
// survives a reload (this browser's storage) and keeps the screen on; at the end the session goes
// to the logbook (data/strength/log/).
//
// The run is a state machine without I/O (run.ts). Every move that needs the time takes it from
// the clock through a command, and a subscription ticks while a step or a rest is under way, so
// `update` never reads a clock and a test moves the time itself.

// Why the lighter version regresses an exercise (lighter.ts), in French
const SWAP_WHY = { eccentric: 'excentrique', plyometric: 'pliométrie', pain: 'douleur' } as const

// What this browser keeps: the run under way, and the sound when it is cut
const STORE = 'garmin.renfo.player'
const SOUND = 'garmin.renfo.sound'

// The taps that need the time: `update` asks the clock, then moves the run
const TimedTap = Schema.Literals([
  'start',
  'startClock',
  'finishNow',
  'done',
  'addRest',
  'skipRest',
  'end',
  'save',
])

const SessionPlayerMessage = UiSchema.TaggedEnum({
  CompletedRestorePlayer: {
    stored: Schema.NullOr(Schema.String),
    sound: Schema.Boolean,
    now: Schema.Finite,
  },
  CompletedReadClock: { tap: TimedTap, now: Schema.Finite },
  Ticked: { now: Schema.Finite },
  ClickedStart: {},
  ClickedStartClock: {},
  ClickedFinishNow: {},
  ClickedDone: {},
  ClickedSkip: {},
  ClickedBack: {},
  ClickedAddRest: {},
  ClickedSkipRest: {},
  ClickedEnd: {},
  ClickedResume: {},
  ClickedRestart: {},
  CompletedConfirmRestart: { confirmed: Schema.Boolean },
  ClickedSound: {},
  UpdatedKg: { kg: Schema.NullOr(Schema.Finite) },
  UpdatedReps: { reps: Schema.NullOr(Schema.Finite) },
  ClickedEffort: { effort: Schema.Literals(EFFORTS) },
  UpdatedNote: { note: Schema.String },
  ClickedSave: {},
  SucceededSaveSession: {},
  FailedSaveSession: { reason: Schema.String },
})

// --- What the player asks of the browser and of the server

// The run this browser kept and its sound switch, read once the page is live
const RestorePlayer = Command.make(
  'RestorePlayer',
  {},
  Effect.fnUntraced(function* () {
    const device = yield* Device
    return SessionPlayerMessage.CompletedRestorePlayer({
      stored: yield* device.read(STORE),
      sound: (yield* device.read(SOUND)) !== 'off',
      now: yield* Clock.currentTimeMillis,
    })
  })
)

const ReadClock = Command.make('ReadClock', { args: { tap: TimedTap } }, ({ tap }) =>
  Effect.map(Clock.currentTimeMillis, (now) =>
    SessionPlayerMessage.CompletedReadClock({ tap, now })
  )
)

const KeepRun = Command.make(
  'KeepRun',
  { args: { value: Schema.NullOr(Schema.String) } },
  Effect.fnUntraced(function* ({ value }) {
    const device = yield* Device
    yield* device.write(STORE, value)
    return Component.noop
  })
)

const KeepSound = Command.make(
  'KeepSound',
  { args: { on: Schema.Boolean } },
  Effect.fnUntraced(function* ({ on }) {
    const device = yield* Device
    yield* device.write(SOUND, on ? null : 'off')
    return Component.noop
  })
)

// Within the tap that starts the session: a browser plays no sound before one
const UnlockSound = Command.make(
  'UnlockSound',
  {},
  Effect.fnUntraced(function* () {
    const device = yield* Device
    yield* device.unlockSound
    return Component.noop
  })
)

// A clock's beep (when the sound is on) and, at its end, the vibration
const Signal = Command.make(
  'Signal',
  {
    args: {
      beep: Schema.NullOr(Schema.Struct({ frequency: Schema.Finite, ms: Schema.Finite })),
      buzz: Schema.NullOr(Schema.Array(Schema.Finite)),
    },
  },
  Effect.fnUntraced(function* ({ beep, buzz }) {
    const device = yield* Device
    if (beep !== null) {
      yield* device.beep(beep.frequency, beep.ms)
    }
    if (buzz !== null) {
      yield* device.buzz(buzz)
    }
    return Component.noop
  })
)

const ConfirmRestart = Command.make(
  'ConfirmRestart',
  {},
  Effect.fnUntraced(function* () {
    const device = yield* Device
    return SessionPlayerMessage.CompletedConfirmRestart({
      confirmed: yield* device.confirm('Effacer cette séance et recommencer ?'),
    })
  })
)

// The session into the logbook: the Renfo page and the next loads read again
class SaveSession extends UiRpc.CommandService<SaveSession>()('strength/SaveSession', {
  group: WebRpcs,
  client: Api,
  tag: 'StrengthSave',
  invalidates: () => [StrengthTag],
}) {}

// A clock that ticks four times a second
const ticks = Stream.tick('250 millis').pipe(
  Stream.mapEffect(() => Clock.currentTimeMillis),
  Stream.map((now) => SessionPlayerMessage.Ticked({ now }))
)

// The screen kept on
const awake = Stream.unwrap(
  Effect.gen(function* () {
    return (yield* Device).awake
  })
)

const Def = Html.component({
  name: 'SessionPlayer',
  props: Schema.Struct({ session: Json<SessionRun>() }),
  model: Schema.Struct({
    run: Run,
    // What this browser kept is read: until then nothing is written over it
    restored: Schema.Boolean,
    sound: Schema.Boolean,
    saving: Schema.Literals(['idle', 'saving', 'saved', 'failed']),
    error: Schema.NullOr(Schema.String),
    // The clock as of the last tick or tap (epoch ms)
    now: Schema.Finite,
    // The last beep sounded: each sounds once
    sounded: Schema.String,
  }),
  message: SessionPlayerMessage,
  // The storage is what brings a run back, on Back as on a reload
  restore: false,
})

type Model = typeof Def.model.Type

// --- The view

const startedMs = (run: Run) => (run.started === null ? null : Date.parse(run.started))

const Overview = Def.fragment((h, session: SessionRun) => {
  const exercises = Rec.values(session.exercises)
  const drills = Arr.filter(session.steps, (step) => !step.logged).length
  return h.div.class('player').children(
    h.p.class('player-block').children(session.subtitle),
    h.h1.class('as-is').children(session.title),
    h.p
      .class('sub')
      .children(
        `Environ ${fmt(session.minutes)} min · ${exercises.length} exercice${exercises.length > 1 ? 's' : ''}${drills > 0 ? ' · échauffement et étirements guidés' : ''}`
      ),
    session.place !== null &&
      h.p.class('note', 'place').children(
        h.strong(PLACE_LABEL[session.place.best]),
        ` · ${session.place.why}`,
        session.variant !== null && [
          ' ',
          h.a
            .attr(
              'href',
              AppRoute.StrengthSession.href({
                search: {
                  source: 'program',
                  id: session.session,
                  variant: session.variant === 'gym' ? 'maison' : 'gym',
                  // The other variant lightened alike: the same exercises regressed
                  ...(session.light === null ? {} : lightSearch(session.light)),
                },
              })
            )
            .children(session.variant === 'gym' ? 'Version maison →' : 'Version salle →'),
        ]
      ),
    session.note !== null && h.p.class('note').children(session.note),
    h.button
      .attr('type', 'button')
      .class('primary', 'player-start')
      .on('click', SessionPlayerMessage.ClickedStart())
      .children('▶ Commencer'),
    exercises.length > 0 &&
      h.ol.class('player-plan').children(
        Arr.map(exercises, (exercise) => {
          const first = Option.getOrUndefined(
            Arr.findFirst(session.steps, (step) => step.logged && step.exercise === exercise.id)
          )
          const { key, move } = exercise.demo
          return h.li
            .key(exercise.id)
            .class((key !== null || move !== null) && 'with-still')
            .children(
              key === null
                ? move !== null &&
                    h.div.class('still').children(
                      Move3D(h, {
                        key: exercise.id,
                        props: { id: move, label: exercise.name, still: true },
                      })
                    )
                : h.img
                    .class('still')
                    .attrs({ src: clipUrl(key, 0, 'jpg'), alt: '', loading: 'lazy' }),
              h.div(
                h.strong(exercise.name),
                exercise.swap === null
                  ? exercise.flag !== null &&
                      h.span.class('renfo-warn').children(' · règle des 3/10')
                  : h.span
                      .class('renfo-warn')
                      .children(` · en régression : ${exercise.swap.regression}`),
                h.br,
                first !== undefined && doseText(first, exercise),
                exercise.advice.step_kg !== null && [
                  ' · ',
                  h.strong(
                    exercise.advice.kg === null
                      ? `à tester (${EQUIPMENT_LABEL[exercise.advice.equipment]})`
                      : loadLabel(exercise, exercise.advice.kg)
                  ),
                  h.br,
                  h.span.class('note', 'muted').children(exercise.advice.why),
                ],
                h.br,
                h.span.class('note', 'muted').children(exercise.muscles)
              )
            )
        })
      )
  )
})

const Summary = Def.fragment((h, model: Model) => {
  const { session } = h.props
  const { run } = model
  const logged = loggedSets(session, run.entries)
  const volume = volumeOf(logged)
  const started = startedMs(run)
  return h.div.class('player').children(
    h.p.class('player-block').children('Terminé'),
    h.h1.class('as-is').children(session.title),
    h.div
      .class('grid', 'cols-3', 'player-totals')
      .children(
        h.div
          .class('tile')
          .children(
            h.div.class('label').children('Durée'),
            h.div
              .class('value')
              .children(started === null ? '–' : duration(Math.max(0, model.now - started) / 1000))
          ),
        h.div
          .class('tile')
          .children(
            h.div.class('label').children('Séries notées'),
            h.div.class('value').children(fmt(logged.length))
          ),
        volume > 0 &&
          h.div
            .class('tile')
            .children(
              h.div.class('label').children('Volume'),
              h.div.class('value').children(fmt(volume), h.small('kg'))
            )
      ),
    logged.length > 0 &&
      h.ul.class('player-plan').children(
        // A fixed list: an exercise may come back in a circuit
        Arr.map(byExercise(logged), (exercise, index) =>
          h.li.key(String(index)).children(
            h.strong(exercise.name),
            h.br,
            setsSummary(
              exercise.sets,
              Arr.some(exercise.sets, (set) => set.side !== null)
            )
          )
        )
      ),
    h.label(
      'Une note (comment c’était, une gêne…)',
      h.textarea
        .attrs({ maxlength: '500', rows: '3' })
        .value(run.note)
        .on('input', ({ value }) => SessionPlayerMessage.UpdatedNote({ note: value }))
    ),
    model.saving === 'saved'
      ? [
          h.p
            .class('status', 'good')
            .attr('role', 'status')
            .children('Séance enregistrée dans le carnet.'),
          h.a.class('cta').attr('href', AppRoute.Strength.href()).children('Retour au renfo'),
        ]
      : h.div.class('row').children(
          h.button
            .attr('type', 'button')
            .class('primary')
            .disabled(model.saving === 'saving' || logged.length === 0)
            .on('click', SessionPlayerMessage.ClickedSave())
            .children('Enregistrer la séance'),
          h.button
            .attr('type', 'button')
            .class('secondary')
            .on('click', SessionPlayerMessage.ClickedResume())
            .children('Revenir à la séance'),
          h.button
            .attr('type', 'button')
            .class('secondary')
            .on('click', SessionPlayerMessage.ClickedRestart())
            .children('Abandonner')
        ),
    logged.length === 0 && h.p.class('note').children('Aucune série notée : rien à enregistrer.'),
    model.error !== null && h.p.class('error').children(model.error)
  )
})

const Rest = Def.fragment((h, model: Model) => {
  const { session } = h.props
  const { run } = model
  const next = session.steps[run.index + 1]
  const nextExercise = next === undefined ? undefined : session.exercises[next.exercise]
  return h.div.class('player-rest').children(
    h.p.class('player-block').children('Repos'),
    h.p
      .class('player-clock')
      .attr('aria-live', 'off')
      .children(duration(secondsLeft(session, run, model.now))),
    h.div
      .class('row')
      .children(
        h.button
          .attr('type', 'button')
          .class('secondary')
          .on('click', SessionPlayerMessage.ClickedAddRest())
          .children('+15 s'),
        h.button
          .attr('type', 'button')
          .class('primary')
          .on('click', SessionPlayerMessage.ClickedSkipRest())
          .children('Passer le repos')
      ),
    next !== undefined &&
      h.div.class('card', 'player-next').children(
        h.h2('À suivre'),
        Demonstration(h, {
          demo: nextExercise?.demo ?? next.demo,
          name: next.name,
          compact: true,
        }),
        h.p(
          h.strong(next.name),
          h.br,
          `${setLabel(next)} · ${targetLabel(next, nextExercise)}${
            next.logged && nextExercise !== undefined && nextExercise.advice.step_kg !== null
              ? ` · ${loadLabel(nextExercise, run.kg[next.exercise] ?? null)}`
              : ''
          }`
        )
      )
  )
})

// Why the exercise is not done as prescribed: the morning's lighter version, else the pain rule
const SwapWarning = <M>(h: Html.H<M>, exercise: RunExercise) => {
  if (exercise.swap !== null) {
    return h.p
      .class('renfo-warn')
      .children(`Version allégée (${SWAP_WHY[exercise.swap.why]}) : ${exercise.swap.regression}`)
  }
  return (
    exercise.flag !== null &&
    h.p.class('renfo-warn').children(
      `Règle des 3/10 (${pipe(
        exercise.flag.structures,
        Arr.map((s) => `${s.pain}/10`),
        Arr.join(', ')
      )}) : ${exercise.flag.regression}`
    )
  )
}

const Work = Def.fragment((h, model: Model, current: NonNullable<ReturnType<typeof currentOf>>) => {
  const { session } = h.props
  const { run } = model
  const { step, exercise, timed, target, entry } = current
  return h.div.class('player-work').children(
    Demonstration(h, { demo: exercise?.demo ?? step.demo, name: step.name }),
    h.p.class('player-block').children(setLabel(step)),
    h.h1.class('player-name', 'as-is').children(step.name),
    h.p.class('player-target').children(targetLabel(step, exercise)),
    exercise !== undefined && SwapWarning(h, exercise),
    h.p.class('note').children(step.cue),
    timed &&
      h.div.class('player-timer').children(
        h.p
          .class('player-clock')
          .children(
            duration(run.clockFrom === null ? target : secondsLeft(session, run, model.now))
          ),
        run.clockFrom === null
          ? h.button
              .attr('type', 'button')
              .class('primary')
              .on('click', SessionPlayerMessage.ClickedStartClock())
              .children(`▶ Démarrer ${fmt(target)} s`)
          : h.button
              .attr('type', 'button')
              .class('secondary')
              .on('click', SessionPlayerMessage.ClickedFinishNow())
              .children('Terminer maintenant')
      ),
    step.logged &&
      exercise !== undefined &&
      h.div.class('player-inputs').children(
        exercise.advice.step_kg !== null && [
          Stepper(h, {
            label: `Charge${exercise.advice.per_hand ? ' par main' : ''} (${EQUIPMENT_LABEL[exercise.advice.equipment]})`,
            value: entry.kg,
            step: exercise.advice.step_kg,
            unit: 'kg',
            onChange: (kg) => SessionPlayerMessage.UpdatedKg({ kg }),
          }),
          step.set === 1 &&
            step.side !== 'right' &&
            h.p.class('note').children(exercise.advice.why),
        ],
        step.reps !== null &&
          Stepper(h, {
            label: 'Répétitions faites',
            value: entry.reps,
            step: 1,
            unit: 'reps',
            onChange: (reps) => SessionPlayerMessage.UpdatedReps({ reps }),
          }),
        h.div
          .class('effort')
          .attrs({ role: 'group', 'aria-label': 'Ressenti de la série' })
          .children(
            Arr.map(EFFORTS, (effort) =>
              h.button
                .key(effort)
                .attrs({ type: 'button', 'aria-pressed': `${entry.effort === effort}` })
                .class('secondary')
                .on('click', SessionPlayerMessage.ClickedEffort({ effort }))
                .children(EFFORT_LABEL[effort])
            )
          ),
        exercise.advice.last !== null &&
          h.p.class('note', 'muted').children(`Dernière fois : ${exercise.advice.last.summary}`),
        exercise.advice.step_kg !== null &&
          exercise.advice.equipment === 'machine' &&
          MachineNote(h, { key: exercise.id, props: { exercise } })
      ),
    h.div.class('row', 'player-actions').children(
      !timed &&
        h.button
          .attr('type', 'button')
          .class('primary')
          .on('click', SessionPlayerMessage.ClickedDone())
          .children(step.logged ? 'Série faite' : 'Fait'),
      h.button
        .attr('type', 'button')
        .class('secondary')
        .on('click', SessionPlayerMessage.ClickedSkip())
        .children('Passer'),
      run.index > 0 &&
        h.button
          .attr('type', 'button')
          .class('secondary')
          .on('click', SessionPlayerMessage.ClickedBack())
          .children('◀ Précédent')
    ),
    exercise !== undefined &&
      h.details
        .class('player-more')
        .children(
          h.summary('Plus facile, plus dur, muscles'),
          h.p.class('note').children(h.strong('Plus facile :'), ` ${exercise.regression}`),
          exercise.harder !== null &&
            h.p.class('note').children(h.strong('Plus dur :'), ` ${exercise.harder}`),
          h.p.class('note').children(h.strong('Muscles :'), ` ${exercise.muscles}`)
        )
  )
})

const SessionPlayerNoDeps = Def.make({
  init: ($) =>
    $.set({
      run: fresh($.props.session),
      restored: false,
      sound: true,
      saving: 'idle',
      error: null,
      now: 0,
      sounded: '',
    }).run(RestorePlayer.make()),
  update: ($, message) => {
    const { session } = $.props
    const { run } = $.model
    // The run moved: kept in this browser too, until it is in the logbook
    const moved = (next: Run, now = $.model.now) =>
      $.model.restored && $.model.saving !== 'saved'
        ? $.evolve({ run: next, now }).run(KeepRun.make({ value: kept(next) }))
        : $.evolve({ run: next, now })
    const forgotten = () =>
      $.evolve({ run: fresh(session), saving: 'idle', error: null }).run(
        KeepRun.make({ value: null })
      )
    return SessionPlayerMessage.match(message, {
      CompletedRestorePlayer: ({ stored, sound, now }) =>
        $.evolve({ run: restored(stored, session), restored: true, sound, now }),
      CompletedReadClock: ({ tap, now }) => {
        const current = currentOf(session, run)
        switch (tap) {
          case 'start': {
            return moved(begin(session, run, now), now)
          }
          case 'startClock': {
            return moved(startClock(run, now), now)
          }
          case 'finishNow': {
            return current === undefined
              ? $.model
              : moved(
                  finish(
                    session,
                    run,
                    { ...current.entry, seconds: Math.round(elapsedOf(run, now)) },
                    now
                  ),
                  now
                )
          }
          case 'done': {
            return current === undefined
              ? $.model
              : moved(finish(session, run, current.entry, now), now)
          }
          case 'addRest': {
            return moved(addRest(run, now), now)
          }
          case 'skipRest': {
            return moved(advance(session, run, now), now)
          }
          case 'end': {
            return moved(end(run), now)
          }
          case 'save': {
            const sets = loggedSets(session, run.entries)
            const note = Str.trim(run.note)
            return run.started === null || sets.length === 0 || $.model.saving === 'saving'
              ? $.evolve({ now })
              : $.evolve({ saving: 'saving', error: null, now }).run(
                  SaveSession.make({
                    time: run.started,
                    finished: instantOf(Math.max(now, Date.parse(run.started))),
                    source: session.source,
                    session: session.session,
                    title: session.title,
                    variant: session.variant,
                    sets,
                    ...(note === '' ? {} : { note: Str.slice(note, 0, 500) }),
                  }).pipe(
                    Command.match({
                      onSuccess: () => SessionPlayerMessage.SucceededSaveSession(),
                      onFailure: (error) =>
                        SessionPlayerMessage.FailedSaveSession({ reason: error.message }),
                    })
                  )
                )
          }
        }
      },
      Ticked: ({ now }) => {
        const ticked = tick(session, run, now)
        const ping =
          ticked.ping !== null && ticked.ping.what !== $.model.sounded ? ticked.ping : null
        const beep = ping !== null && $.model.sound ? ping : null
        return $.evolve({
          run: ticked.run,
          now,
          sounded: ping === null ? $.model.sounded : ping.what,
        }).run(
          ...(beep === null && ticked.buzz === null
            ? []
            : [Signal.make({ beep, buzz: ticked.buzz })]),
          ...(ticked.run !== run && $.model.restored
            ? [KeepRun.make({ value: kept(ticked.run) })]
            : [])
        )
      },
      ClickedStart: () => $.run(UnlockSound.make(), ReadClock.make({ tap: 'start' })),
      ClickedStartClock: () => $.run(ReadClock.make({ tap: 'startClock' })),
      ClickedFinishNow: () => $.run(ReadClock.make({ tap: 'finishNow' })),
      ClickedDone: () => $.run(ReadClock.make({ tap: 'done' })),
      ClickedAddRest: () => $.run(ReadClock.make({ tap: 'addRest' })),
      ClickedSkipRest: () => $.run(ReadClock.make({ tap: 'skipRest' })),
      ClickedEnd: () => $.run(ReadClock.make({ tap: 'end' })),
      ClickedSave: () => $.run(ReadClock.make({ tap: 'save' })),
      ClickedSkip: () => moved(skip(session, run)),
      ClickedBack: () => moved(back(run)),
      ClickedResume: () => moved(resume(run)),
      // A session begun and not in the logbook is asked about before it goes
      ClickedRestart: () =>
        run.started !== null && $.model.saving !== 'saved'
          ? $.run(ConfirmRestart.make())
          : forgotten(),
      CompletedConfirmRestart: ({ confirmed }) => (confirmed ? forgotten() : $.model),
      ClickedSound: () =>
        $.evolve({ sound: !$.model.sound }).run(KeepSound.make({ on: !$.model.sound })),
      UpdatedKg: ({ kg }) => moved(edit(session, run, { kg })),
      UpdatedReps: ({ reps }) =>
        moved(edit(session, run, { reps: reps === null ? null : Math.round(reps) })),
      // A second tap on the same one takes it back
      ClickedEffort: ({ effort }) =>
        moved(
          edit(session, run, {
            effort: currentOf(session, run)?.entry.effort === effort ? null : effort,
          })
        ),
      UpdatedNote: ({ note }) => moved({ ...run, note }),
      SucceededSaveSession: () => $.evolve({ saving: 'saved' }).run(KeepRun.make({ value: null })),
      FailedSaveSession: ({ reason }) => $.evolve({ saving: 'failed', error: reason }),
    })
  },
  subscriptions: ({ model }) => {
    const live = model.run.phase === 'work' || model.run.phase === 'rest'
    return [live && Subscription.make('tick', ticks), live && Subscription.make('awake', awake)]
  },
  view: (h, model) => {
    const { session } = h.props
    const { run } = model
    const current = currentOf(session, run)
    if (run.phase === 'overview' || current === undefined) {
      return Overview(h, session)
    }
    if (run.phase === 'done') {
      return Summary(h, model)
    }
    const steps = session.steps.length
    const started = startedMs(run)
    return h.div.class('player').children(
      h.div.class('player-bar').children(
        h.div
          .class('player-progress')
          .attr('aria-hidden', 'true')
          .children(h.i.style({ width: `${Math.round((run.index / steps) * 100)}%` })),
        h.span
          .class('note')
          .children(
            `${run.index + 1} / ${steps}${started === null ? '' : ` · ${duration(Math.max(0, model.now - started) / 1000)}`}`
          ),
        h.span.class('player-tools').children(
          h.button
            .attrs({ type: 'button', 'aria-pressed': `${model.sound}` })
            .class('link')
            .on('click', SessionPlayerMessage.ClickedSound())
            .children(model.sound ? 'Son activé' : 'Son coupé'),
          h.button
            .attr('type', 'button')
            .class('link')
            .on('click', SessionPlayerMessage.ClickedEnd())
            .children('Finir la séance')
        )
      ),
      run.phase === 'rest' ? Rest(h, model) : Work(h, model, current),
      h.p
        .class('note', 'muted')
        .children(
          h.button
            .attr('type', 'button')
            .class('link')
            .on('click', SessionPlayerMessage.ClickedRestart())
            .children('Recommencer la séance')
        )
    )
  },
})

export const SessionPlayer = SessionPlayerNoDeps.pipe(Component.provide(SaveSession.layer))
