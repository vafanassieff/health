import { Schema, Array as Arr } from 'effect'
import { UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { isShown, searchStructures, structureLabel, structureOf } from '../../anatomy/catalog.ts'
import { CatalogJson } from '../catalog.ts'

import { LayerJson, SideFilterJson } from './body-scene.ts'

// The body map's structures without the 3D view: the shown ones, searched by name, each a button
// that opens its pain form. Its own component: typing a search and hovering the model never
// redraw each other.

// More than the list shows at once: the search narrows it
const SHOWN = 80

const StructureListMessage = UiSchema.TaggedEnum({
  UpdatedSearch: { query: Schema.String },
  ClickedStructure: { id: Schema.String },
})

const StructureListEvents = UiSchema.TaggedEnum({
  Picked: { id: Schema.String },
})

export const StructureList = Html.component({
  name: 'StructureList',
  props: Schema.Struct({
    catalog: CatalogJson,
    layers: Schema.Array(LayerJson),
    side: SideFilterJson,
  }),
  model: Schema.Struct({ query: Schema.String }),
  message: StructureListMessage,
  events: StructureListEvents,
}).make({
  init: () => ({ query: '' }),
  update: {
    UpdatedSearch: (_, { query }) => ({ query }),
    ClickedStructure: ($, { id }) => $.emit(StructureListEvents.Picked({ id })),
  },
  view: (h, model) => {
    const { catalog, side } = h.props
    const layers = new Set(h.props.layers)
    const found = searchStructures(catalog, model.query, (id) => {
      const structure = structureOf(catalog, id)
      return structure !== undefined && isShown(structure, layers, side)
    })
    const many = found.length > 1 ? 's' : ''
    return h.section.class('card').children(
      h.h2('Structures'),
      h.label(
        'Chercher (français ou anglais)',
        h.input
          .attrs({ type: 'search', placeholder: 'vaste externe, IT band, rotule…' })
          .value(model.query)
          .on('input', ({ value }) => StructureListMessage.UpdatedSearch({ query: value }))
      ),
      h.p.class('note').children(`${found.length} structure${many} visible${many}`),
      h.ul.class('body-list body-structures').children(
        Arr.map(found.slice(0, SHOWN), ([id, structure]) =>
          h.li.key(id).children(
            h.button
              .attr('type', 'button')
              .on('click', StructureListMessage.ClickedStructure({ id }))
              .children(
                `${structureLabel(structure.french, structure.side)} `,
                h.span.class('muted').children(`· ${structure.english}`)
              )
          )
        )
      ),
      found.length > SHOWN &&
        h.p.class('note').children('Affine la recherche pour voir les autres.')
    )
  },
})
