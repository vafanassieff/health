import { Array as Arr, Order, pipe } from 'effect'

import { BODY, CHAIR, lengthOf, poseAt, segmentsOf } from './moves.ts'
import type { Move, Pose, Prop, Vec } from './moves.ts'

// The drawn moves (moves.ts) in three dimensions, without imports beyond them: each joint of the
// planar pose placed in space (the limbs of each side apart, in profile; the plane turned toward
// the viewer from the front; laid on the floor seen from above), the props as boxes, and where a
// camera sees the whole move from. X forward, Y up, Z to the figure's left; metres.

export type V3 = readonly [number, number, number]

interface Chain {
  // From the root: shoulder, elbow, wrist; or hip, knee, ankle, toe (the toe may be missing)
  readonly points: ReadonlyArray<V3>
}

export interface Joints3 {
  readonly hip: V3
  readonly neck: V3
  readonly head: V3
  // The figure's left, for the trunk's width
  readonly lateral: V3
  readonly shoulders: { readonly near: V3; readonly far: V3 }
  readonly hips: { readonly near: V3; readonly far: V3 }
  readonly arms: { readonly near: Chain; readonly far: Chain }
  readonly legs: { readonly near: Chain; readonly far: Chain }
  // A foot pointing at the viewer (front view): its toe toward the camera
  readonly toward: V3
}

type Box3 = {
  readonly kind: 'box'
  readonly min: V3
  readonly max: V3
  readonly tone: 'prop' | 'pad'
}
export type Shape3 =
  | Box3
  | { readonly kind: 'cylinder'; readonly from: V3; readonly to: V3; readonly radius: number }
  | { readonly kind: 'cable'; readonly from: V3; readonly to: V3 }
  | { readonly kind: 'dumbbell'; readonly at: V3 }
  | { readonly kind: 'barbell'; readonly at: V3 }

// In profile the limbs of each side are this far apart from the middle
const SIDE_ARM = BODY.shoulders
const SIDE_LEG = BODY.hips
// Lying seen from above: the body's thickness over the floor
const LYING = 0.12
// The mannequin past its drawn joints: the top of its head over the head's centre, its hand
const HEAD_TOP = 0.14
const HAND = 0.17
// Its shoe: past the drawn toe, and from the ankle to the toe tip
const SHOE = 0.05
const FOOT = 0.22

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (v: V3) => Math.hypot(v[0], v[1], v[2])
// What a vector is divided by to make it one long: its length, 1 for a vector without one
const divisor = (v: V3) => {
  const l = len(v)
  return l === 0 || Number.isNaN(l) ? 1 : l
}
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V3, b: V3): V3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (v: V3): V3 => {
  const l = divisor(v)
  return [v[0] / l, v[1] / l, v[2] / l]
}

// A point of the planar drawing in space, at its side's depth
const placer = (view: Move['view']) => {
  switch (view) {
    case 'side': {
      return ([x, y]: Vec, depth = 0): V3 => [x, y, depth]
    }
    case 'front': {
      return ([x, y]: Vec): V3 => [0, y, -x]
    }
    case 'above': {
      return ([x, y]: Vec): V3 => [x, LYING, -y]
    }
  }
}

export const joints3 = (pose: Pose, view: Move['view']): Joints3 => {
  const s = segmentsOf(pose, view)
  const at = placer(view)
  const side = view === 'side'
  const mid = (a: Vec, b: Vec): Vec => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const neck2 = mid(s.shoulder.near, s.shoulder.far)
  const chain = (points: ReadonlyArray<Vec>, depth: number): Chain => ({
    points: Arr.map(points, (point) => at(point, depth)),
  })
  const shoulders = side
    ? { near: at(s.shoulder.near, SIDE_ARM), far: at(s.shoulder.far, -SIDE_ARM) }
    : { near: at(s.shoulder.near), far: at(s.shoulder.far) }
  const hips = side
    ? { near: at(s.hip.near, SIDE_LEG), far: at(s.hip.far, -SIDE_LEG) }
    : { near: at(s.hip.near), far: at(s.hip.far) }
  return {
    hip: at(pose.hip),
    neck: at(neck2),
    head: at(s.head),
    lateral: unit(sub(shoulders.near, shoulders.far)),
    shoulders,
    hips,
    arms: { near: chain(s.arms.near, SIDE_ARM), far: chain(s.arms.far, -SIDE_ARM) },
    legs: { near: chain(s.legs.near, SIDE_LEG), far: chain(s.legs.far, -SIDE_LEG) },
    toward: view === 'front' ? [1, 0, 0] : [0, 1, 0],
  }
}

