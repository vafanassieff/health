import { Record as Rec } from 'effect'

import { breath, clamp01, mix, mixV3, repCurve, smooth5 } from './studio-types.ts'
import type { LimbTarget, Pose3D, StudioMove, V3 } from './studio-types.ts'

// The 17 movements Garmin Connect's catalog does not animate, done by the studio mannequin: each a
// pose computed at any instant of its loop (60 frames a second, no keyframes), with the props
// around it. In the model's own frame, metres: +X its left, +Y up (the floor at 0, the hips at
// 0.927 standing, a flat foot's ankle at 0.071), +Z its front.

const DEG = Math.PI / 180

const flatFoot = (x: number, z: number, y = 0.071, footYaw = 0): LimbTarget => ({
  to: [x, y, z],
  footFlat: true,
  ...(footYaw === 0 ? {} : { footYaw }),
})

// Anatomical ankle orientation relative to neutral 90° shin-foot angle:
//   ankleFlex > 0 = plantarflexion (point toes / tiptoe), < 0 = dorsiflexion (pull toes toward shin)
const flexFoot = (
  x: number,
  y: number,
  z: number,
  ankleFlex = 0,
  ankleYaw = 0,
  pole?: V3
): LimbTarget => ({
  to: [x, y, z],
  ankleFlex,
  ...(ankleYaw === 0 ? {} : { ankleYaw }),
  ...(pole === undefined ? {} : { pole }),
})

const hand = (
  to: V3,
  style: LimbTarget['hand'] = 'relaxed',
  pole?: V3,
  palmDir?: V3,
  elbow?: V3
): LimbTarget => ({
  to,
  hand: style,
  ...(pole === undefined ? {} : { pole }),
  ...(palmDir === undefined ? {} : { palmDir }),
  ...(elbow === undefined ? {} : { elbow }),
})

// Exact forearm side-plank geometry with right elbow glued squarely under right shoulder on mat
const forearmSidePlank = (
  pelvisY: number,
  rollDeg: number,
  pelvisX: number,
  elbowX: number,
  breathe: number,
  legL: LimbTarget,
  legR: LimbTarget
): Pose3D => ({
  pelvis: [pelvisX, pelvisY + breathe * 0.008, 0],
  pelvisRot: [0, 0, rollDeg],
  spine: [0, 0, -2 + breathe * 0.8],
  head: [0, 0, -4],
  legL,
  legR,
  // Right elbow strictly pinned flat on top of mat directly below right shoulder; forearm forward +Z
  armR: hand([elbowX, 0.052, 0.27], 'flat', [-0.1, -1, -0.5], [0, -1, 0], [elbowX, 0.052, 0.01]),
  // Top left hand resting naturally on left hip
  armL: hand([pelvisX - 0.02, pelvisY + 0.14 + breathe * 0.008, 0.06], 'relaxed', [-0.3, 1, -0.35]),
})

