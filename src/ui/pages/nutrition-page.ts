import { Option, Schema, pipe, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { NUTRITION_SPANS } from '../../api/periods.ts'
import { dayLabel, fmt } from '../../format.ts'
import type { NutritionView } from '../../nutrition/nutrition.ts'
import { LEAN_WINDOW_DAYS } from '../../nutrition/peak.ts'
import { LineChart } from '../charts/line-chart.ts'
import { shortDay } from '../charts/shared.ts'
import { EatenSection } from '../nutrition/eaten-section.ts'
import { IdeasSection } from '../nutrition/ideas-section.ts'
import { LeversCard, PeakCard } from '../nutrition/peak-section.ts'
import { SupplementsSection } from '../nutrition/supplements-section.ts'
import { PhaseCard, TargetCard, TrendCard } from '../nutrition/today-cards.ts'
import { kg, statusText, trendLine } from '../nutrition/words.ts'
import { GetNutrition } from '../queries/get-nutrition.ts'
import { AppRoute } from '../routes.ts'

// Weight and nutrition: today's target from the day's type, the weight trend against the plan
// agreed with the coach and the phase; what was eaten (the Yazio diary) against the target, today
// and the week; a day of meal ideas for the target; today's supplements and
// their nutrients against their upper limits; the weigh-ins with their 7-day mean and the deficit's
// corridor; the peak weight and its levers; then fat and muscle. The plan is
// data/nutrition/plan.json (the MCP's set_nutrition_plan), the supplements
// data/nutrition/supplements.json (set_supplements)

type Span = (typeof NUTRITION_SPANS)[number]

const SPAN_LABEL: Record<Span, string> = { 90: '90 jours', 365: '1 an' }

const ONE_DECIMAL = { kind: 'number', digits: 1 } as const

// The weight chart in words, for the section's label
const summaryOf = (view: NutritionView) => {
  const { latest } = view
  const lastMean = Option.getOrNull(Arr.findLast(view.days, (day) => Option.fromNullOr(day.mean)))
  return pipe(
    [
      `Poids sur ${SPAN_LABEL[view.span]}`,
      latest === null
        ? 'aucune pesée'
        : `dernière pesée ${kg(latest.weight_kg)} le ${dayLabel(latest.day)}`,
      lastMean === null ? null : `moyenne sur 7 jours ${kg(lastMean)}`,
      `tendance : ${trendLine(view.trend)}`,
      `statut : ${statusText(view.status, view.plan).label}`,
    ],
    Arr.filter((part) => part !== null),
    Arr.join(', ')
  )
}

// One measure of the weigh-ins, a point a day
const pointsOf = (
  days: NutritionView['days'],
  pick: (day: NutritionView['days'][number]) => number | null
) =>
  Arr.map(days, (day) => ({
    key: day.day,
    label: dayLabel(day.day),
    tick: shortDay(day.day),
    value: pick(day),
  }))

const Loaded = <M>(h: Html.H<M>, view: NutritionView) => {
  const { days } = view
  const loss = view.plan.loss_kg_per_week
  return [
    h.div
      .class('grid cols-3')
      .children(TargetCard(h, view), TrendCard(h, view), PhaseCard(h, view)),
    EatenSection(h, { eaten: view.eaten, days: view.eaten_days, target: view.target }),
    IdeasSection(h, { ideas: view.ideas, target: view.target, type: view.day.type }),
    SupplementsSection(h, view.supplements),
    h.section
      .class('card')
      .attr('aria-label', summaryOf(view))
      .children(
        h.h2('Poids (kg)'),
        h.p
          .class('sub')
          .children(
            `Chaque pesée (point), la moyenne sur 7 jours (ligne) et, en déficit, le couloir du plan : le poids de départ moins ${fmt(loss.min, 2)} à ${fmt(loss.max, 2)} kg par semaine`
          ),
        LineChart(h, {
          key: 'weight',
          props: {
            points: Arr.map(days, (day) => ({
              key: day.day,
              label: dayLabel(day.day),
              tick: shortDay(day.day),
              value: day.mean,
              reading: day.weight_kg,
              lo: day.lo,
              hi: day.hi,
            })),
            color: 'var(--series-1)',
            format: ONE_DECIMAL,
            title: 'Moyenne sur 7 jours',
            readingLabel: 'Pesée',
            bandLabel: 'Couloir du plan',
            height: 220,
          },
        })
      ),
    h.section(
      h.h2('Poids de forme'),
      h.p
        .class('sub')
        .children(
          `Estimé depuis la masse maigre des pesées Withings des ${LEAN_WINDOW_DAYS} derniers jours, en la gardant ; la cible du plan reste l’étape proche`
        ),
      h.div.class('grid cols-2').children(PeakCard(h, view), LeversCard(h, view.levers))
    ),
    h.section(
      h.h2('Composition'),
      h.p.class('sub').children('Balance Withings, une pesée par jour (la première du matin)'),
      h.div.class('grid cols-2').children(
        h.div.class('card').children(
          h.h2('Masse grasse (%)'),
          LineChart(h, {
            key: 'fat',
            props: {
              points: pointsOf(days, (day) => day.body_fat_pct),
              color: 'var(--series-2)',
              format: ONE_DECIMAL,
              title: 'Masse grasse',
              dots: true,
            },
          })
        ),
        h.div.class('card').children(
          h.h2('Masse musculaire (kg)'),
          LineChart(h, {
            key: 'muscle',
            props: {
              points: pointsOf(days, (day) => day.muscle_mass_kg),
              color: 'var(--series-3)',
              format: ONE_DECIMAL,
              title: 'Masse musculaire',
              dots: true,
            },
          })
        )
      )
    ),
  ]
}

const NutritionPageNoDeps = Html.component({
  name: 'NutritionPage',
  props: Schema.Struct({ route: AppRoute.subset(['Nutrition']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    nutrition: { query: GetNutrition, args: ({ props }) => ({ span: props.route.search.days }) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Poids & nutrition')],
  view: (h) => {
    const span = h.props.route.search.days
    return h.main(
      h.div.class('heading').children(
        h.div(
          h.h1('Poids & nutrition'),
          h.p
            .class('sub')
            .children(
              'La cible du jour selon ta séance, et le poids contre le plan convenu avec le coach'
            )
        ),
        h.nav
          .class('periods')
          .attr('aria-label', 'Période')
          .children(
            Arr.map(NUTRITION_SPANS, (period) =>
              h.a
                .key(String(period))
                .attr('href', AppRoute.Nutrition.href({ search: { days: period } }))
                .attr('aria-current', period === span ? 'page' : undefined)
                .class(period === span && 'on')
                .children(SPAN_LABEL[period])
            )
          )
      ),
      AsyncResult.match(h.queries.nutrition, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () =>
          h.p.attr('role', 'alert').children('Le poids et la nutrition ne se chargent pas.'),
        onSuccess: ({ value }) => Loaded(h, value),
      })
    )
  },
})

export const NutritionPage = NutritionPageNoDeps.pipe(Component.provide(GetNutrition.layer))
