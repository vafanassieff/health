import { Array as Arr, String as Str, pipe } from 'effect'
import type { Html } from 'effect/ui/html'

import { fmt } from '../../format.ts'
import { FOODS } from '../../nutrition/ideas.ts'
import type { DayIdeas, Slot } from '../../nutrition/ideas.ts'
import { SNACK_WINDOW_H } from '../../nutrition/levers.ts'
import type { DayTarget, DayType } from '../../nutrition/plan.ts'

import { DAY_LABEL } from './words.ts'

const SLOT_LABEL: Record<Slot, string> = {
  breakfast: 'Petit-déjeuner',
  lunch: 'Déjeuner au bureau',
  snack: `Collation ${SNACK_WINDOW_H.from}–${SNACK_WINDOW_H.to} h`,
  dinner: 'Dîner',
}

// A day of breakfast, lunch, snack and dinner for today's target: each meal's portions, kcal and
// protein, the day's against the target
export const IdeasSection = <M>(
  h: Html.H<M>,
  {
    ideas,
    target,
    type,
  }: { readonly ideas: DayIdeas; readonly target: DayTarget; readonly type: DayType }
) => {
  const aim = `${fmt(target.kcal)} kcal et ${fmt(target.protein_g)} g de protéines`
  const carbs = target.run_carbs_g_per_h
  return h.section(
    h.h2('Idées pour aujourd’hui'),
    h.p
      .class('sub')
      .children(
        `Une journée type pour la cible (${DAY_LABEL[type]}) : sans four, le déjeuner en boîte pour le micro-ondes du bureau ; kcal et protéines d’après la table CIQUAL de l’ANSES`
      ),
    ideas.kind === 'none'
      ? h.div
          .class('card')
          .children(h.p.class('note').children(`Aucune combinaison du catalogue ne tient ${aim}.`))
      : [
          h.div.class('grid cols-2').children(
            Arr.map(ideas.meals, (meal) =>
              h.div
                .key(meal.slot)
                .class('card tile')
                .children(
                  h.div.class('label').children(SLOT_LABEL[meal.slot]),
                  h.h3(meal.name),
                  h.p.class('note').children(
                    pipe(
                      meal.portions,
                      Arr.map(
                        ({ food, g }) => `${fmt(g)}\u00A0g ${Str.toLowerCase(FOODS[food].name)}`
                      ),
                      Arr.join(' · ')
                    )
                  ),
                  h.p
                    .class('note muted')
                    .children(`${fmt(meal.kcal)} kcal · ${fmt(meal.protein_g)} g de protéines`)
                )
            )
          ),
          h.p
            .class('note')
            .children(
              h.b(`Total : ${fmt(ideas.kcal)} kcal · ${fmt(ideas.protein_g)} g de protéines`),
              `, pour ${aim}${
                ideas.scale === 1
                  ? '.'
                  : ` (portions ×\u00A0${fmt(ideas.scale, 2)} par rapport aux recettes).`
              }${
                carbs === null
                  ? ''
                  : ` Hors glucides pendant la sortie (${fmt(carbs.min)} à ${fmt(carbs.max)} g par heure).`
              }`
            ),
        ]
  )
}
