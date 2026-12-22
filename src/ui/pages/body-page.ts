import { Layer, Option, Schema, Array as Arr, pipe, Record as Rec } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import {
  LAYERS,
  PAIN_COLOR_VAR,
  painLevel,
  structureLabel,
  structureOf,
} from '../../anatomy/catalog.ts'
import type { Catalog, Layer as BodyLayer, SideFilter } from '../../anatomy/catalog.ts'
import { BODY_PERIODS } from '../../api/periods.ts'
import type { BodyHistoryView } from '../../api/views.ts'
import { dayLabel } from '../../format.ts'
import { PAIN_KIND_LABEL, PAIN_WHEN_LABEL } from '../../journal/body-terms.ts'
import { heatOf } from '../../journal/history.ts'
import type { BodyPin } from '../../journal/history.ts'
import { BodyPointJson, BodyScene, LayerJson, SideFilterJson } from '../body/body-scene.ts'
import { PainForm } from '../body/pain-form.ts'
import { RevealPanel } from '../body/reveal-panel.ts'
import { StructureList } from '../body/structure-list.ts'
import { catalogState, GetCatalog } from '../catalog.ts'
import { GetBodyHistory } from '../queries/get-body-history.ts'
import { AppRoute } from '../routes.ts'

// The body map: the anatomy model as a hologram, its layers peeled, a pain pinned where it hurts
// and written to the journal (the MCP's body_history reads them back for Claude), the period's
// pains on the model. Every structure and every pain is reachable without the 3D view too.

type Period = (typeof BODY_PERIODS)[number]

const PERIOD_LABEL: Record<Period, string> = { 7: '7 jours', 30: '30 jours', 90: '90 jours' }

const SIDE_FILTERS: ReadonlyArray<readonly [SideFilter, string]> = [
  ['both', 'Les deux'],
  ['right', 'Droit'],
  ['left', 'Gauche'],
]

// What the side column shows above the lists: nothing yet, a pain being placed on a structure
// (with the point clicked on the model, if any), or a pain of the period
const Panel = UiSchema.TaggedEnum({
  None: {},
  Report: { id: Schema.String, point: Schema.NullOr(BodyPointJson) },
  Pin: { time: Schema.String },
})

// oxlint-disable-next-line eslint/no-redeclare -- one name for the schema and its type
const BodyPageMessage = UiSchema.TaggedEnum({
  ToggledLayer: { layer: LayerJson },
  SelectedSide: { side: SideFilterJson },
  HoveredStructure: { id: Schema.NullOr(Schema.String) },
  PickedStructure: { id: Schema.String, point: Schema.NullOr(BodyPointJson) },
  ClickedPin: { time: Schema.String },
  ClosedPanel: {},
  SavedPain: { time: Schema.String },
})
type BodyPageMessage = typeof BodyPageMessage.Type

const BodyPageDef = Html.component({
  name: 'BodyPage',
  props: Schema.Struct({ route: AppRoute.subset(['Body']) }),
  model: Schema.Struct({
    // The layers not peeled
    layers: Schema.Array(LayerJson),
    side: SideFilterJson,
    hovered: Schema.NullOr(Schema.String),
    panel: Panel,
  }),
  message: BodyPageMessage,
  queries: {
    history: { query: GetBodyHistory, args: ({ props }) => ({ days: props.route.search.days }) },
    catalog: { query: GetCatalog, args: () => ({}) },
  },
  // Back finds the pointer off the model
  restore: (model) => ({ ...model, hovered: null }),
})

type H = Html.H<BodyPageMessage>

const where = (pin: BodyPin) => pin.names?.label ?? pin.body.structure

// A form of its own per structure and point clicked
const formKey = (id: string, point: typeof BodyPointJson.Type | null) =>
  `${id}/${
    point === null
      ? ''
      : pipe(
          point,
          Arr.map((coordinate) => String(coordinate)),
          Arr.join(',')
        )
  }`

const PainMark = (h: H, pain: number) =>
  h.span
    .class('status')
    .style({ color: `var(${PAIN_COLOR_VAR[painLevel(pain)]})` })
    .children(`${pain}/10`)

const Controls = (h: H, layers: ReadonlyArray<BodyLayer>, side: SideFilter) =>
  h.section.class('card body-controls').children(
    h.fieldset(
      h.legend.class('body-label').children('Couches'),
      Arr.map(LAYERS, (layer) =>
        h.label
          .key(layer.id)
          .class('body-check')
          .children(
            h.input
              .attr('type', 'checkbox')
              .checked(layers.includes(layer.id))
              .on('change', BodyPageMessage.ToggledLayer({ layer: layer.id })),
            layer.label
          )
      )
    ),
    h.fieldset(
      h.legend.class('body-label').children('Côté'),
      Arr.map(SIDE_FILTERS, ([value, label]) =>
        h.label
          .key(value)
          .class('body-check')
          .children(
            h.input
              .attrs({ type: 'radio', name: 'body-side' })
              .checked(side === value)
              .on('change', BodyPageMessage.SelectedSide({ side: value })),
            label
          )
      )
    )
  )

