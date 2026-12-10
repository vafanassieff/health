import type { Html } from 'effect/ui/html'

import { heatOf } from '../../../journal/history.ts'
import type { StrengthView } from '../../../strength/strength.ts'
import { BodyScene } from '../../body/BodyScene.ts'
import type { CatalogState } from '../../catalog.ts'

import { muscles } from './parts.ts'

// What the week works, on the anatomy model: the muscles of its sessions, the window's pains
// over them, and the same in words beside it

// The model without its skin
const SCENE_LAYERS = ['muscle', 'tendon', 'ligament', 'bone'] as const

export const BodySection = <M>(
  h: Html.H<M>,
  options: { readonly view: StrengthView; readonly catalog: CatalogState }
) => {
  const { view, catalog } = options
  const worked = (role: 'primary' | 'secondary') =>
    view.worked.filter((each) => each.role === role).map((each) => each.structure)
  return h.section(
    h.h2('Ce que la semaine travaille'),
    h.p
      .class('sub')
      .children(
        `Les muscles des séances de la semaine sur le modèle, les douleurs des ${view.program.pain_rule.days} derniers jours par-dessus.`
      ),
    h.div.class('body-layout').children(
      h.div
        .class('body-stage renfo-stage')
        .attr('aria-label', 'Modèle 3D')
        .children(
          catalog.tag === 'ready'
            ? BodyScene(h, {
                props: {
                  catalog: catalog.catalog,
                  layers: SCENE_LAYERS,
                  side: 'both',
                  selected: null,
                  pins: view.pins,
                  heat: Object.fromEntries(
                    heatOf(
                      view.pains.map((pain) => ({ structure: pain.structure, max_pain: pain.pain }))
                    )
                  ),
                  worked: Object.fromEntries(
                    view.worked.map((each) => [each.structure, each.role])
                  ),
                },
                fallback: () =>
                  h.p
                    .class('note body-stage-note')
                    .children('Vue 3D indisponible sur ce navigateur : la liste à côté dit tout.'),
              })
            : h.p
                .class('note body-stage-note')
                .children(
                  catalog.tag === 'loading'
                    ? 'Chargement du modèle…'
                    : 'Modèle anatomique absent : la liste à côté dit tout.'
                )
        ),
      h.div
        .class('card')
        .children(
          h.p
            .class('renfo-legend')
            .children(
              h.i.class('renfo-swatch primary'),
              ' travaillé en principal ',
              h.i.class('renfo-swatch secondary'),
              ' en secondaire ',
              h.i.class('renfo-swatch pain-low'),
              h.i.class('renfo-swatch pain-mid'),
              h.i.class('renfo-swatch pain-high'),
              ' douleur notée (0–3, 4–6, 7–10)'
            ),
          h.h2('En principal'),
          h.p.class('note').children(muscles(worked('primary'), view.labels) || '—'),
          h.h2('En secondaire'),
          h.p.class('note').children(muscles(worked('secondary'), view.labels) || '—')
        )
    )
  )
}
