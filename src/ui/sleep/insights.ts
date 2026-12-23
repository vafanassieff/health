import { Array as Arr, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { INSIGHT_MIN_DAYS, MIN_NIGHTS, TAG_BEFORE_DAYS } from '../../api/periods.ts'
import { clock, fmt, hours, numericDay } from '../../format.ts'
import type {
  BedtimeBucket,
  Bucket,
  Dinner,
  Measured,
  Plan,
  Regularity,
  SleepInsights,
  Spread,
  TaggedNight,
  Tags,
} from '../../sleep-insights.ts'
import type { SleepView } from '../../stats.ts'
import { StackedColumns } from '../charts/stacked-columns.ts'
import { AppRoute } from '../routes.ts'

import { MealCard } from './meal-card.ts'

// What the nights say, the sleep part's (see features.ts): on the sleep page, tonight's advice (the
// window, tonight, the meal card); on /analyses, what it rests on (recovery by bedtime and by
// duration, regularity, the nights by the day before's training load and by the gap from dinner to
// sleep) and the tagged nights

// A mean ± its 95 % interval, or a dash under 5 nights
const MeasuredCell = <M>(h: Html.H<M>, value: Measured) =>
  value.kind === 'few'
    ? h.td.class('num muted').children('–')
    : h.td
        .class('num')
        .style({ whiteSpace: 'nowrap' })
        .children(
          `${fmt(value.mean, 1)} `,
          h.small.class('muted').children(`± ${fmt(value.ci95, 1)}`)
        )

// Each bucket's nights and recovery, a dash where there are under 5 nights
const BucketTable = <M>(
  h: Html.H<M>,
  options: {
    readonly rows: ReadonlyArray<Bucket>
    readonly label: string
    // The row to flag (the plateau), by its label
    readonly mark?: string | undefined
    // The first column's name
    readonly head?: string
  }
) =>
  h.div
    .class('table-wrap')
    .children(
      h.table
        .attr('aria-label', options.label)
        .children(
          h.thead(
            h.tr(
              h.th(options.head ?? 'Tranche'),
              h.th.class('num').children('Nuits'),
              h.th.class('num').children('Score'),
              h.th.class('num').children('HRV'),
              h.th.class('num').children('FC repos'),
              h.th.class('num').children('Body Battery'),
              h.th.class('num').children('Disponibilité')
            )
          ),
          h.tbody(
            Arr.map(options.rows, (row) =>
              h.tr
                .key(row.label)
                .children(
                  h.td(row.label, row.label === options.mark && h.b(' · plateau')),
                  h.td
                    .class('num')
                    .children(
                      String(row.nights),
                      row.nights > 0 &&
                        row.recovery.score.kind === 'few' &&
                        h.small.class('muted').children(' trop peu')
                    ),
                  MeasuredCell(h, row.recovery.score),
                  MeasuredCell(h, row.recovery.hrv),
                  MeasuredCell(h, row.recovery.resting_hr),
                  MeasuredCell(h, row.recovery.body_battery),
                  MeasuredCell(h, row.recovery.readiness)
                )
            )
          )
        )
    )

// The window, big, and why
const WindowCard = <M>(h: Html.H<M>, plan: Plan) => {
  if (plan.kind === 'too-few') {
    return h.p.class('note muted').children(plan.reason)
  }
  const { window } = plan
  return [
    h.div.class('label').children('Fenêtre conseillée'),
    h.div
      .class('hero')
      .children(
        h.span(`${clock(window.bed_min)} `, h.small('endormi')),
        ' ',
        h.span(`${clock(window.wake_min)} `, h.small('levé'))
      ),
    h.p.class('note').children(window.sentence),
  ]
}

// Signed: a deficit, or a surplus after a minus sign
const signedHours = (seconds: number) => (seconds < 0 ? `−${hours(-seconds)}` : hours(seconds))

// Tonight's bedtime, the week's debt and the sleep aimed for
const TonightFacts = <M>(h: Html.H<M>, plan: Plan) => {
  if (plan.kind === 'too-few') {
    return null
  }
  const { tonight, debt } = plan
  return [
    h.div
      .class('facts')
      .children(
        h.div(
          h.div.class('label').children('Ce soir, endormi à'),
          h.div
            .class('value')
            .children(
              clock(tonight.bed_min),
              tonight.earlier_min > 0 && h.small(`${tonight.earlier_min} min plus tôt`)
            )
        ),
        h.div(
          h.div.class('label').children('Dette, 7 dernières nuits'),
          h.div
            .class('value')
            .children(signedHours(debt.debt_s), h.small(`sur ${debt.nights} nuits`))
        ),
        h.div(
          h.div.class('label').children('Sommeil visé'),
          h.div.class('value').children(hours(debt.target_s))
        )
      ),
    h.p.class('note').children(tonight.sentence),
  ]
}

// "± 42 min", or how many nights there are under 5
const spreadText = (spread: Spread) =>
  spread.kind === 'few' ? `${spread.nights} nuits, trop peu` : `± ${spread.minutes} min`

// The spreads, the weekend's shift and each evening of the week
const RegularityTiles = <M>(h: Html.H<M>, regularity: Regularity) => {
  const jetlag = regularity.social_jetlag
  return [
    h.div
      .class('grid cols-3')
      .children(
        h.div
          .class('card tile')
          .children(
            h.div.class('label').children("Heure d'endormissement"),
            h.div.class('value').children(spreadText(regularity.bed_sd)),
            h.div.class('delta').children(`écart type sur ${regularity.bed_sd.nights} nuits`)
          ),
        h.div
          .class('card tile')
          .children(
            h.div.class('label').children('Heure de réveil'),
            h.div.class('value').children(spreadText(regularity.wake_sd)),
            h.div.class('delta').children(`écart type sur ${regularity.wake_sd.nights} nuits`)
          ),
        h.div
          .class('card tile')
          .children(
            h.div.class('label').children('Décalage du week-end'),
            h.div
              .class('value')
              .children(
                jetlag.kind === 'few'
                  ? '–'
                  : `${jetlag.minutes < 0 ? '−' : '+'}${hours(Math.abs(jetlag.minutes) * 60)}`
              ),
            h.div
              .class('delta')
              .children(
                jetlag.kind === 'few'
                  ? `trop peu de nuits (${jetlag.weekend} vendredis et samedis, ${jetlag.weekday} autres)`
                  : `milieu de nuit des vendredis et samedis (${jetlag.weekend}) contre les autres (${jetlag.weekday})`
              )
          )
      ),
    h.div
      .class('card')
      .style({ marginTop: '14px' })
      .children(
        h.div
          .class('table-wrap')
          .children(
            h.table
              .attr('aria-label', 'Nuits par soir de la semaine')
              .children(
                h.thead(
                  h.tr(
                    h.th('Nuit du'),
                    h.th.class('num').children('Nuits'),
                    h.th.class('num').children('Endormi (médiane)'),
                    h.th.class('num').children('Score')
                  )
                ),
                h.tbody(
                  Arr.map(regularity.weekdays, (row) =>
                    h.tr
                      .key(String(row.evening))
                      .children(
                        h.td(row.label),
                        h.td.class('num').children(String(row.nights)),
                        h.td.class('num').children(row.bed_min === null ? '–' : clock(row.bed_min)),
                        MeasuredCell(h, row.score)
                      )
                  )
                )
              )
          )
      ),
  ]
}

const TAG_LABEL = { supplements: 'compléments', alcohol: 'alcool' } as const

// A tagged night's words: the supplements begun that day, then the note
const taggedText = (tagged: TaggedNight) =>
  pipe(
    [
      tagged.started.length > 0 ? `début : ${Arr.join(tagged.started, ', ')}` : null,
      tagged.source === 'journal' ? tagged.text : null,
    ],
    Arr.filter((part) => part !== null),
    Arr.join(' · ')
  )

// The tagged notes and the supplements' first days beside their night, and the supplements' before
// and after
const TaggedNights = <M>(h: Html.H<M>, tags: Tags) => {
  const since = tags.supplements
  return [
    tags.nights.length === 0
      ? h.p
          .class('note muted')
          .children(
            "Aucune note de compléments ou d'alcool, aucun complément commencé. Dis-le à Claude (« deux verres de vin hier soir ») : chaque note vient ici, à côté de la nuit qui la suit."
          )
      : h.div.class('table-wrap').children(
          h.table.attr('aria-label', 'Nuits notées : journal et compléments').children(
            h.thead(
              h.tr(
                h.th('Nuit du'),
                h.th('Note'),
                h.th.class('num').children('Score'),
                h.th.class('num').children('HRV'),
                h.th.class('num').children('FC repos')
              )
            ),
            h.tbody(
              Arr.map(tags.nights, (tagged) =>
                h.tr.key(tagged.source === 'journal' ? tagged.time : tagged.day).children(
                  h.td(numericDay(tagged.night)),
                  h.td(
                    h.b(
                      pipe(
                        tagged.tags,
                        Arr.map((tag) => TAG_LABEL[tag]),
                        Arr.join(', ')
                      )
                    ),
                    ` · ${taggedText(tagged)}`
                  ),
                  h.td.class('num').children(fmt(tagged.sleep_score)),
                  h.td.class('num').children(fmt(tagged.hrv)),
                  h.td.class('num').children(fmt(tagged.resting_hr))
                )
              )
            )
          )
        ),
    since !== null &&
      (since.kind === 'too-few'
        ? h.p
            .class('note')
            .children(
              `Compléments depuis la nuit du ${numericDay(since.first_night)} : pas encore assez de nuits (${since.after} / ${since.needed} après, ${since.before} / ${since.needed} avant).`
            )
        : h.div.class('table-wrap').children(
            h.table
              .attr(
                'aria-label',
                `Compléments : les nuits depuis le ${numericDay(since.first_night)} contre les ${TAG_BEFORE_DAYS} jours d'avant`
              )
              .children(
                h.thead(
                  h.tr(
                    h.th('Compléments'),
                    h.th.class('num').children('Nuits'),
                    h.th.class('num').children('Score'),
                    h.th.class('num').children('HRV'),
                    h.th.class('num').children('FC repos')
                  )
                ),
                h.tbody(
                  Arr.map(
                    [
                      [`${TAG_BEFORE_DAYS} jours avant`, since.before],
                      [`depuis le ${numericDay(since.first_night)}`, since.after],
                    ] as const,
                    ([label, side]) =>
                      h.tr
                        .key(label)
                        .children(
                          h.td(label),
                          h.td.class('num').children(String(side.nights)),
                          MeasuredCell(h, side.score),
                          MeasuredCell(h, side.hrv),
                          MeasuredCell(h, side.resting_hr)
                        )
                  )
                )
              )
          )),
  ]
}

// The nights by the gap from their dinner to sleep, once a dinner is logged
const DinnerGap = <M>(h: Html.H<M>, dinner: Dinner) =>
  dinner.nights.length === 0
    ? h.p
        .class('note muted')
        .children(
          "Aucun dîner noté sur la période : « J'ai dîné » (ou un mot à Claude) les met ici, chacun à côté de la nuit qui le suit."
        )
    : BucketTable(h, {
        rows: dinner.gap,
        label: 'Récupération selon le temps entre le dîner et le sommeil',
      })

// The chart's summary for its label: each measured bucket's score and n, and the buckets with too
// few nights
const bedtimeSummary = (buckets: ReadonlyArray<BedtimeBucket>) => {
  const measured = Arr.flatMap(buckets, (bucket) =>
    bucket.recovery.score.kind === 'measured'
      ? [`${bucket.label} ${fmt(bucket.recovery.score.mean, 1)} (${bucket.nights} nuits)`]
      : []
  )
  const few = Arr.filter(buckets, (b) => b.nights > 0 && b.recovery.score.kind === 'few')
  const scores = Arr.join(measured, ', ')
  return `Score de sommeil moyen selon l'heure d'endormissement : ${scores === '' ? `aucune tranche de ${MIN_NIGHTS} nuits` : scores}${
    few.length === 0
      ? ''
      : ` ; trop peu de nuits ${pipe(
          few,
          Arr.map((b) => b.label),
          Arr.join(', ')
        )}`
  }`
}

// Tonight's advice, the sleep page's: the window, tonight's bedtime and debt, then the meal card;
// each keyed, as they come and go between the page's own. What they rest on is on /analyses.
export const Insights = <M>(
  h: Html.H<M>,
  options: {
    readonly insights: SleepInsights
    // The period asked is shorter than what the analysis reads
    readonly floored: boolean
    readonly today: string
    readonly meals: SleepView['meals']
  }
) => {
  const { insights, floored, today, meals } = options
  return [
    h.section
      .key('analysis')
      .class('card')
      .children(
        h.h2('Conseils'),
        h.p
          .class('sub')
          .children(
            `Sur les ${insights.nights} nuits mesurées depuis le ${numericDay(insights.from)}${floored ? ` (l'analyse lit ${INSIGHT_MIN_DAYS} jours au moins)` : ''} · des associations, pas des causes`
          ),
        WindowCard(h, insights.plan),
        TonightFacts(h, insights.plan),
        h.p
          .class('note')
          .children(
            h.a.attr('href', AppRoute.Analyses.href()).children('Le détail dans Analyses'),
            " : le score selon l'heure et la durée, la régularité, la charge de la veille, le dîner, les nuits notées."
          )
      ),

    MealCard(h, { props: { plan: insights.plan, today, meals } }),
  ]
}

// What the advice rests on, /analyses's: the score by bedtime (a chart and its table) and by
// duration, regularity, the nights by the day before's training load and by the gap from dinner to
// sleep; each keyed
export const Analysis = <M>(h: Html.H<M>, insights: SleepInsights) => {
  const columns = Arr.flatMap(insights.bedtime, (bucket) =>
    bucket.recovery.score.kind === 'measured'
      ? [
          {
            key: bucket.label,
            label: `${bucket.label} · ${bucket.nights} nuits`,
            tick: bucket.label,
            values: [bucket.recovery.score.mean],
          },
        ]
      : []
  )
  const plateau = insights.plan.kind === 'plan' ? insights.plan.window.plateau.label : undefined
  return [
    h.section
      .key('bedtime')
      .class('card')
      .children(
        h.h2("Score selon l'heure d'endormissement"),
        h.p
          .class('sub')
          .children(`Moyenne des tranches de ${MIN_NIGHTS} nuits ou plus · ± l'intervalle à 95 %`),
        columns.length > 0 &&
          StackedColumns(h, {
            key: 'bedtime',
            props: {
              columns,
              series: [{ key: 'score', label: 'Score moyen', color: 'var(--series-1)' }],
              unit: '/ 100',
              title: bedtimeSummary(insights.bedtime),
              height: 180,
            },
          }),
        BucketTable(h, {
          rows: insights.bedtime,
          label: "Récupération selon l'heure d'endormissement",
        })
      ),

    h.section
      .key('duration')
      .class('card')
      .children(
        h.h2('Score selon la durée de sommeil'),
        h.p
          .class('sub')
          .children("Le plateau : au-delà, dormir plus n'est plus associé à un meilleur score"),
        BucketTable(h, {
          rows: insights.duration,
          label: 'Récupération selon la durée de sommeil',
          mark: plateau,
        })
      ),

    h.section
      .key('regularity')
      .children(
        h.h2('Régularité'),
        h.p.class('sub').children('Les vendredis et samedis comptés à part'),
        RegularityTiles(h, insights.regularity)
      ),

    h.section
      .key('load')
      .class('card')
      .children(
        h.h2('Charge de la veille et nuit'),
        h.p
          .class('sub')
          .children(
            'La charge d’entraînement du jour, contre la nuit qui suit · associé à, pas causé par'
          ),
        BucketTable(h, {
          rows: insights.load,
          label: 'Récupération selon la charge d’entraînement de la veille',
          head: 'Charge de la veille',
        })
      ),

    h.section
      .key('dinner')
      .class('card')
      .children(
        h.h2('Dîner et sommeil'),
        h.p
          .class('sub')
          .children(
            "Du dernier dîner noté à l'endormissement (selon Garmin) · associé à, pas causé par"
          ),
        DinnerGap(h, insights.dinner)
      ),
  ]
}

// The nights the journal and the supplements' first days tag, keyed
export const TaggedSection = <M>(h: Html.H<M>, tags: Tags) =>
  h.section
    .key('tagged')
    .class('card')
    .children(
      h.h2('Nuits notées'),
      h.p
        .class('sub')
        .children('Une note du jour J compte pour la nuit qui suit, finie le matin de J+1'),
      TaggedNights(h, tags)
    )
