import { Schema, Layer, Array as Arr } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { Command, Component, Head, UiRpc, UiSchema } from 'effect/ui'
import { Html } from 'effect/ui/html'

import { WebRpcs } from '../../api/rpcs.ts'
import { Feature, FEATURES, Theme, THEMES } from '../../features.ts'
import { GetSettings, SettingsTag } from '../queries/get-settings.ts'
import { Api } from '../rpc.ts'

// The settings: the app's look and its optional parts, saved on each change

const THEME_LABELS: Record<Theme, { readonly name: string; readonly about: string }> = {
  classic: { name: 'Classique', about: 'Clair ou sombre selon le système, coins arrondis.' },
  paper: {
    name: 'Papier',
    about:
      'Encre sur papier, clair ou sombre selon le système : titres en serif, filets, angles droits.',
  },
}

const FEATURE_LABELS: Record<Feature, { readonly name: string; readonly about: string }> = {
  today: {
    name: 'Aujourd’hui',
    about: 'La page d’accueil s’ouvre sur le jour : la nuit, la séance prévue, l’énergie.',
  },
  journal: { name: 'Journal', about: 'Des notes datées (une douleur, un ressenti), via le MCP.' },
  body: { name: 'Corps', about: 'La carte du corps en 3D, pour situer une douleur.' },
  sleep: {
    name: 'Analyse du sommeil',
    about: 'Ce qui va avec les bonnes nuits, et le journal des repas.',
  },
  caffeine: { name: 'Café', about: 'Le suivi de la caféine et son effet sur les nuits.' },
  races: {
    name: 'Objectifs',
    about: 'Les courses visées : leur parcours en 3D, l’allure, le parcours sur la montre.',
  },
  nutrition: {
    name: 'Nutrition',
    about: 'Le plan alimentaire, la tendance du poids, les compléments.',
  },
  strength: { name: 'Renfo', about: 'Le programme de renforcement, ses séances et son carnet.' },
}

const SettingsPageMessage = UiSchema.TaggedEnum({
  SelectedTheme: { theme: Theme },
  ToggledFeature: { feature: Feature, on: Schema.Boolean },
  SucceededSaveSettings: {},
  FailedSaveSettings: {},
})

// Every page reads the settings again once they are saved: the nav, the stylesheet
class SaveSettings extends UiRpc.CommandService<SaveSettings>()('settings/SaveSettings', {
  group: WebRpcs,
  client: Api,
  tag: 'SaveSettings',
  invalidates: () => [SettingsTag],
}) {}

const SettingsPageNoDeps = Html.component({
  name: 'SettingsPage',
  model: Schema.Struct({ failed: Schema.Boolean }),
  message: SettingsPageMessage,
  queries: { settings: { query: GetSettings, args: () => ({}) } },
}).make({
  init: () => ({ failed: false }),
  update: ($, message) => {
    const settings = AsyncResult.isSuccess($.queries.settings)
      ? $.queries.settings.value
      : undefined
    const save = (next: { readonly theme: Theme; readonly features: ReadonlyArray<Feature> }) =>
      $.evolve({ failed: false }).run(
        SaveSettings.make(next).pipe(
          Command.match({
            onSuccess: () => SettingsPageMessage.SucceededSaveSettings(),
            onFailure: () => SettingsPageMessage.FailedSaveSettings(),
          })
        )
      )
    return SettingsPageMessage.match(message, {
      SelectedTheme: ({ theme }) =>
        settings === undefined ? $.model : save({ theme, features: settings.features }),
      ToggledFeature: ({ feature, on }) =>
        settings === undefined
          ? $.model
          : save({
              theme: settings.theme,
              features: Arr.filter(FEATURES, (known) =>
                known === feature ? on : settings.features.includes(known)
              ),
            }),
      SucceededSaveSettings: () => $.model,
      FailedSaveSettings: () => $.evolve({ failed: true }),
    })
  },
  head: () => [Head.title('Réglages')],
  view: (h, model) =>
    h.main(
      h.h1('Réglages'),
      AsyncResult.match(h.queries.settings, {
        onInitial: () => h.p.class('muted').children('Chargement…'),
        onFailure: () => h.p.attr('role', 'alert').children('Les réglages ne se chargent pas.'),
        onSuccess: ({ value: settings }) =>
          h.div.class('settings').children(
            h.section.class('card').children(
              h.h2('Apparence'),
              h.fieldset.class('choices').children(
                h.legend('Thème'),
                Arr.map(THEMES, (theme) =>
                  h.label
                    .key(theme)
                    .class('choice')
                    .children(
                      h.input
                        .attrs({ type: 'radio', name: 'theme', value: theme })
                        .checked(settings.theme === theme)
                        .on('change', SettingsPageMessage.SelectedTheme({ theme })),
                      h.span(
                        h.strong(THEME_LABELS[theme].name),
                        h.small.class('muted').children(THEME_LABELS[theme].about)
                      )
                    )
                )
              )
            ),
            h.section.class('card').children(
              h.h2('Fonctions'),
              h.p
                .class('muted')
                .children(
                  'Chacune ajoute ses pages et ses outils MCP. Éteinte, elle disparaît des deux ; ses données restent.'
                ),
              h.fieldset.class('choices').children(
                h.legend('Fonctions optionnelles'),
                Arr.map(FEATURES, (feature) =>
                  h.label
                    .key(feature)
                    .class('choice')
                    .children(
                      h.input
                        .attrs({ type: 'checkbox', name: feature })
                        .checked(settings.features.includes(feature))
                        .on('change', ({ checked }) =>
                          SettingsPageMessage.ToggledFeature({ feature, on: checked })
                        ),
                      h.span(
                        h.strong(FEATURE_LABELS[feature].name),
                        h.small.class('muted').children(FEATURE_LABELS[feature].about)
                      )
                    )
                )
              )
            ),
            model.failed &&
              h.p.attr('role', 'alert').children('Les réglages n’ont pas pu être enregistrés.')
          ),
      })
    ),
})

export const SettingsPage = SettingsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(GetSettings.layer, SaveSettings.layer))
)
