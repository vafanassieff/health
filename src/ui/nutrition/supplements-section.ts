import { Array as Arr, String as Str } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt, numericDay, plural } from '../../format.ts'
import type { Moment, NutrientTotal, SupplementDay } from '../../nutrition/supplements.ts'

// Today's supplements by moment, each one's rhythm, and every nutrient's daily average against
// its upper limit

const MOMENT_LABEL: Record<Moment, string> = {
  breakfast: 'Petit-déjeuner',
  lunch: 'Déjeuner',
  dinner: 'Dîner',
  bedtime: 'Coucher',
  run: 'Avec la course',
}

const NUTRIENT_LABEL: Record<string, string> = {
  magnesium: 'Magnésium',
  vitamin_d: 'Vitamine D',
  vitamin_k2: 'Vitamine K2',
  vitamin_b6: 'Vitamine B6',
  zinc: 'Zinc',
  taurine: 'Taurine',
  ashwagandha: 'Ashwagandha',
  withanolides: 'Withanolides',
}

// A nutrient's French name, or its slug in words
const nutrientName = (slug: string) => NUTRIENT_LABEL[slug] ?? Str.replaceAll(slug, '_', ' ')

// A supplement's rhythm when it is not a daily dose already listed by moment; null for those
const rhythmLine = (item: SupplementDay['items'][number]): string | null => {
  const { schedule, every_days: every } = item
  const each = every > 1 ? `tous les ${every} jours` : 'tous les jours'
  const next = (day: string | null) =>
    day === null ? 'plus de prise avant l’arrêt' : `prochaine le ${numericDay(day)}`
  switch (schedule.kind) {
    case 'upcoming': {
      return `commence le ${numericDay(schedule.next)}, puis ${each}`
    }
    case 'off': {
      return `pas aujourd’hui (${each}) · ${next(schedule.next)}`
    }
    case 'dose': {
      return every > 1 ? `à prendre aujourd’hui (${each}) · ${next(schedule.next)}` : null
    }
  }
}

const SCOPE_LABEL = { supplements: 'compléments seuls', total: 'aliments compris' } as const

const amount = (value: number, unit: string, digits = 0) => `${fmt(value, digits)}\u00A0${unit}`

// The limit cell: the status as words, never as a colour alone
const LimitCell = <M>(h: Html.H<M>, total: NutrientTotal) =>
  total.status === 'no-limit'
    ? h.span.class('muted').children('pas de limite')
    : [
        h.span
          .class('status', total.status === 'over' ? 'bad' : 'good')
          .children(total.status === 'over' ? 'Au-dessus' : 'Sous la limite'),
        ' ',
        h.span
          .class('muted')
          .children(
            `${amount(total.limit.amount, total.limit.unit)} · ${SCOPE_LABEL[total.limit.scope]}`
          ),
      ]

export const SupplementsSection = <M>(h: Html.H<M>, day: SupplementDay) => {
  // Keyed by position: two entries may share a name (a product paused, then resumed)
  const rhythms = Arr.flatMap(day.items, (item, index) => {
    const line = rhythmLine(item)
    return line === null ? [] : [{ key: index, name: item.name, line }]
  })
  const { from, nutrients } = day.totals
  const over = Arr.flatMap(nutrients, (total) => (total.status === 'over' ? [total] : []))
  const cautions = Arr.filter(nutrients, (total) => total.caution !== null)
  return h.section(
    h.h2('Compléments'),
    h.p
      .class('sub')
      .children(
        'Ce qu’il y a à prendre aujourd’hui, et chaque nutriment en moyenne par jour contre sa limite haute'
      ),
    day.items.length === 0
      ? h.div
          .class('card')
          .children(
            h.p
              .class('note')
              .children('Aucun complément enregistré : le coach les ajoute avec set_supplements.')
          )
      : h.div.class('grid cols-2').children(
          h.div.class('card').children(
            h.h2('Aujourd’hui'),
            day.moments.length === 0
              ? h.p.class('note').children('Rien à prendre aujourd’hui.')
              : h.dl.class('moments').children(
                  Arr.map(day.moments, ({ moment, take }) =>
                    h.div.key(moment).children(
                      h.dt(MOMENT_LABEL[moment]),
                      Arr.map(take, (intake) =>
                        h.dd(
                          `${intake.name} `,
                          h.span.class('muted').children(`(${intake.brand})`),
                          ` · ${plural(intake.units, intake.unit_name)}`
                        )
                      )
                    )
                  )
                ),
            Arr.map(rhythms, ({ key, name, line }) =>
              h.p.key(`rhythm ${key}`).class('note').children(h.b(name), ` : ${line}`)
            )
          ),
          h.div.class('card').children(
            h.h2('Par jour, en moyenne'),
            h.p
              .class('sub')
              .children(
                from > day.today
                  ? `À partir du ${numericDay(from)}, quand tous auront commencé`
                  : 'Les compléments en cours'
              ),
            h.div
              .class('table-wrap')
              .children(
                h.table(
                  h.thead(
                    h.tr(
                      h.th('Nutriment'),
                      h.th.class('num').children('Par jour'),
                      h.th('Limite haute')
                    )
                  ),
                  h.tbody(
                    Arr.map(nutrients, (total) =>
                      h.tr
                        .key(total.nutrient)
                        .children(
                          h.td(nutrientName(total.nutrient)),
                          h.td.class('num').children(amount(total.per_day, total.unit, 2)),
                          h.td(LimitCell(h, total))
                        )
                    )
                  )
                )
              ),
            // One list of siblings: a nutrient over its limit may carry a caution too
            Arr.map(over, (total) =>
              h.p
                .key(`over ${total.nutrient}`)
                .class('note')
                .children(
                  h.b(nutrientName(total.nutrient)),
                  ` : ${amount(total.per_day, total.unit, 2)} par jour, au-dessus des ${amount(total.limit.amount, total.limit.unit)} (${total.limit.source}) : le risque est ${total.limit.risk}.`
                )
            ),
            Arr.map(cautions, (total) =>
              h.p
                .key(`caution ${total.nutrient}`)
                .class('note')
                .children(h.b(nutrientName(total.nutrient)), ` : ${total.caution}`)
            ),
            h.p
              .class('note muted')
              .children(
                'Limites hautes de l’EFSA pour un adulte ; « aliments compris » : la limite vaut pour tout ce que tu manges, les compléments n’en sont qu’une part.'
              )
          )
        )
  )
}