// A pain of the period, read: keyed by its note, so another pin is brought into view too
const PinNote = (h: H, pin: BodyPin) => {
  const moments = pipe(
    pin.body.when,
    Arr.map((moment) => PAIN_WHEN_LABEL[moment]),
    Arr.join(', ')
  )
  return h.section
    .key(pin.time)
    .class('card body-form')
    .onMount(RevealPanel())
    .children(
      h.div
        .class('body-panel-head')
        .children(
          h.h2(where(pin)),
          h.button
            .attr('type', 'button')
            .class('secondary')
            .on('click', BodyPageMessage.ClosedPanel())
            .children('Fermer')
        ),
      h.p(
        PainMark(h, pin.body.pain),
        ' ',
        PAIN_KIND_LABEL[pin.body.kind],
        moments === '' ? '' : `, ${moments}`
      ),
      h.p
        .class('note')
        .children(
          dayLabel(pin.day),
          pin.body.since === undefined ? '' : ` · depuis le ${dayLabel(pin.body.since)}`
        ),
      h.p(pin.text)
    )
}

const PinList = (h: H, pins: ReadonlyArray<BodyPin>) =>
  h.section.class('card').children(
    h.h2('Douleurs de la période'),
    pins.length === 0
      ? h.p.class('note').children('Aucune douleur notée sur cette période.')
      : h.ul.class('body-list').children(
          Arr.map(Arr.reverse(pins), (pin) =>
            h.li.key(pin.time).children(
              h.button
                .attr('type', 'button')
                .on('click', BodyPageMessage.ClickedPin({ time: pin.time }))
                .children(
                  PainMark(h, pin.body.pain),
                  ' ',
                  `${where(pin)} `,
                  h.span.class('muted').children(`· ${dayLabel(pin.day)}`)
                )
            )
          )
        )
  )

// ATTRIBUTION.md's required lines (CC BY-SA)
const Credits = (h: H) =>
  h.footer
    .class('note body-credits')
    .children(
      h.p(
        h.strong('Z-Anatomy – The libre 3D atlas of anatomy – CC BY-SA 4.0'),
        ' (',
        h.a.attr('href', 'https://www.z-anatomy.com').children('https://www.z-anatomy.com'),
        ', ',
        h.a
          .attr('href', 'https://github.com/Z-Anatomy/Models-of-human-anatomy')
          .children('https://github.com/Z-Anatomy/Models-of-human-anatomy'),
        ')'
      ),
      h.p(
        h.strong('BodyParts3D, © The Database Center for Life Science, CC BY-SA 2.1 JP'),
        ' (',
        h.a
          .attr('href', 'https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html')
          .children('https://dbarchive.biosciencedbc.jp/en/bodyparts3d/download.html'),
        ')'
      ),
      h.p('Modèle modifié (sélection, tendons séparés, compression) et diffusé sous CC BY-SA 4.0.')
    )

