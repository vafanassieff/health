import { Schema, Array as Arr, String as Str } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Component, Head } from 'effect/ui'
import { Html } from 'effect/ui/html'

import type { RacesView } from '../../api/views.ts'
import { duration, fmt, longDay } from '../../format.ts'
import { GetRaces } from '../queries/get-races.ts'
import { AppRoute } from '../routes.ts'

// The races being prepared, and the upload of a new one's GPX: a plain multipart form posted to
// the server (server/routes.ts), which writes the file in data/races/ and redirects to the race's
// page, or back here with what it refused

const ERRORS: Record<string, string> = {
  size: 'Fichier trop gros : 20 Mo au plus.',
  fields: 'Il faut un nom (avec au moins une lettre ou un chiffre), une date et un fichier GPX.',
  gpx: 'Ce fichier n’est pas un GPX lisible.',
  exists: 'Une course de ce nom cette année existe déjà.',
  file: 'La course n’a pas pu être enregistrée sur le disque.',
  terrain: 'Le GPX n’a pas d’altitudes et les tuiles d’élévation n’ont pas répondu : réessaie.',
}

const Races = <M>(h: Html.H<M>, races: RacesView) =>
  races.length === 0
    ? h.p.class('note').children('Pas encore de course : dépose un GPX ci-dessous.')
    : h.div
        .class('table-wrap')
        .children(
          h.table
            .class('hud-table')
            .children(
              h.thead(
                h.tr(
                  h.th('Course'),
                  h.th('Date'),
                  h.th.class('num').children('Distance'),
                  h.th.class('num').children('D+ / D−'),
                  h.th.class('num').children('km-effort'),
                  h.th.class('num').children('Prévision'),
                  h.th('Plan')
                )
              ),
              h.tbody(
                Arr.map(races, (race) =>
                  race._tag === 'Broken'
                    ? h.tr
                        .key(race.slug)
                        .children(
                          h.td(race.slug),
                          h.td.attr('colspan', '6').class('error').children(race.problem)
                        )
                    : h.tr
                        .key(race.slug)
                        .children(
                          h.td(
                            h.a
                              .attr('href', AppRoute.Race.href({ params: { slug: race.slug } }))
                              .children(race.name)
                          ),
                          h.td(`${longDay(race.date)} ${Str.slice(race.date, 0, 4)}`),
                          h.td.class('num').children(`${fmt(race.km, 1)} km`),
                          h.td
                            .class('num')
                            .children(`${fmt(race.d_plus)} / ${fmt(race.d_minus)} m`),
                          h.td.class('num').children(fmt(race.km_effort, 1)),
                          h.td.class('num').children(duration(race.predicted_s)),
                          h.td(race.planned ? 'écrit' : '–')
                        )
                )
              )
            )
        )

// What the upload was refused for, from the address the server redirected to
const Refusal = <M>(h: Html.H<M>, error: string | undefined, detail: string | undefined) => {
  const message = error === undefined ? undefined : ERRORS[error]
  return (
    message !== undefined &&
    h.div
      .class('error')
      .attr('role', 'alert')
      .children(message, detail !== undefined && ` (${detail})`)
  )
}

const RacesPageNoDeps = Html.component({
  name: 'RacesPage',
  props: Schema.Struct({ route: AppRoute.subset(['Races']) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { races: { query: GetRaces, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  head: () => [Head.title('Préparateur de course')],
  view: (h) => {
    const { error, detail } = h.props.route.search
    return h.main.class('hud').children(
      h.p.class('hud-kicker').children('Préparateur de course'),
      h.h1('Objectifs'),
      h.p
        .class('sub')
        .children(
          'Le parcours (GPX), ses segments, la prévision d’après tes sorties, et le plan à discuter avec Claude (outils MCP ',
          h.code('get_race'),
          ', ',
          h.code('plan_race'),
          ').'
        ),
      h.section.class('hud-panel').children(
        h.h2.class('hud-title').children('Courses'),
        AsyncResult.match(h.queries.races, {
          onInitial: () => h.p.class('muted').children('Chargement…'),
          onFailure: () => h.p.attr('role', 'alert').children('Les courses ne se chargent pas.'),
          onSuccess: ({ value }) => Races(h, value),
        })
      ),
      h.section.class('hud-panel').children(
        h.h2.class('hud-title').children('Nouvelle course'),
        h.form
          .class('stack')
          .attrs({ method: 'post', action: '/races', enctype: 'multipart/form-data' })
          .children(
            h.label(
              'Nom',
              h.input.attrs({
                name: 'name',
                required: '',
                maxlength: '120',
                placeholder: 'Trail des Aiguilles Rouges',
              })
            ),
            h.label('Date', h.input.attrs({ name: 'date', type: 'date', required: '' })),
            h.label(
              'Heure de départ (facultatif)',
              h.input.attrs({ name: 'start_time', type: 'time' })
            ),
            h.label(
              'Fichier GPX (20 Mo au plus)',
              h.input.attrs({
                name: 'gpx',
                type: 'file',
                accept: '.gpx,application/gpx+xml,application/xml',
                required: '',
              })
            ),
            Refusal(h, error, detail),
            h.button.class('primary').attr('type', 'submit').children('Ajouter')
          ),
        h.p
          .class('note', 'muted')
          .children(
            'Les ravitaillements et les barrières horaires s’ajoutent avec Claude (',
            h.code('add_race'),
            ' avec le slug de la course).'
          )
      )
    )
  },
})

export const RacesPage = RacesPageNoDeps.pipe(Component.provide(GetRaces.layer))