export const STUDIO_MOVES = {
  // 1. Eccentric single-leg step-down off 20 cm step (controlled 4s descent, gentle heel tap)
  step_down: {
    duration: 4.4,
    focus: [0, 0.9, 0.06],
    radius: 0.96,
    defaultView: { azimuth: 54, elevation: 12 },
    props: [{ kind: 'step', at: [0, 0, -0.06], width: 0.74, depth: 0.38, height: 0.2 }],
    evalPose: (u) => {
      const p = repCurve(u, 0.62, 0.7, 0.92)
      const shift = smooth5(clamp01(u / 0.14)) * (1 - smooth5(clamp01((u - 0.88) / 0.12)))
      return {
        pelvis: [mix(0.02, 0.055, shift), mix(1.11, 0.87, p), mix(-0.02, -0.1, p)],
        pelvisRot: [mix(4, 18, p), 0, -2 * p],
        spine: [mix(1, 5, p), 0, 2 * p],
        head: [mix(3, -8, p), 0, 0],
        legL: flatFoot(0.11, 0.02, 0.271, 4),
        legR: flexFoot(-0.14, mix(0.32, 0.085, p), mix(0.15, 0.3, p), mix(-14, -28, p)),
        armL: hand([mix(0.28, 0.25, p), mix(1.08, 1.04, p), mix(0.14, 0.44, p)], 'open'),
        armR: hand([mix(-0.28, -0.25, p), mix(1.08, 1.04, p), mix(0.14, 0.44, p)], 'open'),
      }
    },
  },

  // 2. Single-leg eccentric squat to chair (slow 4s sit on one leg, stand smoothly back up)
  single_leg_sit: {
    duration: 4.5,
    focus: [0, 0.74, 0.04],
    radius: 0.92,
    defaultView: { azimuth: 60, elevation: 12 },
    props: [{ kind: 'chair', at: [0, 0, -0.34], facing: 0 }],
    evalPose: (u) => {
      const p = repCurve(u, 0.6, 0.7, 0.92)
      const hipZ = mix(0.18, -0.2, p) - 0.03 * Math.sin(p * Math.PI)
      const hipY = mix(0.91, 0.54, p)
      return {
        pelvis: [0.03 * p, hipY, hipZ],
        pelvisRot: [mix(5, 22, p), 0, 0],
        spine: [mix(2, 6, p), 0, 0],
        head: [mix(0, -14, p), 0, 0],
        legL: flatFoot(0.11, 0.22, 0.071, 5),
        legR: flexFoot(
          -0.13,
          mix(0.18, 0.27, p) + 0.03 * Math.sin(p * Math.PI),
          mix(0.42, 0.56, p),
          -12
        ),
        armL: hand([mix(0.24, 0.2, p), mix(0.96, 0.84, p), mix(0.34, 0.5, p)], 'open'),
        armR: hand([mix(-0.24, -0.2, p), mix(0.96, 0.84, p), mix(0.34, 0.5, p)], 'open'),
      }
    },
  },

  // 3. Seated bent-knee calf raise (soleus machine, smooth ankle dorsiflexion -> plantarflexion)
  calf_seated: {
    duration: 3.8,
    focus: [0, 0.68, 0.16],
    radius: 0.88,
    defaultView: { azimuth: 66, elevation: 13 },
    props: [{ kind: 'calf_machine', at: [0, 0, 0] }],
    evalPose: (u) => {
      const p = repCurve(u, 0.36, 0.5, 0.92)
      const rise = p * 0.115
      return {
        pelvis: [0, 0.54, -0.05],
        pelvisRot: [4, 0, 0],
        spine: [breath(u) * 0.8, 0, 0],
        head: [6, 0, 0],
        legL: flexFoot(0.13, 0.115 + rise, 0.4 + p * 0.02, mix(-18, 38, p)),
        legR: flexFoot(-0.13, 0.115 + rise, 0.4 + p * 0.02, mix(-18, 38, p)),
        armL: hand([0.2, 0.67 + rise, 0.3], 'grip', [0.4, -0.4, -0.8]),
        armR: hand([-0.2, 0.67 + rise, 0.3], 'grip', [-0.4, -0.4, -0.8]),
      }
    },
  },

  // 4. Dead bug — curved alternating arm-sweep & leg-extension arcs, lumbar glued to mat
  dead_bug: {
    duration: 5.2,
    focus: [0, 0.32, 0],
    radius: 0.95,
    defaultView: { azimuth: 56, elevation: 22 },
    props: [{ kind: 'mat', at: [0, 0, 0] }],
    evalPose: (u) => {
      const p1 = u < 0.5 ? repCurve(u * 2, 0.42, 0.56, 0.92) : 0
      const p2 = u >= 0.5 ? repCurve((u - 0.5) * 2, 0.42, 0.56, 0.92) : 0
      const armArc = (sideSign: 1 | -1, ext: number): LimbTarget => {
        const ang = ext * 84 * DEG
        return hand(
          [sideSign * 0.19, 0.14 + 0.52 * Math.cos(ang), -0.4 - 0.52 * Math.sin(ang)],
          'open',
          [sideSign * 0.2, -Math.sin(ang), Math.cos(ang)]
        )
      }
      const legExt = (sideSign: 1 | -1, ext: number): LimbTarget =>
        flexFoot(
          sideSign * 0.13,
          mix(0.52, 0.15, ext) + 0.04 * Math.sin(ext * Math.PI),
          mix(0.46, 0.89, ext),
          mix(-10, 22, ext)
        )
      return {
        pelvis: [0, 0.11, 0.04],
        pelvisRot: [-90, 0, 0],
        spine: [5 + 1.5 * (p1 + p2), 0, 0],
        head: [8, 0, 0],
        legL: legExt(1, p2),
        legR: legExt(-1, p1),
        armL: armArc(1, p1),
        armR: armArc(-1, p2),
      }
    },
  },

  // 5. Forearm side plank with top-leg abduction
  side_plank_abduction: {
    duration: 3.4,
    focus: [0.06, 0.38, 0],
    radius: 0.94,
    defaultView: { azimuth: 16, elevation: 14 },
    props: [{ kind: 'mat', at: [0.06, 0, 0], yaw: 90 }],
    evalPose: (u) => {
      const p = repCurve(u, 0.38, 0.52, 0.92)
      const abd = p * 34 * DEG
      const L = 0.84
      return forearmSidePlank(
        0.36,
        74,
        0,
        -0.46,
        breath(u),
        flexFoot(L * Math.cos(abd - 0.16), 0.36 + L * Math.sin(abd - 0.16) + 0.04, 0, -6),
        flexFoot(0.83, 0.08, 0, -6)
      )
    },
  },

  // 6. Eccentric Nordic hamstring curl (circular knee-pivot arc + soft hand catch)
  nordic_curl: {
    duration: 4.8,
    focus: [0, 0.52, 0.02],
    radius: 0.92,
    defaultView: { azimuth: 76, elevation: 12 },
    props: [
      { kind: 'mat', at: [0, 0, 0.04], length: 1.55 },
      { kind: 'pad', at: [0, 0.14, -0.66] },
    ],
    evalPose: (u) => {
      let thetaDeg: number
      let catchW: number
      if (u < 0.64) {
        const s = smooth5(u / 0.64)
        thetaDeg = mix(4, 72, s)
        catchW = smooth5(clamp01((u - 0.48) / 0.16))
      } else if (u < 0.74) {
        thetaDeg = 72
        catchW = 1
      } else {
        const s = smooth5(clamp01((u - 0.74) / 0.22))
        thetaDeg = mix(72, 4, s)
        catchW = 1 - smooth5(clamp01((u - 0.74) / 0.14))
      }
      const rad = thetaDeg * DEG
      const kneeY = 0.065
      const kneeZ = -0.22
      const L_thigh = 0.42
      const pelvisY = kneeY + L_thigh * Math.cos(rad)
      const pelvisZ = kneeZ + L_thigh * Math.sin(rad)
      const shY = pelvisY + 0.44 * Math.cos(rad)
      const shZ = pelvisZ + 0.44 * Math.sin(rad)
      const readyY = shY - 0.14
      const readyZ = shZ + 0.26
      const handY = mix(readyY, 0.04, catchW)
      const handZ = mix(readyZ, shZ + 0.18, catchW)
      return {
        pelvis: [0, pelvisY, pelvisZ],
        pelvisRot: [thetaDeg, 0, 0],
        spine: [2, 0, 0],
        head: [-thetaDeg * 0.25, 0, 0],
        legL: flexFoot(0.13, 0.095, -0.64, 72),
        legR: flexFoot(-0.13, 0.095, -0.64, 72),
        armL: hand(
          [0.24, handY, handZ],
          catchW > 0.6 ? 'flat' : 'open',
          [0.45, mix(-0.3, 0.55, catchW), -0.75],
          catchW > 0.6 ? [0, -1, 0] : undefined
        ),
        armR: hand(
          [-0.24, handY, handZ],
          catchW > 0.6 ? 'flat' : 'open',
          [-0.45, mix(-0.3, 0.55, catchW), -0.75],
          catchW > 0.6 ? [0, -1, 0] : undefined
        ),
      }
    },
  },

  // 7. Pallof press — athletic semi-squat stance, crisp press out, 2s anti-rotation hold
  pallof_press: {
    duration: 4,
    focus: [-0.12, 0.92, 0.12],
    radius: 0.96,
    defaultView: { azimuth: 32, elevation: 12 },
    props: [{ kind: 'cable', anchor: [-1.05, 1.15, 0.24] }],
    evalPose: (u) => {
      const p = repCurve(u, 0.28, 0.68, 0.92)
      const b = breath(u)
      return {
        pelvis: [0, 0.84 + b * 0.005, 0],
        pelvisRot: [8, 0, 0],
        spine: [b * 0.6, 0, 0],
        head: [-4, 0, 0],
        legL: flatFoot(0.22, 0.02, 0.071, 10),
        legR: flatFoot(-0.22, 0.02, 0.071, -10),
        armL: hand([mix(0.04, 0.03, p), 1.15, mix(0.21, 0.64, p)], 'grip', [0.82, -0.3, -0.45]),
        armR: hand([mix(-0.04, -0.03, p), 1.15, mix(0.21, 0.64, p)], 'grip', [-0.82, -0.3, -0.45]),
      }
    },
  },

  // 8. Pogo hops — ballistic gravity parabola + crisp ankle spring landing absorption
  pogo_hops: {
    duration: 0.72,
    focus: [0, 0.96, 0],
    radius: 0.96,
    defaultView: { azimuth: 46, elevation: 10 },
    props: [],
    evalPose: (u) => {
      let air = 0
      let dip = 0
      let pitchFoot: number
      if (u < 0.3) {
        const s = u / 0.3
        dip = Math.sin(s * Math.PI)
        pitchFoot = smooth5(clamp01((s - 0.55) / 0.45)) * 34
      } else if (u < 0.88) {
        const s = (u - 0.3) / 0.58
        air = 4 * s * (1 - s)
        pitchFoot = 34 + 10 * air
      } else {
        const s = (u - 0.88) / 0.12
        dip = 0.25 * Math.sin(s * Math.PI)
        pitchFoot = (1 - s) * 24
      }
      const jumpH = air * 0.2
      const hipY = 0.925 - dip * 0.065 + jumpH
      const ankleY = 0.071 + jumpH + (pitchFoot > 10 ? 0.03 : 0)
      return {
        pelvis: [0, hipY, 0],
        pelvisRot: [3 + dip * 5, 0, 0],
        spine: [dip * 2, 0, 0],
        head: [-dip * 3, 0, 0],
        legL: flexFoot(0.11, ankleY, 0, pitchFoot, 4),
        legR: flexFoot(-0.11, ankleY, 0, pitchFoot, -4),
        armL: hand([0.24, hipY + 0.11 + air * 0.05, 0.16], 'relaxed', [0.4, -0.2, -0.85]),
        armR: hand([-0.24, hipY + 0.11 + air * 0.05, 0.16], 'relaxed', [-0.4, -0.2, -0.85]),
      }
    },
  },

  // 9. Isometric wall sit
  wall_sit: {
    duration: 4,
    focus: [0, 0.66, 0],
    radius: 0.88,
    defaultView: { azimuth: 64, elevation: 12 },
    props: [{ kind: 'wall', at: [0, 0, -0.34] }],
    evalPose: (u) => {
      const b = breath(u)
      return {
        pelvis: [0, 0.51 + b * 0.004, -0.21],
        pelvisRot: [0, 0, 0],
        spine: [-b * 1.4, 0, 0],
        head: [b * 0.8, 0, 0],
        legL: flatFoot(0.14, 0.24, 0.071, 6),
        legR: flatFoot(-0.14, 0.24, 0.071, -6),
        armL: hand([0.22, 0.56 + b * 0.006, 0.06], 'relaxed', [0.3, -0.3, -0.9]),
        armR: hand([-0.22, 0.56 + b * 0.006, 0.06], 'relaxed', [-0.3, -0.3, -0.9]),
      }
    },
  },

  // 10. Chair triceps dips
  chair_dips: {
    duration: 3.2,
    focus: [0, 0.5, 0.08],
    radius: 0.92,
    defaultView: { azimuth: 62, elevation: 12 },
    props: [{ kind: 'chair', at: [0, 0, -0.36], facing: 0 }],
    evalPose: (u) => {
      const p = repCurve(u, 0.5, 0.6, 0.9)
      return {
        pelvis: [0, mix(0.47, 0.25, p), mix(0.06, 0.1, p)],
        pelvisRot: [mix(4, 10, p), 0, 0],
        spine: [mix(0, 3, p), 0, 0],
        head: [mix(0, -5, p), 0, 0],
        legL: flatFoot(0.13, 0.62, 0.071, 5),
        legR: flatFoot(-0.13, 0.62, 0.071, -5),
        armL: hand([0.22, 0.47, -0.16], 'flat', [0.15, 0.35, -0.92], [0, -1, 0]),
        armR: hand([-0.22, 0.47, -0.16], 'flat', [-0.15, 0.35, -0.92], [0, -1, 0]),
      }
    },
  },

  // 11. Pike push-up
  pike_push_up: {
    duration: 3.4,
    focus: [0, 0.48, -0.04],
    radius: 0.92,
    defaultView: { azimuth: 68, elevation: 12 },
    props: [{ kind: 'mat', at: [0, 0, -0.04] }],
    evalPose: (u) => {
      const p = repCurve(u, 0.5, 0.62, 0.9)
      return {
        pelvis: [0, mix(0.84, 0.72, p), mix(-0.18, -0.04, p)],
        pelvisRot: [mix(128, 136, p), 0, 0],
        spine: [4, 0, 0],
        head: [-6, 0, 0],
        legL: flexFoot(0.14, mix(0.12, 0.14, p), -0.58, mix(-12, -4, p), 0, [0.08, 0, 1]),
        legR: flexFoot(-0.14, mix(0.12, 0.14, p), -0.58, mix(-12, -4, p), 0, [-0.08, 0, 1]),
        armL: hand([0.24, 0.038, 0.44], 'flat', [0.65, 0.5, -0.55], [0, -1, 0]),
        armR: hand([-0.24, 0.038, 0.44], 'flat', [-0.65, 0.5, -0.55], [0, -1, 0]),
      }
    },
  },

  // 12. Prone Y-T-W scapular raises
  prone_ytw: {
    duration: 6.6,
    focus: [0, 0.2, 0.14],
    radius: 0.95,
    defaultView: { azimuth: 32, elevation: 40 },
    props: [{ kind: 'mat', at: [0, 0, 0] }],
    evalPose: (u) => {
      const phase = u * 3
      const idx = Math.floor(phase) % 3
      const local = phase - Math.floor(phase)
      const lift = repCurve(local, 0.3, 0.66, 0.92)
      const shapeY: readonly [V3, V3] = [
        [0.46, 0.1 + lift * 0.24, 0.86],
        [0.2, 1, 0],
      ]
      const shapeT: readonly [V3, V3] = [
        [0.66, 0.1 + lift * 0.22, 0.44],
        [0, 1, -0.2],
      ]
      const shapeW: readonly [V3, V3] = [
        [0.42, 0.1 + lift * 0.24, 0.54],
        [0.6, 0.3, -0.75],
      ]
      const shapes = [shapeY, shapeT, shapeW] as const
      const cur = shapes[idx] ?? shapeY
      const next = shapes[(idx + 1) % 3] ?? shapeY
      const morph = smooth5(clamp01((local - 0.84) / 0.16))
      const armPos = mixV3(cur[0], next[0], morph)
      const pole = mixV3(cur[1], next[1], morph)
      return {
        pelvis: [0, 0.11, 0],
        pelvisRot: [90, 0, 0],
        spine: [-4 - lift * 7, 0, 0],
        head: [4, 0, 0],
        legL: flexFoot(0.12, 0.095, -0.84, 68),
        legR: flexFoot(-0.12, 0.095, -0.84, 68),
        armL: hand(armPos, 'open', pole, [-0.5, -0.6, 0]),
        armR: hand(
          [-armPos[0], armPos[1], armPos[2]],
          'open',
          [-pole[0], pole[1], pole[2]],
          [0.5, -0.6, 0]
        ),
      }
    },
  },

  // 13. Hollow body hold
  hollow_hold: {
    duration: 4,
    focus: [0, 0.28, 0],
    radius: 0.96,
    defaultView: { azimuth: 66, elevation: 14 },
    props: [{ kind: 'mat', at: [0, 0, 0] }],
    evalPose: (u) => {
      const b = breath(u)
      return {
        pelvis: [0, 0.11, 0],
        pelvisRot: [-82 + b * 1.2, 0, 0],
        spine: [28 + b * 2, 0, 0],
        head: [18 + b * 1.2, 0, 0],
        legL: flexFoot(0.09, 0.28 + b * 0.018, 0.84, 42),
        legR: flexFoot(-0.09, 0.28 + b * 0.018, 0.84, 42),
        armL: hand([0.16, 0.44 + b * 0.018, -0.86], 'open', [0.2, -1, 0]),
        armR: hand([-0.16, 0.44 + b * 0.018, -0.86], 'open', [-0.2, -1, 0]),
      }
    },
  },

  // 14. High-knee march in place
  march: {
    duration: 1.45,
    focus: [0, 0.9, 0],
    radius: 0.92,
    defaultView: { azimuth: 52, elevation: 10 },
    props: [],
    evalPose: (u) => {
      const a = u * Math.PI * 2
      const legWave = (side: 1 | -1, phase: number): LimbTarget => {
        const s = Math.sin(phase)
        const lift = Math.max(0, s)
        const liftEase = smooth5(lift)
        return flexFoot(
          side * 0.115,
          0.071 + liftEase * 0.44,
          liftEase * 0.36,
          -10 * liftEase,
          side * 4 * (1 - liftEase)
        )
      }
      const swing = Math.sin(a)
      const bounce = Math.abs(Math.sin(a)) * 0.025
      return {
        pelvis: [-swing * 0.026, 0.915 + bounce, 0],
        pelvisRot: [2, -swing * 4, swing * 2],
        spine: [0, swing * 8, 0],
        head: [0, -swing * 4, 0],
        legL: legWave(1, a),
        legR: legWave(-1, a + Math.PI),
        armL: hand(
          [0.23, 1.04 - swing * 0.12, 0.06 - swing * 0.24],
          'relaxed',
          [0.25, -0.45, -0.85]
        ),
        armR: hand(
          [-0.23, 1.04 + swing * 0.12, 0.06 + swing * 0.24],
          'relaxed',
          [-0.25, -0.45, -0.85]
        ),
      }
    },
  },

  // 15. Pendulum leg swings
  leg_swings: {
    duration: 1.9,
    focus: [0, 0.88, 0.04],
    radius: 0.96,
    defaultView: { azimuth: 76, elevation: 10 },
    props: [{ kind: 'chair', at: [-0.5, 0, 0.08], facing: -90 }],
    evalPose: (u) => {
      const a = u * Math.PI * 2
      const theta = (5 + 43 * Math.sin(a)) * DEG
      const L = 0.81
      const ankleY = 0.92 - L * Math.cos(theta)
      const ankleZ = L * Math.sin(theta)
      const vel = Math.cos(a)
      return {
        pelvis: [-0.02, 0.92, 0],
        pelvisRot: [(-theta / DEG) * 0.12, 0, 0],
        spine: [(theta / DEG) * 0.08, 0, 0],
        head: [0, 0, 0],
        legR: flatFoot(-0.11, 0, 0.071, -4),
        legL: flexFoot(0.13, ankleY, ankleZ, 12 + vel * 6),
        armR: hand([-0.3, 0.9, 0.08], 'flat', [-0.6, -0.3, -0.7], [0, -1, 0]),
        armL: hand([0.28, 0.91, -ankleZ * 0.3], 'relaxed'),
      }
    },
  },

  // 16. Standing quad stretch
  quad_stretch: {
    duration: 4,
    focus: [0, 0.88, 0],
    radius: 0.92,
    defaultView: { azimuth: 72, elevation: 10 },
    props: [{ kind: 'chair', at: [-0.5, 0, 0.08], facing: -90 }],
    evalPose: (u) => {
      const b = 0.5 + 0.5 * breath(u)
      const heelY = mix(0.75, 0.8, b)
      const heelZ = mix(-0.23, -0.2, b)
      return {
        pelvis: [-0.02, 0.92, b * 0.012],
        pelvisRot: [mix(2, -1, b), 0, 0],
        spine: [-b * 2, 0, 0],
        head: [0, 0, 0],
        legR: flatFoot(-0.11, 0, 0.071, -4),
        legL: flexFoot(0.11, heelY, heelZ, 48),
        armR: hand([-0.3, 0.9, 0.08], 'flat', [-0.6, -0.3, -0.7], [0, -1, 0]),
        armL: hand([0.14, heelY, heelZ], 'grip', [0.35, -0.2, -0.9]),
      }
    },
  },

  // 17. Wall calf stretch
  calf_wall: {
    duration: 4.2,
    focus: [0, 0.86, 0.1],
    radius: 0.96,
    defaultView: { azimuth: 76, elevation: 11 },
    props: [{ kind: 'wall', at: [0, 0, 0.7] }],
    evalPose: (u) => {
      const p = 0.5 - 0.5 * Math.cos(u * Math.PI * 2)
      return {
        pelvis: [0, mix(0.84, 0.81, p), mix(0.02, 0.11, p)],
        pelvisRot: [mix(20, 25, p), 0, 0],
        spine: [0, 0, 0],
        head: [mix(-8, -11, p), 0, 0],
        legL: flatFoot(0.12, 0.3, 0.071, 2),
        legR: flatFoot(-0.12, -0.5, 0.071, -2),
        armL: hand([0.2, 1.24, 0.64], 'flat', [0.4, -0.5, -0.72], [0, 0, 1]),
        armR: hand([-0.2, 1.24, 0.64], 'flat', [-0.4, -0.5, -0.72], [0, 0, 1]),
      }
    },
  },
} as const satisfies Record<string, StudioMove>

export type StudioMoveId = keyof typeof STUDIO_MOVES
export const isStudioMove = (id: string): id is StudioMoveId =>
  Rec.has<string, StudioMove>(STUDIO_MOVES, id)
