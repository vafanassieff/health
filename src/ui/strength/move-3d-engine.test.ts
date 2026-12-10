import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, layer } from '@effect/vitest'
import {
  Array as Arr,
  Context,
  Effect,
  FileSystem,
  Layer,
  Order,
  Record as Rec,
  pipe,
} from 'effect'
import { Quaternion, Vector3 } from 'three'
import type { Object3D } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import { lengthOf, MOVES, poseAt } from '../../strength/moves.ts'
import type { MoveId } from '../../strength/moves.ts'
import { joints3 } from '../../strength/moves3d.ts'

import { Rig } from './move-3d-engine.ts'

// The mannequin posed on every drawn move: it faces the way the move faces, its hands and feet
// land where the drawing puts them, and nothing turns to NaN

// The model's rig, read once for the suite
class Mannequin extends Context.Service<Mannequin, Rig>()('test/Mannequin') {
  static readonly layer = Layer.effect(
    Mannequin,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fs.readFile('public/models/mannequin.glb')
      // The loader takes a buffer of its own
      const { buffer } = new Uint8Array(file)
      const gltf = yield* Effect.promise(() => new GLTFLoader().parseAsync(buffer, ''))
      return new Rig(gltf.scene)
    })
  ).pipe(Layer.provide(NodeServices.layer))
}

// What a test reads of the rig, and how it poses it
const benchOf = (rig: Rig) => {
  const bone = (name: string) => {
    let found: Object3D | undefined
    rig.root.traverse((object) => {
      if (object.name === name) {
        found = object
      }
    })
    if (found === undefined) {
      throw new Error(name)
    }
    return found
  }
  const at = (name: string) => bone(name).getWorldPosition(new Vector3())
  // Where a bone's rest front (+Z) points
  const front = (name: string) =>
    new Vector3(0, 0, 1).applyQuaternion(bone(name).getWorldQuaternion(new Quaternion()))
  const posed = (id: MoveId, seconds = 0) => {
    const move = MOVES[id]
    const j = joints3(poseAt(move, seconds), move.view)
    rig.pose(j, move.view, false)
    return j
  }
  return { at, front, posed }
}

const nearest = (points: Arr.NonEmptyReadonlyArray<Vector3>, to: Vector3) =>
  pipe(
    points,
    Arr.map((point) => point.distanceTo(to)),
    Arr.min(Order.Number)
  )

layer(Mannequin.layer)('the mannequin', (test) => {
  test.effect('faces the way the move does', () =>
    Effect.gen(function* () {
      const { front, posed } = benchOf(yield* Mannequin)
      posed('chair_squat')
      expect(front('spine_003').x).toBeGreaterThan(0.9)
      posed('bridge_chair')
      expect(front('spine_003').y).toBeGreaterThan(0.9)
      posed('forearm_plank')
      expect(front('spine_003').y).toBeLessThan(-0.8)
      posed('prone_ytw')
      expect(front('spine_003').y).toBeLessThan(-0.9)
      // From the front: toward the viewer
      posed('side_lunge')
      expect(front('spine_003').x).toBeGreaterThan(0.9)
    })
  )

  test.effect('puts its wrists and ankles where the drawing does, on every move', () =>
    Effect.gen(function* () {
      const { at, posed } = benchOf(yield* Mannequin)
      for (const id of Rec.keys(MOVES)) {
        const length = lengthOf(MOVES[id])
        for (const t of [0, 0.25, 0.5, 0.75]) {
          const j = posed(id, length * t)
          for (const key of ['near', 'far'] as const) {
            const wrist = j.arms[key].points[2]
            const ankle = j.legs[key].points[2]
            if (wrist === undefined || ankle === undefined) {
              throw new Error(id)
            }
            const hands = Arr.make(at('hand_L'), at('hand_R'))
            const feet = Arr.make(at('foot_L'), at('foot_R'))
            for (const point of [...hands, ...feet]) {
              expect(Number.isFinite(point.x + point.y + point.z), id).toBe(true)
            }
            expect(nearest(hands, new Vector3(...wrist)), `${id} wrist`).toBeLessThan(0.05)
            // The model's ankle sits a little over the drawn one, the leg short of a straight one
            expect(nearest(feet, new Vector3(...ankle)), `${id} ankle`).toBeLessThan(0.13)
          }
        }
      }
    })
  )

  test.effect('stands on the floor', () =>
    Effect.gen(function* () {
      const { at, posed } = benchOf(yield* Mannequin)
      posed('calf_double')
      for (const side of ['L', 'R']) {
        expect(at(`toe_${side}`).y).toBeGreaterThan(-0.02)
        expect(at(`toe_${side}`).y).toBeLessThan(0.06)
        expect(at(`foot_${side}`).y).toBeLessThan(0.16)
      }
    })
  )
})
