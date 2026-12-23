import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, layer } from '@effect/vitest'
import { Context, Effect, FileSystem, Layer, Record as Rec } from 'effect'
import { Bone, Quaternion, Vector3 } from 'three'
import type { Object3D } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import { STUDIO_MOVES } from '../../strength/studio-moves.ts'
import type { StudioMoveId } from '../../strength/studio-moves.ts'
import { studioPoseAt } from '../../strength/studio-types.ts'
import type { Pose3D } from '../../strength/studio-types.ts'

import { StudioRig } from './move-3d-engine.ts'

// The mannequin posed on every studio move: its pelvis where the move puts it, its wrists and
// ankles on their targets when they can reach them, its feet never turned back on the shin, its
// soles flat where the move plants them, nothing under the floor, nothing NaN

// The model, read once for the suite
class Model extends Context.Service<Model, Object3D>()('test/Model') {
  static readonly layer = Layer.effect(
    Model,
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const file = yield* fs.readFile('public/models/garmin-mannequin.glb')
      // The loader takes a buffer of its own
      const { buffer } = new Uint8Array(file)
      const gltf = yield* Effect.promise(() => new GLTFLoader().parseAsync(buffer, ''))
      return gltf.scene
    })
  ).pipe(Layer.provide(NodeServices.layer))
}

const SIDES = ['L', 'R'] as const
const INSTANTS = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875]

// What a test reads of a rig posed on the moves, against one left at rest
const benchOf = (model: Object3D) => {
  const rig = new StudioRig(model)
  const rest = new StudioRig(model)
  const boneOf = (of: StudioRig, name: string) => {
    let found: Object3D | undefined
    of.root.traverse((object) => {
      if (object.name === name) {
        found = object
      }
    })
    if (found === undefined) {
      throw new Error(name)
    }
    return found
  }
  const at = (name: string) => boneOf(rig, name).getWorldPosition(new Vector3())
  const restAt = (name: string) => boneOf(rest, name).getWorldPosition(new Vector3())
  // Where a bone turned a direction of its rest pose (+Z its front, +Y up)
  const turned = (name: string, axis: Vector3) => {
    const posed = boneOf(rig, name).getWorldQuaternion(new Quaternion())
    const resting = boneOf(rest, name).getWorldQuaternion(new Quaternion())
    return axis.clone().applyQuaternion(posed.multiply(resting.invert()))
  }
  const bones = () => {
    const found: Array<Vector3> = []
    rig.root.traverse((object) => {
      if (object instanceof Bone) {
        found.push(object.getWorldPosition(new Vector3()))
      }
    })
    return found
  }
  // A limb's reach: its two bones' lengths at rest
  const reach = (root: string, middle: string, end: string) =>
    restAt(root).distanceTo(restAt(middle)) + restAt(middle).distanceTo(restAt(end))
  const each = (check: (id: StudioMoveId, pose: Pose3D, instant: number) => void) => {
    for (const id of Rec.keys(STUDIO_MOVES)) {
      const move = STUDIO_MOVES[id]
      for (const instant of INSTANTS) {
        const pose = studioPoseAt(move, move.duration * instant)
        rig.pose(pose)
        check(id, pose, instant)
      }
    }
  }
  return { at, turned, bones, reach, each }
}

const FRONT = new Vector3(0, 0, 1)
const UP = new Vector3(0, 1, 0)

layer(Model.layer)('the studio mannequin', (test) => {
  test.effect('puts its hips where the move does, every joint finite and over the floor', () =>
    Effect.gen(function* () {
      const { at, bones, each } = benchOf(yield* Model)
      each((id, pose, instant) => {
        const hips = at('upperleg01_L').lerp(at('upperleg01_R'), 0.5)
        expect(hips.distanceTo(new Vector3(...pose.pelvis)), `${id} at ${instant}`).toBeLessThan(
          0.005
        )
        for (const joint of bones()) {
          expect(Number.isFinite(joint.x + joint.y + joint.z), id).toBe(true)
          expect(joint.y, `${id} at ${instant}`).toBeGreaterThan(0)
        }
      })
    })
  )

  test.effect('puts its wrists and ankles on their targets whenever they reach them', () =>
    Effect.gen(function* () {
      const { at, reach, each } = benchOf(yield* Model)
      const arm = reach('upperarm01_L', 'lowerarm01_L', 'wrist_L')
      const leg = reach('upperleg01_L', 'lowerleg01_L', 'foot_L')
      let checked = 0
      each((id, pose, instant) => {
        for (const side of SIDES) {
          const hand = side === 'L' ? pose.armL : pose.armR
          const foot = side === 'L' ? pose.legL : pose.legR
          const wrist = new Vector3(...hand.to)
          const ankle = new Vector3(...foot.to)
          // An elbow pinned on the mat sets the forearm: its wrist is where the forearm ends
          if (hand.elbow === undefined && at(`upperarm01_${side}`).distanceTo(wrist) < arm * 0.98) {
            expect(at(`wrist_${side}`).distanceTo(wrist), `${id} wrist at ${instant}`).toBeLessThan(
              0.01
            )
            checked += 1
          }
          if (at(`upperleg01_${side}`).distanceTo(ankle) < leg * 0.98) {
            expect(at(`foot_${side}`).distanceTo(ankle), `${id} ankle at ${instant}`).toBeLessThan(
              0.01
            )
            checked += 1
          }
        }
      })
      expect(checked).toBeGreaterThan(400)
    })
  )

  test.effect('never turns a foot back on its shin, and sets a planted sole flat', () =>
    Effect.gen(function* () {
      const { turned, each } = benchOf(yield* Model)
      each((id, pose, instant) => {
        for (const side of SIDES) {
          const foot = side === 'L' ? pose.legL : pose.legR
          // The toes go the way the knee faces, never toward the calf
          expect(
            turned(`foot_${side}`, FRONT).dot(turned(`lowerleg01_${side}`, FRONT)),
            `${id} ${side} at ${instant}`
          ).toBeGreaterThan(0.2)
          if (foot.footFlat === true) {
            expect(turned(`foot_${side}`, UP).y, `${id} ${side} at ${instant}`).toBeGreaterThan(
              0.99
            )
          }
        }
      })
    })
  )
})
