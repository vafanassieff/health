import { Number as Num } from 'effect'

// The studio mannequin's pose at an instant (studio-moves.ts makes them, the 3D engine draws them),
// the props around it, its five camera presets, and the tempo curves the moves are made of; no
// three.js, so the server and the tests run it.
//
// In the model's own frame (public/models/garmin-mannequin.glb), metres:
//   +X : the mannequin's left
//   +Y : up (the floor at y = 0, 1.73 m tall, the hips at 0.927 standing)
//   +Z : its front (it faces +Z at rest)

export type V3 = readonly [number, number, number]

export type HandStyle = 'relaxed' | 'grip' | 'flat' | 'open'

export interface LimbTarget {
  // World-space target for the ankle joint (leg) or wrist joint (arm), in metres.
  // Standing flat foot has ankle at y = 0.071.
  readonly to: V3
  // Optional exact world-space elbow pin (e.g. forearm side plank elbow glued to the mat).
  readonly elbow?: V3
  // Optional 3D pole hint (world-space direction the knee or elbow bends toward).
  // For legs, this is also the anatomical front of the shin (patella/shoelaces side).
  readonly pole?: V3
  // Leg only: keep sole glued flat on a horizontal surface (floor/step/chair) facing the knee direction
  readonly footFlat?: boolean
  // Leg only: horizontal turnout yaw in degrees when footFlat is true (+ = left / outward for L)
  readonly footYaw?: number
  // Leg only: anatomical ankle flexion in degrees relative to a neutral 90° shin-foot angle:
  //   0 = neutral 90°, +deg = plantarflexion (point toes / tiptoe), -deg = dorsiflexion (toes up)
  readonly ankleFlex?: number
  // Leg only: ankle inversion/eversion yaw around shin axis in degrees (e.g. ankle circles)
  readonly ankleYaw?: number
  // Arm only: finger curl style
  readonly hand?: HandStyle
  // Arm only: desired palm-normal direction in world space (e.g. [0, -1, 0] flat on floor/chair)
  readonly palmDir?: V3
}

export interface Pose3D {
  // Pelvis (root) world position in metres (neutral standing: [0, 0.927, 0])
  readonly pelvis: V3
  // Pelvis Euler angles in degrees (YXZ order): [pitch (+lean fwd), yaw (+turn left), roll (+right down)]
  readonly pelvisRot: V3
  // Articulated 5-bone spine curvature in degrees, distributed smoothly across spine05..spine01:
  // [flexion (+curl fwd / -arch back), twist (+turn left), sideBend (+bend right)]
  readonly spine: V3
  // Neck + head gaze offset in degrees: [pitch (+nod down / -look up), yaw (+look left), roll]
  readonly head: V3
  // Left & right legs (world IK targets for ankle joints)
  readonly legL: LimbTarget
  readonly legR: LimbTarget
  // Left & right arms (world IK targets for wrist joints)
  readonly armL: LimbTarget
  readonly armR: LimbTarget
}

export type StudioProp =
  | { readonly kind: 'chair'; readonly at: V3; readonly facing: number }
  | {
      readonly kind: 'bench'
      readonly at: V3
      readonly length: number
      readonly width: number
      readonly height: number
      readonly yaw?: number
    }
  | {
      readonly kind: 'step'
      readonly at: V3
      readonly width: number
      readonly depth: number
      readonly height: number
    }
  | { readonly kind: 'wall'; readonly at: V3; readonly yaw?: number }
  | {
      readonly kind: 'mat'
      readonly at: V3
      readonly length?: number
      readonly width?: number
      readonly yaw?: number
    }
  | { readonly kind: 'pad'; readonly at: V3 }
  | { readonly kind: 'cable'; readonly anchor: V3 }
  | { readonly kind: 'calf_machine'; readonly at: V3 }
  | { readonly kind: 'dumbbell'; readonly hand: 'L' | 'R' | 'both' }
  | { readonly kind: 'barbell' }

export interface CameraPreset {
  readonly label: string
  // Azimuth around Y in degrees (0 = front +Z, 90 = left profile +X, -90 = right profile -X)
  readonly azimuth: number
  // Elevation above horizontal in degrees
  readonly elevation: number
}

export interface StudioMove {
  readonly duration: number
  readonly props: ReadonlyArray<StudioProp>
  // Analytic 60 fps biomechanical evaluator: u in [0, 1) over one seamless loop
  readonly evalPose: (u: number) => Pose3D
  // Fallback framing (the renderer refines this automatically from the actual posed skeleton bounds)
  readonly focus: V3
  readonly radius: number
  // Preferred initial camera azimuth & elevation (degrees)
  readonly defaultView: { readonly azimuth: number; readonly elevation: number }
}

// Five camera presets round a move, as Garmin's five angles: the move's own view, then fixed ones
export const VIEWS = ['Vue idéale', 'Profil', '3/4', 'Face', 'Dessus'] as const

export const presetViews = (move: StudioMove): ReadonlyArray<CameraPreset> => [
  { label: VIEWS[0], ...move.defaultView },
  { label: VIEWS[1], azimuth: 86, elevation: 10 },
  { label: VIEWS[2], azimuth: 40, elevation: 15 },
  { label: VIEWS[3], azimuth: 6, elevation: 11 },
  { label: VIEWS[4], azimuth: 28, elevation: 44 },
]

// Evaluate the exercise's 3D pose at `seconds` (seamless looping modulo duration)
export const studioPoseAt = (move: StudioMove, seconds: number): Pose3D => {
  const u =
    move.duration <= 0
      ? 0
      : (((seconds % move.duration) + move.duration) % move.duration) / move.duration
  return move.evalPose(u)
}

// --- Biomechanical easing & tempo curves (real human acceleration/deceleration, never flat linear)

export const clamp01 = (x: number) => Num.clamp(x, { minimum: 0, maximum: 1 })

export const mix = (a: number, b: number, t: number) => a + (b - a) * t

export const mixV3 = (a: V3, b: V3, t: number): V3 => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
]

// Smooth quintic ease-in-out (zero velocity & zero acceleration at endpoints: smooth organic motion)
export const smooth5 = (t: number) => {
  const x = clamp01(t)
  return x * x * x * (x * (x * 6 - 15) + 10)
}

// Asymmetric strength rep envelope returning depth p in [0, 1]:
//   0 -> eccEnd:            controlled eccentric descent (0 -> 1)
//   eccEnd -> holdEnd:      brief isometric squeeze/pause at peak (1)
//   holdEnd -> concEnd:     athletic concentric return (1 -> 0)
//   concEnd -> 1:           brief upright reset/breath (0)
export const repCurve = (u: number, eccEnd = 0.52, holdEnd = 0.64, concEnd = 0.92): number => {
  const x = ((u % 1) + 1) % 1
  if (x < eccEnd) {
    return smooth5(x / eccEnd)
  }
  if (x < holdEnd) {
    return 1
  }
  if (x < concEnd) {
    return 1 - smooth5((x - holdEnd) / (concEnd - holdEnd))
  }
  return 0
}

// Gentle living breathing wave in [-1, 1] over the cycle (adds subtle ribcage/shoulder life)
export const breath = (u: number, cycles = 1) => Math.sin(u * Math.PI * 2 * cycles)