// --- The props in space

const PROP_WIDTH = 0.42
const z0 = -PROP_WIDTH / 2
const z1 = PROP_WIDTH / 2

// The props that do not move, as boxes and bars (a step seen from the front spans the width)
export const fixedShapes = (move: Move): Array<Shape3> =>
  Arr.flatMap(move.props, (prop: Prop): Array<Shape3> => {
    switch (prop.kind) {
      case 'chair': {
        const front = prop.back + prop.seat * CHAIR.depth
        const [xa, xb] = [Math.min(prop.back, front), Math.max(prop.back, front)]
        const legs = Arr.flatMap([xa + 0.02, xb - 0.02], (x) =>
          Arr.map([z0 + 0.02, z1 - 0.02], (z): Shape3 => ({
            kind: 'cylinder',
            from: [x, 0, z],
            to: [x, CHAIR.seat - 0.03, z],
            radius: 0.015,
          }))
        )
        return [
          {
            kind: 'box',
            min: [xa, CHAIR.seat - 0.03, z0],
            max: [xb, CHAIR.seat, z1],
            tone: 'prop',
          },
          {
            kind: 'box',
            min: [prop.back - 0.015, CHAIR.seat, z0],
            max: [prop.back + 0.015, CHAIR.back, z1],
            tone: 'prop',
          },
          ...legs,
        ]
      }
      case 'wall': {
        return [
          { kind: 'box', min: [prop.x, 0, -0.45], max: [prop.x + 0.04, 1.6, 0.45], tone: 'prop' },
        ]
      }
      case 'step': {
        return move.view === 'front'
          ? [
              {
                kind: 'box',
                min: [-0.25, 0, -Math.max(prop.from, prop.to)],
                max: [0.25, prop.height, -Math.min(prop.from, prop.to)],
                tone: 'prop',
              },
            ]
          : [
              {
                kind: 'box',
                min: [prop.from, 0, -0.3],
                max: [prop.to, prop.height, 0.3],
                tone: 'prop',
              },
            ]
      }
      case 'pad': {
        return [
          {
            kind: 'cylinder',
            from: [prop.at[0], prop.at[1], -0.25],
            to: [prop.at[0], prop.at[1], 0.25],
            radius: 0.06,
          },
        ]
      }
      case 'cable': {
        return [
          {
            kind: 'cylinder',
            from: [prop.from[0] - 0.04, 0, 0],
            to: [prop.from[0] - 0.04, 1.9, 0],
            radius: 0.04,
          },
        ]
      }
      case 'dumbbells':
      case 'dumbbell':
      case 'barbell':
      case 'knee-pad': {
        return []
      }
    }
  })

// The props that move with the body: what the hands hold, the cable to them, the knee pad
export const movingShapes = (move: Move, j: Joints3): Array<Shape3> =>
  Arr.flatMap(move.props, (prop: Prop): Array<Shape3> => {
    const hand = (chain: Chain) => chain.points[2] ?? chain.points[0] ?? [0, 0, 0]
    switch (prop.kind) {
      case 'chair':
      case 'wall':
      case 'step':
      case 'pad': {
        return []
      }
      case 'dumbbells': {
        return [
          { kind: 'dumbbell', at: hand(j.arms.near) },
          { kind: 'dumbbell', at: hand(j.arms.far) },
        ]
      }
      case 'dumbbell': {
        return [{ kind: 'dumbbell', at: hand(j.arms.near) }]
      }
      case 'barbell': {
        const [x, y] = hand(j.arms.near)
        return [{ kind: 'barbell', at: [x, y, 0] }]
      }
      case 'cable': {
        const [x, y] = [prop.from[0], prop.from[1]]
        const near = hand(j.arms.near)
        const far = hand(j.arms.far)
        const grip: V3 = [(near[0] + far[0]) / 2, (near[1] + far[1]) / 2, (near[2] + far[2]) / 2]
        return [{ kind: 'cable', from: [x, y, 0], to: grip }]
      }
      case 'knee-pad': {
        const knee = j.legs.near.points[1] ?? j.hip
        return [
          {
            kind: 'box',
            min: [knee[0] - 0.12, knee[1] + 0.07, -0.25],
            max: [knee[0] + 0.06, knee[1] + 0.13, 0.25],
            tone: 'pad',
          },
        ]
      }
    }
  })