export const BodyPageNoDeps = BodyPageDef.make({
  init: () => ({
    layers: Arr.map(LAYERS, (layer) => layer.id),
    side: 'both',
    hovered: null,
    panel: Panel.None(),
  }),
  update: {
    ToggledLayer: ($, { layer }) =>
      $.evolve({
        layers: (layers) =>
          Arr.flatMap(LAYERS, ({ id }) => (layers.includes(id) === (id === layer) ? [] : [id])),
      }),
    SelectedSide: ($, { side }) => $.evolve({ side }),
    HoveredStructure: ($, { id }) => $.evolve({ hovered: id }),
    PickedStructure: ($, { id, point }) => $.evolve({ panel: Panel.Report({ id, point }) }),
    ClickedPin: ($, { time }) => $.evolve({ panel: Panel.Pin({ time }) }),
    ClosedPanel: ($) => $.evolve({ panel: Panel.None() }),
    // After a write: the new pain open (its pin is in the history read again)
    SavedPain: ($, { time }) => $.evolve({ panel: Panel.Pin({ time }) }),
  },
  head: () => [Head.title('Corps')],
  view: (h, model) => {
    const days = h.props.route.search.days

    // The side column's panel: the form of the structure picked, or the pain opened
    const PanelView = (catalog: Catalog, history: BodyHistoryView) =>
      Panel.match(model.panel, {
        Report: ({ id, point }) => {
          const structure = structureOf(catalog, id)
          return (
            structure !== undefined &&
            PainForm(h, {
              key: formKey(id, point),
              props: { id, structure, point, days, today: history.to },
              onEmit: {
                Saved: ({ time }) => BodyPageMessage.SavedPain({ time }),
                Closed: () => BodyPageMessage.ClosedPanel(),
              },
            })
          )
        },
        Pin: ({ time }) => {
          const pin = Option.getOrUndefined(
            Arr.findFirst(history.pins, (candidate) => candidate.time === time)
          )
          return pin !== undefined && PinNote(h, pin)
        },
        None: () =>
          h.p
            .class('note card')
            .children(
              'Survole le modèle pour nommer une structure, clique pour y placer une douleur. Décoche des couches pour atteindre les structures profondes.'
            ),
      })

    const Atlas = (catalog: Catalog, history: BodyHistoryView) => {
      const hovered = model.hovered === null ? undefined : structureOf(catalog, model.hovered)
      return h.div.class('body-layout').children(
        h.section
          .class('body-stage')
          .attr('aria-label', 'Modèle 3D')
          .children(
            BodyScene(h, {
              props: {
                catalog,
                layers: model.layers,
                side: model.side,
                selected: model.panel._tag === 'Report' ? model.panel.id : null,
                pins: history.pins,
                heat: Rec.fromEntries(heatOf(history.structures)),
              },
              onEmit: {
                Hovered: ({ id }) => BodyPageMessage.HoveredStructure({ id }),
                Picked: ({ id, point }) => BodyPageMessage.PickedStructure({ id, point }),
                ClickedPin: ({ time }) => BodyPageMessage.ClickedPin({ time }),
              },
              // The scene fails alone (no WebGL): the lists still do everything
              fallback: () =>
                h.p
                  .class('note body-stage-note')
                  .children(
                    'Vue 3D indisponible sur ce navigateur : choisis la structure dans la liste.'
                  ),
            }),
            h.p
              .class('body-readout')
              .attr('aria-live', 'polite')
              .children(
                h.span.class('body-label').children('Cible'),
                ' ',
                hovered === undefined ? '—' : structureLabel(hovered.french, hovered.side)
              )
          ),
        h.div.class('body-side').children(
          Controls(h, model.layers, model.side),
          PanelView(catalog, history),
          PinList(h, history.pins),
          StructureList(h, {
            props: { catalog, layers: model.layers, side: model.side },
            onEmit: { Picked: ({ id }) => BodyPageMessage.PickedStructure({ id, point: null }) },
          })
        )
      )
    }

    const Model = () => {
      const catalog = catalogState(h.queries.catalog)
      if (catalog.tag === 'loading') {
        return h.p.class('note').children('Chargement du modèle…')
      }
      if (catalog.tag === 'absent') {
        return h.div
          .class('note')
          .children(
            h.p('Le modèle 3D du corps n’est pas installé sur le serveur.'),
            h.details
              .class('install')
              .children(
                h.summary('Installation'),
                h.p(
                  'Copie le dossier anatomy/ (runner.glb, structures.json) dans le dossier de données du serveur, puis recharge la page.'
                )
              )
          )
      }
      if (catalog.tag === 'failed') {
        return h.p.class('error').children(`Le modèle ne se charge pas : ${catalog.message}`)
      }
      // A reload that failed keeps the pains read before it
      return Option.match(AsyncResult.value(h.queries.history), {
        onSome: (history) => Atlas(catalog.catalog, history),
        onNone: () =>
          AsyncResult.isFailure(h.queries.history)
            ? h.p.attr('role', 'alert').children('Les douleurs ne se chargent pas.')
            : h.p.class('muted').children('Chargement…'),
      })
    }

    return h.main.class('body-page').children(
      h.div.class('heading').children(
        h.div(
          h.h1('Carte du corps'),
          h.p
            .class('sub')
            .children('Montre où ça fait mal : la douleur va au journal, où Claude la retrouve')
        ),
        h.nav
          .class('periods')
          .attr('aria-label', 'Période')
          .children(
            Arr.map(BODY_PERIODS, (period) =>
              h.a
                .key(String(period))
                .attr('href', AppRoute.Body.href({ search: { days: period } }))
                .attr('aria-current', period === days ? 'page' : undefined)
                .class(period === days && 'on')
                .children(PERIOD_LABEL[period])
            )
          )
      ),
      Model(),
      Credits(h)
    )
  },
})

export const BodyPage = BodyPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetBodyHistory.layer, GetCatalog.layer))
)
