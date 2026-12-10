import { Array as Arr, Option } from 'effect'
import type { Html } from 'effect/ui/html'

import { daysBetween } from '../../days.ts'
import { dayLabel, fmt, numericDay } from '../../format.ts'
import type { Classified } from '../../nutrition/day-type.ts'
import type { NutritionView } from '../../nutrition/nutrition.ts'
import type { Phase } from '../../nutrition/plan.ts'

import { DAY_LABEL, kg, statusText } from './words.ts'

// The page's first row: today's target from the day's type, the weight trend against the plan,
// the phase

const FROM_LABEL: Record<Classified['from'], string> = {
  done: 'd’après ta séance du jour',
  planned: 'd’après la séance prévue',
  nothing: 'rien au calendrier',
}

export const TargetCard = <M>(h: Html.H<M>, view: NutritionView) => {
  const { day, target } = view
  const carbs = target.run_carbs_g_per_h
  return h.div
    .class('card tile')
    .children(
      h.div.class('label').children(`Cible du jour · ${DAY_LABEL[day.type]}`),
      h.div.class('value').children(fmt(target.kcal), h.small('kcal')),
      h.p
        .class('note')
        .children(
          `${fmt(target.protein_g)} g de protéines${
            carbs === null
              ? ''
              : ` · pendant la sortie : ${fmt(carbs.min)} à ${fmt(carbs.max)} g de glucides par heure`
          }`
        ),
      h.p.class('note muted').children(`${FROM_LABEL[day.from]} : ${day.reason}`)
    )
}

export const TrendCard = <M>(h: Html.H<M>, view: NutritionView) => {
  const { trend, latest } = view
  const status = statusText(view.status, view.plan)
  return h.div
    .class('card tile')
    .children(
      h.div.class('label').children('Tendance du poids'),
      h.div
        .class('value')
        .children(
          trend.kind === 'measured'
            ? [
                `${trend.kg_per_week > 0 ? '+' : ''}${fmt(trend.kg_per_week, 2)}`,
                h.small('kg / sem.'),
              ]
            : '–'
        ),
      h.span.class('status', status.tone).children(status.label),
      h.p.class('note').children(status.advice),
      h.p
        .class('note muted')
        .children(
          `Pente de la moyenne sur 7 jours du ${numericDay(trend.from)} au ${numericDay(trend.to)} · ${trend.weigh_ins} pesée${trend.weigh_ins > 1 ? 's' : ''}`
        ),
      h.p
        .class('note muted')
        .children(
          latest === null
            ? 'Aucune pesée.'
            : `Dernière pesée : ${kg(latest.weight_kg)} le ${dayLabel(latest.day)}${latest.body_fat_pct === null ? '' : ` · ${fmt(latest.body_fat_pct, 1)} % de graisse`}${latest.muscle_mass_kg === null ? '' : ` · ${kg(latest.muscle_mass_kg)} de muscle`}`
        )
    )
}

const PHASE_LABEL: Record<Phase['kind'], string> = { deficit: 'Déficit', maintenance: 'Maintien' }

const phaseLine = (phase: Phase) =>
  `${PHASE_LABEL[phase.kind]} du ${numericDay(phase.from)} au ${numericDay(phase.to)}${phase.label === undefined ? '' : ` (${phase.label})`}`

export const PhaseCard = <M>(h: Html.H<M>, view: NutritionView) => {
  const { phase, plan, today } = view
  const next = Option.getOrUndefined(
    Arr.findFirst(plan.phases, (candidate) => candidate.from > today)
  )
  const left = phase === null ? null : daysBetween(today, phase.to) + 1
  return h.div
    .class('card tile')
    .children(
      h.div.class('label').children('Phase'),
      h.div.class('value').children(phase === null ? 'Hors plan' : PHASE_LABEL[phase.kind]),
      phase !== null &&
        h.p
          .class('note')
          .children(
            `Jusqu’au ${numericDay(phase.to)}${phase.label === undefined ? '' : ` · ${phase.label}`} · encore ${left} jour${left === 1 ? '' : 's'}`
          ),
      h.p
        .class('note')
        .children(
          `Poids visé : environ ${kg(plan.target_kg, 0)} · perte visée en déficit ${fmt(plan.loss_kg_per_week.min, 2)} à ${fmt(plan.loss_kg_per_week.max, 2)} kg / semaine`
        ),
      next !== undefined && h.p.class('note muted').children(`Ensuite : ${phaseLine(next)}`),
      h.p.class('note muted').children(`Plan convenu le ${numericDay(plan.agreed)} avec le coach.`)
    )
}
