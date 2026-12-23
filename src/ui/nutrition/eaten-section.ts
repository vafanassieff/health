import { Array as Arr, String as Str } from 'effect'
import type { Html } from 'effect/ui/html'

import { dayLabel, fmt } from '../../format.ts'
import { MEAL_LABELS } from '../../meals/meal.ts'
import { EATEN_DAYS } from '../../nutrition/eaten.ts'
import type { Eaten, EatenDay, FoodEntry } from '../../nutrition/eaten.ts'
import type { DayTarget } from '../../nutrition/plan.ts'
import { AppRoute } from '../routes.ts'

// What was eaten, from the Yazio diary: today by meal against the target, and the week. Nothing
// logged is a dash, never a zero: it is not nothing eaten.

// An entry's amount: 150 g, 1,5 portion; none for a quick entry
const amountOf = ({ amount, unit }: FoodEntry) => {
  if (amount === null) {
    return null
  }
  return unit === 'portion'
    ? `${fmt(amount, 1)}\u00A0portion${amount < 2 ? '' : 's'}`
    : Str.trim(`${fmt(amount)}\u00A0${unit ?? ''}`)
}

// What is left of the day's kcal, or how far over
const leftOf = (eaten: number, target: number) =>
  eaten <= target ? `reste ${fmt(target - eaten)} kcal` : `${fmt(eaten - target)} kcal au-dessus`

const EntryLine = <M>(h: Html.H<M>, entry: FoodEntry) => {
  const amount = amountOf(entry)
  return h.dd(
    entry.name,
    amount !== null && h.span.class('muted').children(` · ${amount}`),
    ` · ${entry.kcal === null ? '?' : fmt(entry.kcal)} kcal`
  )
}

const TodayCard = <M>(h: Html.H<M>, eaten: Eaten, target: DayTarget) =>
  h.div.class('card tile').children(
    h.h2('Aujourd’hui'),
    h.div
      .class('value')
      .children(eaten.logged ? fmt(eaten.kcal) : '–', h.small(`/ ${fmt(target.kcal)} kcal`)),
    eaten.logged
      ? [
          h.p
            .class('note')
            .children(
              `${leftOf(eaten.kcal, target.kcal)} · protéines ${fmt(eaten.protein_g)} / ${fmt(target.protein_g)} g · glucides ${fmt(eaten.carb_g)} g · lipides ${fmt(eaten.fat_g)} g`
            ),
          h.dl.class('moments').children(
            Arr.map(eaten.meals, ({ meal, kcal, entries }) =>
              h.div.key(meal).children(
                // Beside all of its entries: on two lines, it does not part the first from the next
                h.dt
                  .style({ gridRow: `span ${entries.length}` })
                  .children(`${MEAL_LABELS[meal]} · ${fmt(kcal)}\u00A0kcal`),
                Arr.map(entries, (entry) => EntryLine(h, entry))
              )
            )
          ),
        ]
      : h.p.class('note').children('Rien de noté aujourd’hui.')
  )

const WeekCard = <M>(h: Html.H<M>, days: ReadonlyArray<EatenDay>) =>
  h.div.class('card').children(
    h.h2(`Les ${EATEN_DAYS} derniers jours`),
    h.div.class('table-wrap').children(
      h.table(
        h.thead(
          h.tr(
            h.th('Jour'),
            Arr.map(['kcal', 'Protéines', 'Glucides', 'Lipides'], (title) =>
              h.th.class('num').children(title)
            )
          )
        ),
        h.tbody(
          Arr.map(Arr.reverse(days), (day) =>
            h.tr.key(day.day).children(
              h.td(dayLabel(day.day)),
              h.td.class('num').children(day.logged ? fmt(day.kcal) : '–'),
              Arr.map([day.protein_g, day.carb_g, day.fat_g], (grams) =>
                h.td.class('num').children(day.logged ? `${fmt(grams)} g` : '–')
              )
            )
          )
        )
      )
    ),
    h.p.class('note muted').children('Un jour sans rien de noté (–) n’est pas un jour sans manger.')
  )

export const EatenSection = <M>(
  h: Html.H<M>,
  {
    eaten,
    days,
    target,
  }: {
    readonly eaten: Eaten
    readonly days: ReadonlyArray<EatenDay>
    readonly target: DayTarget
  }
) =>
  h.section(
    h.h2('Mangé'),
    h.p
      .class('sub')
      .children('Ton journal Yazio face à la cible du jour, mis à jour toutes les 30 minutes'),
    Arr.some(days, (day) => day.logged)
      ? h.div.class('grid cols-2').children(TodayCard(h, eaten, target), WeekCard(h, days))
      : h.div
          .class('card')
          .children(
            h.p
              .class('note')
              .children(
                `Rien de noté dans Yazio ces ${EATEN_DAYS} derniers jours. `,
                h.a.attr('href', AppRoute.Garmin.href()).children('Connecte Yazio'),
                ' pour voir ici ce que tu manges.'
              )
          )
  )
