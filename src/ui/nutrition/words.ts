import { fmt } from '../../format.ts'
import type { NutritionPlan, DayType } from '../../nutrition/plan.ts'
import { MIN_SLOPE_SPAN_DAYS, MIN_SLOPE_WEIGH_INS } from '../../nutrition/trend.ts'
import type { Status, Trend } from '../../nutrition/trend.ts'

// The words the nutrition page's cards share: a weight, a day's type, the status of the trend

export const DAY_LABEL: Record<DayType, string> = {
  rest: 'Jour de repos',
  easy: 'Jour facile',
  quality: 'Jour de qualité',
  long: 'Sortie longue',
}

export const kg = (value: number, digits = 1) => `${fmt(value, digits)} kg`
const perWeek = (value: number) => `${fmt(value, 2)} kg / semaine`

// The status as words too, never as a color alone, with the plan's own thresholds
export const statusText = (
  status: Status,
  plan: NutritionPlan
): { readonly label: string; readonly tone: 'good' | 'wait' | 'bad'; readonly advice: string } => {
  const { min, max } = plan.loss_kg_per_week
  switch (status) {
    case 'on-track': {
      return {
        label: 'Dans la cible',
        tone: 'good',
        advice: `Entre ${fmt(min, 2)} et ${fmt(max, 2)} kg perdus par semaine : continue ainsi.`,
      }
    }
    case 'too-fast': {
      return {
        label: 'Perte trop rapide',
        tone: 'bad',
        advice: `Plus de ${fmt(max, 2)} kg par semaine : tu risques de perdre du muscle et de te blesser (souviens-toi de la tendinite). Mange un peu plus les jours faciles.`,
      }
    }
    case 'slow': {
      return {
        label: 'Plus lent que la cible',
        tone: 'wait',
        advice: `Moins de ${fmt(min, 2)} kg par semaine : ça avance, mais sous la cible.`,
      }
    }
    case 'stalled': {
      return {
        label: 'Stagnation',
        tone: 'wait',
        advice: `Moins de ${fmt(plan.stall_kg_per_week, 2)} kg par semaine après ${plan.stall_after_days} jours de déficit : à revoir avec le coach.`,
      }
    }
    case 'too-few': {
      return {
        label: 'Pas assez de pesées',
        tone: 'wait',
        advice: `Il faut au moins ${MIN_SLOPE_WEIGH_INS} pesées et ${MIN_SLOPE_SPAN_DAYS} jours de moyennes sur 7 jours dans la phase pour une tendance fiable : pèse-toi le matin, plusieurs fois par semaine.`,
      }
    }
    case 'maintenance': {
      return {
        label: 'Maintien',
        tone: 'good',
        advice: 'Phase de maintien : le poids doit rester stable.',
      }
    }
    case 'no-phase': {
      return {
        label: 'Hors plan',
        tone: 'wait',
        advice: 'Aucune phase du plan ne couvre aujourd’hui.',
      }
    }
  }
}

export const trendLine = (trend: Trend) =>
  trend.kind === 'measured'
    ? `${trend.kg_per_week > 0 ? '+' : ''}${perWeek(trend.kg_per_week)}`
    : 'pas assez de pesées'
