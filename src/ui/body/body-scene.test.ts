import { describe, it as test } from '@effect/vitest'
import { Effect } from 'effect'
import { HtmlScene } from 'effect/ui/html/testing'
import { Locator } from 'effect/ui/testing'

import { AttachBodyScene, BodyScene, BodySceneEvents, BodySceneMessage } from './body-scene.ts'
import type { BodySceneProps } from './body-scene.ts'

// The 3D view's component without its scene: no mount runs in a test, the test reports for it

const props: BodySceneProps = {
  catalog: {
    patella_r: {
      latin: 'Patella',
      english: 'Kneecap',
      french: 'rotule',
      french_alt: null,
      kind: 'bone',
      side: 'right',
      region: 'knee',
    },
  },
  layers: ['muscle', 'bone'],
  side: 'both',
  selected: null,
  pins: [{ time: '2026-12-01T08:00:00.000Z', body: { pain: 6, point: [0.08, 0.5, 0.05] } }],
  heat: { patella_r: 6 },
}

const loading = Locator.text('Chargement de la vue 3D…')

describe('BodyScene', () => {
  test.effect('hands its props to the scene, and shows a loading line until the model is in', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BodyScene, props)
      s.expect(loading)
        .toExist()
        .expectMount(AttachBodyScene(props))
        .mounted(AttachBodyScene, BodySceneMessage.LoadedScene())
        .expect(loading)
        .toBeAbsent()
    })
  )

  test.effect('tells its parent what is hovered, picked and clicked', () =>
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BodyScene, props)
      const point = [0.08, 0.5, 0.05] as const
      s.mounted(AttachBodyScene, BodySceneMessage.HoveredStructure({ id: 'patella_r', point }))
        .emitted(BodySceneEvents.Hovered({ id: 'patella_r', point }))
        .mounted(AttachBodyScene, BodySceneMessage.PickedStructure({ id: 'patella_r', point }))
        .emitted(BodySceneEvents.Picked({ id: 'patella_r', point }))
        .mounted(AttachBodyScene, BodySceneMessage.ClickedPin({ time: props.pins[0]?.time ?? '' }))
        .emitted(BodySceneEvents.ClickedPin({ time: '2026-12-01T08:00:00.000Z' }))
        .mounted(AttachBodyScene, BodySceneMessage.HoveredStructure({ id: null, point: null }))
        .emitted(BodySceneEvents.Hovered({ id: null, point: null }))
    })
  )
})
