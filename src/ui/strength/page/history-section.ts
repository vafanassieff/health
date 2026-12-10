import { Array as Arr, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { dayLabel, fmt, longDay } from '../../../format.ts'
import type { LastSession, Progression } from '../../../strength/history.ts'
import type { LoggedView, StrengthView } from '../../../strength/strength.ts'
import { LineChart } from '../../charts/line-chart.ts'
import { shortDay } from '../../charts/shared.ts'
import { StackedColumns } from '../../charts/stacked-columns.ts'

import { WATCH_HOW } from './parts.ts'

// The sessions done: a week's count against the target, the last one in full, the logbook, each
// exercise's progression

// What the page holds of a session being removed from the logbook
export interface LogbookState<M> {
  // The session whose removal is under way, by its time
  readonly busy: string | null
  readonly failed: boolean
  readonly onDelete: (time: string) => M | undefined
}

const Logbook = <M>(h: Html.H<M>, logged: ReadonlyArray<LoggedView>, state: LogbookState<M>) =>
  h.div.class('card').children(
    h.h2('Carnet'),
    h.p.class('note').children('Les séances suivies ici, série par série.'),
    h.ul.class('renfo-log').children(
      Arr.map(logged, (session) =>
        h.li.key(session.time).children(
          h.div.class('row').children(
            h.strong(`${dayLabel(session.day)} · ${session.title}`),
            h.span
              .class('muted')
              .children(
                `${fmt(session.minutes)} min${session.volume_kg > 0 ? ` · ${fmt(session.volume_kg)} kg soulevés` : ''}`
              ),
            h.button
              .attr('type', 'button')
              .class('secondary small')
              .on('click', () => state.onDelete(session.time))
              .disabled(state.busy === session.time)
              .attr('aria-label', `Supprimer la séance du ${dayLabel(session.day)}`)
              .children('Supprimer')
          ),
          // A fixed list: an exercise may come back later in the session
          h.ul
            .class('note')
            .children(
              Arr.map(session.exercises, (exercise) =>
                h.li(`${exercise.name} : ${exercise.summary}`)
              )
            )
        )
      )
    ),
    state.failed &&
      h.p
        .class('error')
        .attr('role', 'alert')
        .children('La séance n’a pas été supprimée, réessaie.')
  )

// The measure that best shows an exercise's progress: the estimated 1RM, else the seconds held,
// else the reps
const measureOf = (progression: Progression) => {
  const { points } = progression
  type Point = (typeof points)[number]
  if (Arr.some(points, (point) => point.e1rm_kg !== null)) {
    return { unit: 'kg (1RM estimé)', value: (point: Point) => point.e1rm_kg }
  }
  if (Arr.some(points, (point) => point.seconds > 0)) {
    return { unit: 's tenues', value: (point: Point): number | null => point.seconds }
  }
  return { unit: 'répétitions', value: (point: Point): number | null => point.reps }
}

// A set in words: "10 × 22,5 kg", "30 s"
const setLabel = (set: LastSession['exercises'][number]['sets'][number]) => {
  const label = pipe(
    [
      set.reps === null ? null : `${set.reps}`,
      set.weight_kg === null ? null : `${fmt(set.weight_kg, 1)} kg`,
      set.reps === null && set.duration_s !== null ? `${fmt(set.duration_s)} s` : null,
    ],
    Arr.filter((part) => part !== null),
    Arr.join(' × ')
  )
  return label === '' ? '–' : label
}

const LastCard = <M>(h: Html.H<M>, last: LastSession) =>
  h.div.class('card').children(
    h.h2(`Dernière séance · ${longDay(last.activity.day)}`),
    h.p
      .class('note')
      .children(
        `${last.activity.workout_name ?? last.activity.name ?? 'Renfo'}${
          last.activity.minutes === null ? '' : ` · ${fmt(last.activity.minutes)} min`
        }`
      ),
    h.div.class('table-wrap').children(
      h.table(
        h.thead(
          h.tr(
            h.th.attr('scope', 'col').children('Exercice'),
            h.th.attr('scope', 'col').children('Séries')
          )
        ),
        // A fixed list: an exercise may come back later in the session
        h.tbody(
          Arr.map(last.exercises, (exercise) =>
            h.tr(
              h.td(exercise.name),
              h.td(
                pipe(
                  exercise.sets,
                  Arr.map((set) => setLabel(set)),
                  Arr.join(' · ')
                )
              )
            )
          )
        )
      )
    )
  )

export const HistorySection = <M>(
  h: Html.H<M>,
  options: { readonly view: StrengthView; readonly logbook: LogbookState<M> }
) => {
  const { view } = options
  const { history } = view
  if (history.total === 0 && view.logged.length === 0) {
    return h.section(
      h.h2('Historique'),
      h.div
        .class('card renfo-empty')
        .children(
          h.p.class('hero').children('0'),
          h.p(h.strong('Aucune séance de renfo enregistrée.')),
          h.p
            .class('note')
            .children(
              `${
                view.next === null
                  ? 'Rien de prévu pour l’instant.'
                  : `Prochaine : ${longDay(view.next.day)}, ${view.next.title}.`
              } ${WATCH_HOW} Chaque séance arrive ici (séries, répétitions, charges), avec la progression de chaque exercice et la charge conseillée pour la suivante.`
            )
        )
    )
  }
  return h.section(
    h.h2('Historique'),
    h.div.class('grid cols-2').children(
      h.div.class('card').children(
        StackedColumns(h, {
          key: 'weeks',
          props: {
            columns: Arr.map(history.weeks, (week) => ({
              key: week.week,
              values: [week.sessions],
            })),
            series: [{ key: 'sessions', label: 'Séances', color: 'var(--series-1)' }],
            unit: 'séances',
            digits: 0,
            title: `Séances par semaine, objectif ${history.target}`,
          },
        })
      ),
      history.last !== null && LastCard(h, history.last)
    ),
    view.logged.length > 0 &&
      h.div.class('renfo-progress').children(Logbook(h, view.logged, options.logbook)),
    history.progressions.length > 0 &&
      h.div.class('grid cols-2 renfo-progress').children(
        Arr.map(history.progressions, (progression) => {
          const measure = measureOf(progression)
          return h.div
            .key(progression.key)
            .class('card')
            .children(
              LineChart(h, {
                key: progression.key,
                props: {
                  title: `${progression.name} (${measure.unit})`,
                  color: 'var(--series-2)',
                  dots: progression.points.length < 3,
                  format: { kind: 'number', digits: 1 },
                  points: Arr.map(progression.points, (point) => ({
                    key: String(point.activity_id),
                    label: dayLabel(point.day),
                    tick: shortDay(point.day),
                    value: measure.value(point),
                  })),
                },
              })
            )
        })
      )
  )
}
