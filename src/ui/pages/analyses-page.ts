import { Layer, Schema, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { ANALYSIS_PERIODS } from '../../api/periods.ts'
import type { AnalysesView } from '../../api/views.ts'
import { numericDay } from '../../format.ts'
import { SleepComparison } from '../caffeine/sleep-comparison.ts'
import { GetAnalyses } from '../queries/get-analyses.ts'
import { GetSettings } from '../queries/get-settings.ts'
import { AppRoute } from '../routes.ts'
import { Analysis, TaggedSection } from '../sleep/insights.ts'

// What the data say together, in one place: the nights against bedtime, duration, regularity, the
// training load of the day before, dinner, the caffeine left at bedtime and the notes.
// Associations, never causes: under 5 nights a bucket says nothing, every number carries its n.
// The page is the sleep part's (see routes.ts); its café section shows while the caffeine part is
// on too.

const PERIOD_LABEL: Record<(typeof ANALYSIS_PERIODS)[number], string> = {
  90: '90 jours',
  365: '1 an',
  all: 'Tout',
}

const Loaded = <M>(h: Html.H<M>, view: AnalysesView, caffeine: boolean) => [
  ...Analysis(h, view.sleep),
  caffeine && SleepComparison(h, view.caffeine),
  TaggedSection(h, view.sleep.tags),
]

const AnalysesPageNoDeps = Html.component({
  name: 'AnalysesPage',
  props: Schema.Struct({ route: AppRoute.subset(['Analyses']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    analyses: { query: GetAnalyses, args: ({ props }) => ({ days: props.route.search.days }) },
    settings: { query: GetSettings, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Analyses')],
  view: (h) => {
    const { days } = h.props.route.search
    // Off until the settings say so, as the shell's nav
    const caffeine =
      AsyncResult.isSuccess(h.queries.settings) &&
      h.queries.settings.value.features.includes('caffeine')
    const { analyses } = h.queries
    return h.main(
      h.div.class('heading').children(
        h.div(
          h.h1('Analyses'),
          h.p
            .class('sub')
            .children(
              AsyncResult.isSuccess(analyses)
                ? `Sur les ${analyses.value.sleep.nights} nuits mesurées depuis le ${numericDay(analyses.value.sleep.from)} · des associations, jamais des causes`
                : 'Des associations, jamais des causes'
            )
        ),
        h.nav
          .class('periods')
          .attr('aria-label', 'Période')
          .children(
            Arr.map(ANALYSIS_PERIODS, (period) =>
              h.a
                .key(String(period))
                .attr('href', AppRoute.Analyses.href({ search: { days: period } }))
                .class(period === days && 'on')
                .attr('aria-current', period === days ? 'page' : undefined)
                .children(PERIOD_LABEL[period])
            )
          )
      ),
      AsyncResult.match(analyses, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Les analyses ne se chargent pas.'),
        onSuccess: ({ value }) => Loaded(h, value, caffeine),
      })
    )
  },
})

export const AnalysesPage = AnalysesPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetAnalyses.layer, GetSettings.layer))
)