// --- Where the camera stands

export interface View3 {
  readonly target: V3
  readonly position: V3
}

// A point `by` metres on from `b`, the way `a` to `b` goes
const beyond = (a: V3 | undefined, b: V3 | undefined, by: number): Array<V3> => {
  if (a === undefined || b === undefined) {
    return []
  }
  const d = sub(b, a)
  const l = divisor(d)
  return [[b[0] + (d[0] / l) * by, b[1] + (d[1] / l) * by, b[2] + (d[2] / l) * by]]
}

// Every point the move reaches (the body's: the top of the head over its centre, the hands past
// the wrists), the props' corners too
const reachOf = (move: Move): Arr.NonEmptyArray<V3> => {
  const length = lengthOf(move)
  const points = pipe(
    Arr.makeBy(24, (i): Arr.NonEmptyArray<V3> => {
      const j = joints3(poseAt(move, (length * i) / 24), move.view)
      const hand = (chain: Chain) => beyond(chain.points[1], chain.points[2], HAND)
      // The shoe past the drawn toe, or ahead of the ankle when the foot points at the viewer
      const shoe = (chain: Chain): Array<V3> => {
        const ankle = chain.points[2]
        const toe = chain.points[3]
        if (ankle === undefined) {
          return []
        }
        if (toe !== undefined) {
          return beyond(ankle, toe, SHOE)
        }
        return [
          [
            ankle[0] + j.toward[0] * FOOT,
            ankle[1] + j.toward[1] * FOOT,
            ankle[2] + j.toward[2] * FOOT,
          ],
        ]
      }
      return [
        j.head,
        ...beyond(j.neck, j.head, HEAD_TOP),
        ...j.arms.near.points,
        ...j.arms.far.points,
        ...hand(j.arms.near),
        ...hand(j.arms.far),
        ...j.legs.near.points,
        ...j.legs.far.points,
        ...shoe(j.legs.near),
        ...shoe(j.legs.far),
      ]
    }),
    Arr.flatten
  )
  const props = Arr.flatMap(fixedShapes(move), (shape): Array<V3> => {
    if (shape.kind === 'box') {
      return [shape.min, shape.max]
    }
    return shape.kind === 'cylinder' ? [shape.from, shape.to] : []
  })
  return [...points, ...props]
}

// Where the camera looks from: the near side (profile), the front, or above
const DIRECTION: Record<Move['view'], V3> = {
  side: unit([0.38, 0.22, 1]),
  front: unit([1, 0.22, 0.32]),
  above: unit([0.15, 1.6, 0.9]),
}

// A camera at three-quarters of the move's plane, a little above, far enough for the whole move
// at the field of view and the 16:9 frame
export const viewOf = (move: Move, fov = 30, aspect = 16 / 9): View3 => {
  const points = reachOf(move)
  const along = (axis: number) => Arr.map(points, (p) => p[axis] ?? 0)
  const min = Arr.map([0, 1, 2], (axis) => Arr.min(along(axis), Order.Number))
  const max = Arr.map([0, 1, 2], (axis) => Arr.max(along(axis), Order.Number))
  const target: V3 = [
    ((min[0] ?? 0) + (max[0] ?? 0)) / 2,
    ((min[1] ?? 0) + (max[1] ?? 0)) / 2,
    ((min[2] ?? 0) + (max[2] ?? 0)) / 2,
  ]
  const direction = DIRECTION[move.view]
  // The camera's axes: its right and its up, the move's points measured along them
  const forward: V3 = [-direction[0], -direction[1], -direction[2]]
  const right = unit(cross(forward, [0, 1, 0]))
  const up = cross(right, forward)
  const across = Arr.map(points, (p) => sub(p, target))
  const halfWidth = Math.max(0.3, ...Arr.map(across, (p) => Math.abs(dot(p, right))))
  const halfHeight = Math.max(0.3, ...Arr.map(across, (p) => Math.abs(dot(p, up))))
  const depth = pipe(
    across,
    Arr.map((p) => dot(p, direction)),
    Arr.max(Order.Number)
  )
  const vertical = (fov * Math.PI) / 180
  const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * aspect)
  const distance =
    Math.max(halfHeight / Math.tan(vertical / 2), halfWidth / Math.tan(horizontal / 2)) * 1.1 +
    depth * 0.4
  return {
    target,
    position: [
      target[0] + direction[0] * distance,
      target[1] + direction[1] * distance,
      target[2] + direction[2] * distance,
    ],
  }
}
