import {
  ACESFilmicToneMapping,
  Bone,
  BoxGeometry,
  BufferGeometry,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Euler,
  Group,
  HemisphereLight,
  Matrix4,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PMREMGenerator,
  Quaternion,
  Scene,
  ShadowMaterial,
  SkinnedMesh,
  SRGBColorSpace,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { Object3D, Texture } from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clone as cloneSkinned } from 'three/examples/jsm/utils/SkeletonUtils.js'

import { studioPoseAt } from '../../strength/studio-types.ts'
import type {
  HandStyle,
  LimbTarget,
  Pose3D,
  StudioMove,
  StudioProp,
  V3,
} from '../../strength/studio-types.ts'

// The studio moves (strength/studio-moves.ts) done by a 3D mannequin in the manner of Garmin
// Connect's animations: a smooth dark-pewter body, an orange t-shirt, black shorts, running shoes
// with white soles, on white with a soft shadow and a studio's reflections. The body is MakeHuman's
// rigged human (public/models/garmin-mannequin.glb, scripts/build-mannequin.py), its 66 bones
// turned each frame to the move's pose: the pelvis placed, the spine and the neck curved over
// their bones, each leg and arm solved toward its ankle or wrist (an elbow pinned where a plank
// puts it), the foot set from the shin it hangs from, the fingers relaxed, closed or flat. One
// WebGL renderer for every figure on the page, each drawn into its own canvas, framed on what its
// move reaches; the ones off screen left alone, a paused or still one drawn once.

const MODEL_URL = '/models/garmin-mannequin.glb'
const FOV = 28
const DEG = Math.PI / 180
const Y_UP = new Vector3(0, 1, 0)
const X_LEFT = new Vector3(1, 0, 0)
const Z_FWD = new Vector3(0, 0, 1)

const vec = (v: V3) => new Vector3(v[0], v[1], v[2])

const linear = (hex: number) => {
  const c = new Color(hex)
  return `vec3(${c.r.toFixed(4)}, ${c.g.toFixed(4)}, ${c.b.toFixed(4)})`
}

// Per-pixel anti-aliased Garmin garment shader (color + roughness + metalness + clearcoat)
const GARMIN_GARMENT_GLSL = /* glsl */ `
struct Garment {
  vec3 color;
  float roughness;
  float metalness;
  float clearcoat;
};

float aaStep(float edge, float val) {
  float w = max(fwidth(val), 0.0012);
  return smoothstep(edge - w, edge + w, val);
}

Garment garminGarment(vec3 p) {
  float ax = abs(p.x);
  // Base: Garmin glossy dark-pewter studio mannequin skin
  Garment g = Garment(${linear(0x52555b)}, 0.25, 0.12, 0.42);

  // Running shoes (curved ankle collar, satin charcoal upper, crisp white cushioned midsole)
  float collar = 0.084 + 0.014 * smoothstep(0.02, 0.085, p.z) + 0.008 * smoothstep(-0.01, -0.04, p.z);
  float inShoe = (1.0 - aaStep(collar, p.y)) * (1.0 - aaStep(0.32, ax));
  if (inShoe > 0.001) {
    float soleH = 0.023 + 0.004 * smoothstep(-0.02, 0.05, -p.z);
    float isSole = 1.0 - aaStep(soleH, p.y);
    float isTread = 1.0 - aaStep(0.0045, p.y);
    float isHeel = smoothstep(0.01, -0.02, p.z) * smoothstep(0.028, 0.055, p.y) * (1.0 - aaStep(0.072, p.y));
    vec3 upperCol = mix(${linear(0x212328)}, ${linear(0x63676e)}, isHeel * 0.65);
    vec3 soleCol = mix(${linear(0xeeede8)}, ${linear(0x2b2d32)}, isTread);
    vec3 shoeCol = mix(upperCol, soleCol, isSole);
    g.color = mix(g.color, shoeCol, inShoe);
    g.roughness = mix(g.roughness, mix(0.58, 0.72, isSole), inShoe);
    g.metalness = mix(g.metalness, 0.04, inShoe);
    g.clearcoat = mix(g.clearcoat, 0.05, inShoe);
  }

  // Athletic shorts (matte charcoal-black with Garmin's signature medium-grey hem trim)
  float hem = 0.728 + 0.010 * smoothstep(0.10, 0.19, ax);
  float inShorts = aaStep(hem, p.y) * (1.0 - aaStep(0.968, p.y)) * (1.0 - aaStep(0.245, ax));
  if (inShorts > 0.001) {
    float isTrim = 1.0 - aaStep(hem + 0.014, p.y);
    vec3 col = mix(${linear(0x1b1c20)}, ${linear(0x52565e)}, isTrim);
    g.color = mix(g.color, col, inShorts);
    g.roughness = mix(g.roughness, 0.86, inShorts);
    g.metalness = mix(g.metalness, 0.0, inShorts);
    g.clearcoat = mix(g.clearcoat, 0.0, inShorts);
  }

  // Athletic orange t-shirt (crew neck, short sleeves to mid-bicep, hem over waistband)
  float neckY = 1.464 - 0.032 * smoothstep(0.02, 0.095, p.z) + 0.014 * smoothstep(-0.01, -0.055, p.z);
  float neckR = length(vec2(p.x, (p.z - 0.028) * 1.15));
  float inNeck = aaStep(neckY, p.y) * (1.0 - aaStep(0.088, neckR));
  float alongArm = (ax - 0.201) * 0.6665 + (p.y - 1.379) * -0.7455;
  float torsoZone = aaStep(0.958, p.y) * (1.0 - aaStep(1.495, p.y)) * (1.0 - aaStep(0.215, ax));
  float sleeveZone = aaStep(0.155, ax) * aaStep(1.16, p.y) * (1.0 - aaStep(0.130, alongArm));
  float inShirt = clamp(max(torsoZone, sleeveZone) * (1.0 - inNeck), 0.0, 1.0);
  if (inShirt > 0.001) {
    float collarEdge = smoothstep(0.088, 0.100, neckR) * (1.0 - smoothstep(0.100, 0.112, neckR)) * aaStep(neckY - 0.015, p.y);
    vec3 shirtCol = mix(${linear(0xf06514)}, ${linear(0xc84c08)}, collarEdge * 0.45);
    g.color = mix(g.color, shirtCol, inShirt);
    g.roughness = mix(g.roughness, 0.84, inShirt);
    g.metalness = mix(g.metalness, 0.0, inShirt);
    g.clearcoat = mix(g.clearcoat, 0.0, inShirt);
  }

  return g;
}
`

const createBodyMaterial = () => {
  const mat = new MeshPhysicalMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 1,
    clearcoat: 1,
    clearcoatRoughness: 0.24,
    envMapIntensity: 0.9,
  })
  mat.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;')
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>\nvarying vec3 vRest;\n${GARMIN_GARMENT_GLSL}`
      )
      .replace(
        '#include <color_fragment>',
        '#include <color_fragment>\nGarment _g = garminGarment(vRest);\ndiffuseColor.rgb = _g.color;'
      )
      .replace(
        '#include <roughnessmap_fragment>',
        '#include <roughnessmap_fragment>\nroughnessFactor = _g.roughness;'
      )
      .replace(
        '#include <metalnessmap_fragment>',
        '#include <metalnessmap_fragment>\nmetalnessFactor = _g.metalness;'
      )
      .replace(
        '#include <lights_physical_fragment>',
        '#include <lights_physical_fragment>\nmaterial.clearcoat = _g.clearcoat; material.clearcoatRoughness = 0.24;'
      )
  }
  return mat
}

// Shared studio materials
let bodyMaterial: MeshPhysicalMaterial | null = null
const getBodyMaterial = () => (bodyMaterial ??= createBodyMaterial())

const MAT_FRAME_WHITE = new MeshStandardMaterial({
  color: 0xe6e7eb,
  roughness: 0.55,
  metalness: 0.08,
})
const MAT_PAD_DARK = new MeshStandardMaterial({ color: 0x2b2d33, roughness: 0.72, metalness: 0.04 })
const MAT_CHAIR_SEAT = new MeshStandardMaterial({
  color: 0xd4d7dd,
  roughness: 0.65,
  metalness: 0.04,
})
const MAT_CHAIR_FRAME = new MeshStandardMaterial({
  color: 0x3b3e46,
  roughness: 0.45,
  metalness: 0.35,
})
const MAT_STEP = new MeshStandardMaterial({ color: 0x26282e, roughness: 0.75, metalness: 0.05 })
const MAT_WALL = new MeshStandardMaterial({ color: 0xf1f2f5, roughness: 0.92, metalness: 0 })
const MAT_MAT = new MeshStandardMaterial({ color: 0xe4e7ec, roughness: 0.9, metalness: 0 })
const MAT_STEEL = new MeshStandardMaterial({ color: 0xc5c9d0, roughness: 0.28, metalness: 0.72 })
// Iconic Garmin cobalt-blue dumbbell coating
const MAT_DUMBBELL_BLUE = new MeshStandardMaterial({
  color: 0x3e51e6,
  roughness: 0.48,
  metalness: 0.08,
})
const MAT_CABLE = new MeshStandardMaterial({ color: 0x2c3240, roughness: 0.45, metalness: 0.35 })

// --- Vector & quaternion helpers

const basis = (y: Vector3, x: Vector3): Quaternion => {
  const yy = y.clone().normalize()
  let xx = x.clone().sub(yy.clone().multiplyScalar(x.dot(yy)))
  if (xx.lengthSq() < 1e-8) {
    const other = Math.abs(yy.y) < 0.9 ? Y_UP : X_LEFT
    xx = other.clone().sub(yy.clone().multiplyScalar(other.dot(yy)))
  }
  xx.normalize()
  const zz = new Vector3().crossVectors(xx, yy)
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(xx, yy, zz))
}

const turn = (y: Vector3, x: Vector3, y0: Vector3, x0: Vector3) =>
  basis(y, x).multiply(basis(y0, x0).invert())

const across = (v: Vector3, axis: Vector3) => {
  const a = axis.clone().normalize()
  return v.clone().sub(a.multiplyScalar(v.dot(a)))
}

const alignCylinder = (mesh: Mesh, a: Vector3, b: Vector3) => {
  mesh.position.copy(a).lerp(b, 0.5)
  const dir = b.clone().sub(a)
  const len = dir.length()
  mesh.scale.set(1, Math.max(0.001, len), 1)
  if (len > 1e-6) {
    mesh.quaternion.setFromUnitVectors(Y_UP, dir.normalize())
  }
}

// --- The 66-bone MakeHuman athletic rig solver

interface RestBone {
  readonly bone: Object3D
  readonly position: Vector3
  readonly quaternion: Quaternion
  readonly worldPos: Vector3
  readonly worldQuat: Quaternion
}

type Side = 'L' | 'R'

const SPINE_BONES = [
  ['spine05', 0.15],
  ['spine04', 0.2],
  ['spine03', 0.24],
  ['spine02', 0.22],
  ['spine01', 0.19],
] as const

const HEAD_BONES = [
  ['neck01', 0.25],
  ['neck02', 0.3],
  ['head', 0.45],
] as const

// Finger curl angles in degrees per phalanx [proximal, middle, distal]
const FINGER_CURLS: Record<HandStyle, readonly [number, number, number]> = {
  relaxed: [16, 24, 16],
  grip: [72, 88, 55],
  flat: [0, 0, 0],
  open: [4, 6, 4],
}

export class StudioRig {
  readonly root = new Group()
  private readonly rest = new Map<string, RestBone>()
  private readonly hipMid0: Vector3
  private readonly rootOffset0: Vector3
  private readonly fingerCurls = new Map<string, Record<HandStyle, Quaternion>>()
  private readonly handForward0: Record<Side, Vector3>
  private readonly palmDir0: Record<Side, Vector3>

  constructor(templateModel: Object3D) {
    const body = cloneSkinned(templateModel)
    this.root.add(body)
    const mat = getBodyMaterial()
    body.traverse((obj) => {
      if (obj instanceof SkinnedMesh) {
        obj.material = mat
        obj.castShadow = true
        obj.frustumCulled = false
      }
    })
    this.root.updateMatrixWorld(true)
    body.traverse((obj) => {
      if (!(obj instanceof Bone)) {
        return
      }
      this.rest.set(obj.name, {
        bone: obj,
        position: obj.position.clone(),
        quaternion: obj.quaternion.clone(),
        worldPos: obj.getWorldPosition(new Vector3()),
        worldQuat: obj.getWorldQuaternion(new Quaternion()),
      })
    })

    const hipL = this.restOf('upperleg01_L').worldPos
    const hipR = this.restOf('upperleg01_R').worldPos
    this.hipMid0 = hipL.clone().lerp(hipR, 0.5)
    this.rootOffset0 = this.restOf('root').worldPos.clone().sub(this.hipMid0)

    this.handForward0 = {
      L: this.restOf('finger3_1_L')
        .worldPos.clone()
        .sub(this.restOf('wrist_L').worldPos)
        .normalize(),
      R: this.restOf('finger3_1_R')
        .worldPos.clone()
        .sub(this.restOf('wrist_R').worldPos)
        .normalize(),
    }
    this.palmDir0 = {
      L: this.computePalmDir0('L'),
      R: this.computePalmDir0('R'),
    }
    this.precomputeFingers()
  }

  private computePalmDir0(side: Side): Vector3 {
    const w = this.restOf(`wrist_${side}`).worldPos
    const index = this.restOf(`finger2_1_${side}`).worldPos.clone().sub(w)
    const pinky = this.restOf(`finger5_1_${side}`).worldPos.clone().sub(w)
    // Cross order so palm points downward (-Y) in the rest A-pose
    const n =
      side === 'L'
        ? new Vector3().crossVectors(pinky, index)
        : new Vector3().crossVectors(index, pinky)
    return n.normalize()
  }

  private precomputeFingers() {
    for (const side of ['L', 'R'] as const) {
      const palm = this.palmDir0[side]
      for (let f = 1; f <= 5; f++) {
        for (let p = 1; p <= 3; p++) {
          const name = `finger${f}_${p}_${side}`
          const r = this.rest.get(name)
          if (r === undefined) {
            continue
          }
          const next = this.rest.get(`finger${f}_${p + 1}_${side}`)
          const prev = this.rest.get(`finger${f}_${p - 1}_${side}`)
          const along =
            next === undefined
              ? (prev?.worldPos.clone().negate().add(r.worldPos) ?? this.handForward0[side].clone())
              : next.worldPos.clone().sub(r.worldPos)
          if (along.lengthSq() < 1e-8) {
            continue
          }
          const worldAxis = new Vector3().crossVectors(along.normalize(), palm).normalize()
          const localAxis = worldAxis.applyQuaternion(r.worldQuat.clone().invert()).normalize()
          const isThumb = f === 1
          const make = (style: HandStyle) => {
            const deg = (FINGER_CURLS[style][p - 1] ?? 0) * (isThumb ? 0.45 : 1)
            return r.quaternion
              .clone()
              .multiply(new Quaternion().setFromAxisAngle(localAxis, deg * DEG))
          }
          this.fingerCurls.set(name, {
            relaxed: make('relaxed'),
            grip: make('grip'),
            flat: make('flat'),
            open: make('open'),
          })
        }
      }
    }
  }

  private restOf(name: string): RestBone {
    const r = this.rest.get(name)
    if (r === undefined) {
      throw new Error(`mannequin: no bone ${name}`)
    }
    return r
  }

  private length(from: string, to: string) {
    return this.restOf(from).worldPos.distanceTo(this.restOf(to).worldPos)
  }

  private setWorldQuat(name: string, worldQuat: Quaternion) {
    const { bone } = this.restOf(name)
    const parentQuat = bone.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion()
    bone.quaternion.copy(parentQuat.invert().multiply(worldQuat))
    bone.updateMatrixWorld(true)
  }

  private aim(name: string, dir: Vector3, pole: Vector3, pole0: Vector3, childName: string) {
    const r = this.restOf(name)
    const y0 = this.restOf(childName).worldPos.clone().sub(r.worldPos)
    this.setWorldQuat(name, turn(dir, pole, y0, pole0).multiply(r.worldQuat))
  }

  private solve2Bone(
    rootPos: Vector3,
    target: Vector3,
    l1: number,
    l2: number,
    pole: Vector3
  ): Vector3 {
    const toward = target.clone().sub(rootPos)
    const rawDist = toward.length()
    const minD = Math.abs(l1 - l2) + 0.008
    const maxD = (l1 + l2) * 0.999
    const d = Math.min(Math.max(rawDist, minD), maxD)
    if (rawDist > 1e-6) {
      toward.divideScalar(rawDist)
    } else {
      toward.set(0, -1, 0)
    }
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    const height = Math.sqrt(Math.max(0, l1 * l1 - along * along))
    let out = across(pole, toward)
    if (out.lengthSq() < 1e-8) {
      out = across(Math.abs(toward.y) < 0.9 ? Y_UP : Z_FWD, toward)
    }
    out.normalize()
    return rootPos.clone().addScaledVector(toward, along).addScaledVector(out, height)
  }

  // World position of a bone right after posing (used by dynamic props: dumbbells, barbell, cable)
  worldPositionOf(name: string): Vector3 {
    return this.restOf(name).bone.getWorldPosition(new Vector3())
  }

  worldQuaternionOf(name: string): Quaternion {
    return this.restOf(name).bone.getWorldQuaternion(new Quaternion())
  }

  pose(p: Pose3D) {
    // 1. Reset every bone to its clean rest transform
    for (const r of this.rest.values()) {
      r.bone.position.copy(r.position)
      r.bone.quaternion.copy(r.quaternion)
    }
    this.root.updateMatrixWorld(true)

    // 2. Pelvis 6-DOF placement (YXZ Euler: yaw -> pitch -> roll)
    const pelvisWorld = new Quaternion().setFromEuler(
      new Euler(p.pelvisRot[0] * DEG, p.pelvisRot[1] * DEG, p.pelvisRot[2] * DEG, 'YXZ')
    )
    const rootBone = this.restOf('root')
    this.setWorldQuat('root', pelvisWorld.clone().multiply(rootBone.worldQuat))
    const rootPosWorld = vec(p.pelvis).add(this.rootOffset0.clone().applyQuaternion(pelvisWorld))
    const rootParent = rootBone.bone.parent
    if (rootParent !== null) {
      rootBone.bone.position.copy(rootParent.worldToLocal(rootPosWorld))
    }
    rootBone.bone.updateMatrixWorld(true)

    // 3. Articulated 5-bone spine curvature
    let runningWorld = pelvisWorld.clone()
    for (const [bName, weight] of SPINE_BONES) {
      const r = this.restOf(bName)
      const delta = new Quaternion().setFromEuler(
        new Euler(
          p.spine[0] * weight * DEG,
          p.spine[1] * weight * DEG,
          p.spine[2] * weight * DEG,
          'YXZ'
        )
      )
      runningWorld = runningWorld.clone().multiply(delta)
      this.setWorldQuat(bName, runningWorld.clone().multiply(r.worldQuat))
    }
    const chestWorld = runningWorld.clone()

    // 4. Articulated neck + head gaze
    let headRunning = chestWorld.clone()
    for (const [bName, weight] of HEAD_BONES) {
      const r = this.restOf(bName)
      const delta = new Quaternion().setFromEuler(
        new Euler(
          p.head[0] * weight * DEG,
          p.head[1] * weight * DEG,
          p.head[2] * weight * DEG,
          'YXZ'
        )
      )
      headRunning = headRunning.clone().multiply(delta)
      this.setWorldQuat(bName, headRunning.clone().multiply(r.worldQuat))
    }

    // 5. Solve legs (with natural athletic pole + foot alignment)
    this.solveLeg('L', p.legL, pelvisWorld)
    this.solveLeg('R', p.legR, pelvisWorld)

    // 6. Auto-elevate clavicles when arms lift overhead, then solve arms + hands
    this.solveArm('L', p.armL, chestWorld)
    this.solveArm('R', p.armR, chestWorld)
  }

  private solveLeg(side: Side, target: LimbTarget, pelvisWorld: Quaternion) {
    const thigh = `upperleg01_${side}`
    const shin = `lowerleg01_${side}`
    const foot = `foot_${side}`
    const hipPos = this.restOf(thigh).bone.getWorldPosition(new Vector3())
    const ankleTarget = vec(target.to)

    // Default pole: trunk-forward with a natural slight 10° outward knee tracking
    const sign = side === 'L' ? 1 : -1
    const defaultPole = new Vector3(sign * 0.16, 0, 1).applyQuaternion(pelvisWorld).normalize()
    const pole = target.pole === undefined ? defaultPole : vec(target.pole).normalize()

    const kneePos = this.solve2Bone(
      hipPos,
      ankleTarget,
      this.length(thigh, shin),
      this.length(shin, foot),
      pole
    )
    // Exact singularity-free knee hinge axis (matches solve2Bone plane for every bend 0°..180°)
    const toward = ankleTarget.clone().sub(hipPos)
    if (toward.lengthSq() > 1e-12) {
      toward.normalize()
    } else {
      toward.set(0, -1, 0)
    }
    let bendDir = across(pole, toward)
    if (bendDir.lengthSq() < 1e-8) {
      bendDir = across(Math.abs(toward.y) < 0.9 ? Y_UP : Z_FWD, toward)
    }
    bendDir.normalize()
    const hingeAxis = toward.clone().cross(bendDir).normalize()

    // Anatomical front of thigh (quadriceps) and front of shin (patella / shoelaces side)
    const thighFront = hipPos.clone().sub(kneePos).cross(hingeAxis).normalize()
    const shinUp = kneePos.clone().sub(ankleTarget).normalize()
    const shinFront = shinUp.clone().cross(hingeAxis).normalize()

    // Aim thigh and shin with exact anatomical fronts (zero twist singularities even at 150° knee bend)
    this.aim(thigh, kneePos.clone().sub(hipPos), thighFront, Z_FWD, shin)
    this.aim(shin, ankleTarget.clone().sub(kneePos), shinFront, Z_FWD, foot)

    // Orient running shoe strictly anatomically from the solved shin (impossible to flip backwards!)
    let footUp: Vector3
    let footFwd: Vector3
    if (target.footFlat === true) {
      // Glued flat on horizontal floor/step/chair, aligned with pelvis facing + optional turnout yaw
      footUp = Y_UP.clone()
      const pf = Z_FWD.clone().applyQuaternion(pelvisWorld)
      const horiz = new Vector3(pf.x, 0, pf.z)
      if (horiz.lengthSq() < 1e-4) {
        horiz.set(shinFront.x, 0, shinFront.z)
      }
      if (horiz.lengthSq() < 1e-4) {
        horiz.copy(Z_FWD)
      }
      horiz.normalize()
      if (target.footYaw !== undefined && target.footYaw !== 0) {
        horiz.applyAxisAngle(Y_UP, target.footYaw * DEG)
      }
      footFwd = horiz
    } else {
      // Rotate neutral 90° foot around medial-lateral ankle axis by ankleFlex:
      //   +deg = plantarflexion (point toes away from shin), -deg = dorsiflexion (toes toward shin)
      const flexRad = (target.ankleFlex ?? 0) * DEG
      const c = Math.cos(flexRad)
      const s = Math.sin(flexRad)
      footFwd = shinFront.clone().multiplyScalar(c).addScaledVector(shinUp, -s).normalize()
      footUp = shinUp.clone().multiplyScalar(c).addScaledVector(shinFront, s).normalize()
      if (target.ankleYaw !== undefined && target.ankleYaw !== 0) {
        const yawQ = new Quaternion().setFromAxisAngle(shinUp, target.ankleYaw * DEG)
        footFwd.applyQuaternion(yawQ)
        footUp.applyQuaternion(yawQ)
      }
    }

    const restFoot = this.restOf(foot)
    this.setWorldQuat(foot, turn(footUp, footFwd, Y_UP, Z_FWD).multiply(restFoot.worldQuat))
  }

  private solveArm(side: Side, target: LimbTarget, chestWorld: Quaternion) {
    const sign = side === 'L' ? 1 : -1
    const clavicleName = `clavicle_${side}`
    const upper = `upperarm01_${side}`
    const lower = `lowerarm01_${side}`
    const wrist = `wrist_${side}`
    const wristTarget = vec(target.to)

    // Subtle natural clavicle elevation when the arm lifts above shoulder height
    const shPos0 = this.restOf(upper).bone.getWorldPosition(new Vector3())
    const toWristLocal = wristTarget
      .clone()
      .sub(shPos0)
      .applyQuaternion(chestWorld.clone().invert())
    const elevAngle = Math.atan2(toWristLocal.y, Math.hypot(toWristLocal.x, toWristLocal.z))
    if (elevAngle > 0.15) {
      const lift = Math.min(18, (elevAngle - 0.15) * 14) * DEG
      const clavicleRest = this.restOf(clavicleName)
      const liftQuat = new Quaternion().setFromAxisAngle(
        Z_FWD.clone().applyQuaternion(chestWorld),
        sign * lift
      )
      this.setWorldQuat(
        clavicleName,
        liftQuat.multiply(chestWorld).multiply(clavicleRest.worldQuat)
      )
    }

    const shoulderPos = this.restOf(upper).bone.getWorldPosition(new Vector3())
    // Default pole: natural back-and-slightly-outward elbow in chest frame
    const defaultPole = new Vector3(sign * 0.35, -0.15, -1).applyQuaternion(chestWorld).normalize()
    const pole = target.pole === undefined ? defaultPole : vec(target.pole).normalize()

    let elbowPos: Vector3
    let effectiveWrist = wristTarget
    if (target.elbow === undefined) {
      elbowPos = this.solve2Bone(
        shoulderPos,
        wristTarget,
        this.length(upper, lower),
        this.length(lower, wrist),
        pole
      )
    } else {
      // Exact world-pinned elbow (e.g., forearm side plank & Copenhagen elbow planted on mat)
      const pinned = vec(target.elbow)
      const upperLen = this.length(upper, lower)
      const lowerLen = this.length(lower, wrist)
      const shToElb = pinned.clone().sub(shoulderPos)
      const d = shToElb.length()
      elbowPos =
        d > 1e-5
          ? shoulderPos.clone().addScaledVector(shToElb.divideScalar(d), Math.min(d, upperLen))
          : pinned
      const elbToWr = wristTarget.clone().sub(elbowPos)
      const dw = elbToWr.length()
      effectiveWrist =
        dw > 1e-5
          ? elbowPos.clone().addScaledVector(elbToWr.divideScalar(dw), lowerLen)
          : wristTarget
    }

    const back0 = new Vector3(0, 0, -1)
    // Derive pole cleanly from actual triangle when elbow is pinned
    const pinnedPole = across(
      elbowPos.clone().sub(shoulderPos),
      effectiveWrist.clone().sub(shoulderPos)
    )
    const aimPole =
      target.elbow === undefined || pinnedPole.lengthSq() <= 1e-6 ? pole : pinnedPole.normalize()
    this.aim(upper, elbowPos.clone().sub(shoulderPos), aimPole, back0, lower)
    this.aim(lower, effectiveWrist.clone().sub(elbowPos), aimPole, back0, wrist)

    // Orient hand + fingers cleanly
    const style: HandStyle = target.hand ?? 'relaxed'
    const forearmDir = effectiveWrist.clone().sub(elbowPos).normalize()
    const wristRest = this.restOf(wrist)
    if (target.palmDir !== undefined) {
      const palm = vec(target.palmDir).normalize()
      // If flat on floor/chair, fingers extend forward along horizontal projection of forearm (or chest forward)
      let handFwd = forearmDir.clone()
      if (style === 'flat') {
        const horiz = across(forearmDir, palm)
        if (horiz.lengthSq() > 0.04) {
          handFwd = horiz.normalize()
        } else {
          const chestFwd = across(Z_FWD.clone().applyQuaternion(chestWorld), palm)
          handFwd =
            chestFwd.lengthSq() > 1e-4 ? chestFwd.normalize() : across(Z_FWD, palm).normalize()
        }
      }
      this.setWorldQuat(
        wrist,
        turn(handFwd, palm, this.handForward0[side], this.palmDir0[side]).multiply(
          wristRest.worldQuat
        )
      )
    }

    // Apply finger curls
    for (let f = 1; f <= 5; f++) {
      for (let p = 1; p <= 3; p++) {
        const name = `finger${f}_${p}_${side}`
        const curls = this.fingerCurls.get(name)
        const r = this.rest.get(name)
        if (curls !== undefined && r !== undefined) {
          r.bone.quaternion.copy(curls[style])
          r.bone.updateMatrixWorld(true)
        }
      }
    }
  }
}

// --- Garmin-style minimalist studio props

interface DynamicProp {
  readonly kind: StudioProp['kind']
  readonly object: Object3D
  readonly prop: StudioProp
  readonly cableMesh?: Mesh
  readonly handleMesh?: Object3D
  readonly kneePad?: Object3D
}

const buildChair = (at: V3, facingDeg: number): Object3D => {
  const g = new Group()
  g.position.set(at[0], at[1], at[2])
  g.rotation.y = facingDeg * DEG
  const w = 0.44
  const d = 0.42
  const seatY = 0.46
  const backH = 0.42

  // Contoured matte seat cushion
  const seat = new Mesh(new BoxGeometry(w, 0.036, d), MAT_CHAIR_SEAT)
  seat.position.set(0, seatY - 0.018, 0)
  seat.castShadow = true
  seat.receiveShadow = true
  g.add(seat)

  // Curved-feel backrest panel (at -Z back edge of seat)
  const back = new Mesh(new BoxGeometry(w - 0.02, 0.24, 0.028), MAT_CHAIR_SEAT)
  back.position.set(0, seatY + backH - 0.13, -d / 2 + 0.014)
  back.castShadow = true
  g.add(back)

  // Slim tubular steel legs + backrest uprights
  const legGeo = new CylinderGeometry(0.013, 0.011, seatY - 0.03, 12)
  const postGeo = new CylinderGeometry(0.012, 0.012, backH - 0.02, 12)
  for (const sx of [-1, 1]) {
    const x = sx * (w / 2 - 0.03)
    for (const sz of [-1, 1]) {
      const z = sz * (d / 2 - 0.03)
      const leg = new Mesh(legGeo, MAT_CHAIR_FRAME)
      leg.position.set(x, (seatY - 0.03) / 2, z)
      leg.castShadow = true
      g.add(leg)
    }
    const post = new Mesh(postGeo, MAT_CHAIR_FRAME)
    post.position.set(x, seatY + (backH - 0.02) / 2, -d / 2 + 0.014)
    post.castShadow = true
    g.add(post)
  }
  return g
}

const buildBench = (
  at: V3,
  length: number,
  width: number,
  height: number,
  yawDeg = 0
): Object3D => {
  const g = new Group()
  g.position.set(at[0], at[1], at[2])
  g.rotation.y = yawDeg * DEG
  const padH = 0.06
  const pad = new Mesh(new BoxGeometry(width, padH, length), MAT_PAD_DARK)
  pad.position.set(0, height - padH / 2, 0)
  pad.castShadow = true
  pad.receiveShadow = true
  g.add(pad)

  // Garmin white steel support frame under pad
  const rail = new Mesh(new BoxGeometry(0.06, 0.05, length * 0.78), MAT_FRAME_WHITE)
  rail.position.set(0, height - padH - 0.025, 0)
  rail.castShadow = true
  g.add(rail)

  const legH = height - padH - 0.02
  for (const sz of [-1, 1]) {
    const z = sz * (length * 0.36)
    const post = new Mesh(new BoxGeometry(0.055, legH, 0.055), MAT_FRAME_WHITE)
    post.position.set(0, legH / 2, z)
    post.castShadow = true
    g.add(post)
    const foot = new Mesh(new BoxGeometry(width * 1.15, 0.036, 0.065), MAT_FRAME_WHITE)
    foot.position.set(0, 0.018, z)
    foot.castShadow = true
    g.add(foot)
  }
  return g
}

const buildStep = (at: V3, width: number, depth: number, height: number): Object3D => {
  const g = new Group()
  g.position.set(at[0], at[1], at[2])
  // Tiered aerobic step matching Garmin's studio step
  const top = new Mesh(new BoxGeometry(width, height * 0.45, depth), MAT_STEP)
  top.position.set(0, height - height * 0.225, 0)
  top.castShadow = true
  top.receiveShadow = true
  g.add(top)
  const baseH = height * 0.55
  for (const sx of [-1, 1]) {
    const riser = new Mesh(new BoxGeometry(width * 0.22, baseH, depth * 0.96), MAT_PAD_DARK)
    riser.position.set(sx * width * 0.37, baseH / 2, 0)
    riser.castShadow = true
    g.add(riser)
  }
  return g
}

const buildDumbbell = (): Object3D => {
  const g = new Group()
  const bar = new Mesh(new CylinderGeometry(0.014, 0.014, 0.24, 12), MAT_STEEL)
  bar.rotation.z = Math.PI / 2
  g.add(bar)
  for (const sx of [-1, 1]) {
    const head = new Mesh(new CylinderGeometry(0.052, 0.052, 0.058, 6), MAT_DUMBBELL_BLUE)
    head.rotation.z = Math.PI / 2
    head.position.x = sx * 0.105
    head.castShadow = true
    g.add(head)
  }
  return g
}

const buildBarbell = (): Object3D => {
  const g = new Group()
  const bar = new Mesh(new CylinderGeometry(0.014, 0.014, 1.78, 14), MAT_STEEL)
  bar.rotation.z = Math.PI / 2
  g.add(bar)
  for (const sx of [-1, 1]) {
    const plate = new Mesh(new CylinderGeometry(0.19, 0.19, 0.048, 28), MAT_PAD_DARK)
    plate.rotation.z = Math.PI / 2
    plate.position.x = sx * 0.68
    plate.castShadow = true
    g.add(plate)
    const collar = new Mesh(new CylinderGeometry(0.032, 0.032, 0.03, 14), MAT_STEEL)
    collar.rotation.z = Math.PI / 2
    collar.position.x = sx * 0.62
    g.add(collar)
  }
  return g
}

const buildProps = (
  props: ReadonlyArray<StudioProp>
): { group: Group; dynamic: Array<DynamicProp> } => {
  const group = new Group()
  const dynamic: Array<DynamicProp> = []

  for (const prop of props) {
    switch (prop.kind) {
      case 'chair': {
        group.add(buildChair(prop.at, prop.facing))
        break
      }
      case 'bench': {
        group.add(buildBench(prop.at, prop.length, prop.width, prop.height, prop.yaw ?? 0))
        break
      }
      case 'step': {
        group.add(buildStep(prop.at, prop.width, prop.depth, prop.height))
        break
      }
      case 'wall': {
        const wall = new Mesh(new BoxGeometry(1.5, 2.05, 0.06), MAT_WALL)
        wall.position.set(prop.at[0], 1.025, prop.at[2])
        wall.rotation.y = (prop.yaw ?? 0) * DEG
        wall.receiveShadow = true
        group.add(wall)
        break
      }
      case 'mat': {
        const mat = new Mesh(
          new BoxGeometry(prop.width ?? 0.78, 0.008, prop.length ?? 1.88),
          MAT_MAT
        )
        mat.position.set(prop.at[0], 0.004, prop.at[2])
        mat.rotation.y = (prop.yaw ?? 0) * DEG
        mat.receiveShadow = true
        group.add(mat)
        break
      }
      case 'pad': {
        const holder = new Group()
        holder.position.set(prop.at[0], 0, prop.at[2])
        const roller = new Mesh(new CylinderGeometry(0.055, 0.055, 0.56, 18), MAT_PAD_DARK)
        roller.rotation.z = Math.PI / 2
        roller.position.y = prop.at[1]
        roller.castShadow = true
        holder.add(roller)
        const base = new Mesh(new BoxGeometry(0.62, 0.03, 0.24), MAT_FRAME_WHITE)
        base.position.y = 0.015
        holder.add(base)
        for (const sx of [-1, 1]) {
          const post = new Mesh(new CylinderGeometry(0.018, 0.018, prop.at[1], 12), MAT_FRAME_WHITE)
          post.position.set(sx * 0.27, prop.at[1] / 2, 0)
          holder.add(post)
        }
        group.add(holder)
        break
      }
      case 'cable': {
        // Slim cable tower + dynamic taut cable line to the mannequin's hands
        const tower = new Group()
        const post = new Mesh(new BoxGeometry(0.09, 1.95, 0.09), MAT_FRAME_WHITE)
        post.position.set(prop.anchor[0], 0.975, prop.anchor[2])
        post.castShadow = true
        tower.add(post)
        const pulley = new Mesh(new CylinderGeometry(0.045, 0.045, 0.03, 16), MAT_PAD_DARK)
        pulley.rotation.x = Math.PI / 2
        pulley.position.set(prop.anchor[0], prop.anchor[1], prop.anchor[2])
        tower.add(pulley)
        group.add(tower)

        const cableMesh = new Mesh(new CylinderGeometry(0.006, 0.006, 1, 8), MAT_CABLE)
        group.add(cableMesh)
        const handleMesh = new Mesh(new CylinderGeometry(0.016, 0.016, 0.14, 10), MAT_PAD_DARK)
        group.add(handleMesh)
        dynamic.push({ kind: 'cable', object: tower, prop, cableMesh, handleMesh })
        break
      }
      case 'calf_machine': {
        const m = new Group()
        m.position.set(prop.at[0], 0, prop.at[2])
        // Seat bench
        const seat = new Mesh(new BoxGeometry(0.38, 0.06, 0.44), MAT_PAD_DARK)
        seat.position.set(0, 0.45, -0.05)
        seat.castShadow = true
        m.add(seat)
        const seatPost = new Mesh(new BoxGeometry(0.07, 0.42, 0.07), MAT_FRAME_WHITE)
        seatPost.position.set(0, 0.21, -0.05)
        m.add(seatPost)
        // Base beam & foot bar
        const beam = new Mesh(new BoxGeometry(0.1, 0.05, 0.95), MAT_FRAME_WHITE)
        beam.position.set(0, 0.025, 0.25)
        m.add(beam)
        const footBlock = new Mesh(new BoxGeometry(0.46, 0.08, 0.14), MAT_STEP)
        footBlock.position.set(0, 0.06, 0.46)
        footBlock.castShadow = true
        m.add(footBlock)
        // Dynamic knee pad bar resting on the thighs
        const kneePad = new Group()
        const roller = new Mesh(new CylinderGeometry(0.065, 0.065, 0.46, 18), MAT_PAD_DARK)
        roller.rotation.z = Math.PI / 2
        roller.castShadow = true
        kneePad.add(roller)
        const arm = new Mesh(new BoxGeometry(0.045, 0.045, 0.46), MAT_FRAME_WHITE)
        arm.position.set(0, 0, 0.23)
        kneePad.add(arm)
        const weight = new Mesh(new CylinderGeometry(0.14, 0.14, 0.06, 22), MAT_PAD_DARK)
        weight.rotation.z = Math.PI / 2
        weight.position.set(0, 0, 0.42)
        kneePad.add(weight)
        group.add(m)
        group.add(kneePad)
        dynamic.push({ kind: 'calf_machine', object: m, prop, kneePad })
        break
      }
      case 'dumbbell': {
        if (prop.hand === 'L' || prop.hand === 'both') {
          const db = buildDumbbell()
          group.add(db)
          dynamic.push({ kind: 'dumbbell', object: db, prop: { kind: 'dumbbell', hand: 'L' } })
        }
        if (prop.hand === 'R' || prop.hand === 'both') {
          const db = buildDumbbell()
          group.add(db)
          dynamic.push({ kind: 'dumbbell', object: db, prop: { kind: 'dumbbell', hand: 'R' } })
        }
        break
      }
      case 'barbell': {
        const bb = buildBarbell()
        group.add(bb)
        dynamic.push({ kind: 'barbell', object: bb, prop })
        break
      }
    }
  }

  return { group, dynamic }
}

const updateDynamicProps = (rig: StudioRig, list: ReadonlyArray<DynamicProp>) => {
  for (const item of list) {
    if (item.prop.kind === 'dumbbell') {
      const side = item.prop.hand === 'L' ? 'L' : 'R'
      const wrist = rig.worldPositionOf(`wrist_${side}`)
      const finger = rig.worldPositionOf(`finger3_1_${side}`)
      const handCenter = wrist.clone().lerp(finger, 0.55)
      item.object.position.copy(handCenter)
      item.object.quaternion.copy(rig.worldQuaternionOf(`wrist_${side}`))
    } else if (item.prop.kind === 'barbell') {
      const l = rig.worldPositionOf('wrist_L').lerp(rig.worldPositionOf('finger3_1_L'), 0.45)
      const r = rig.worldPositionOf('wrist_R').lerp(rig.worldPositionOf('finger3_1_R'), 0.45)
      item.object.position.copy(l).lerp(r, 0.5)
      const acrossBar = l.clone().sub(r)
      if (acrossBar.lengthSq() > 1e-6) {
        item.object.quaternion.setFromUnitVectors(X_LEFT, acrossBar.normalize())
      }
    } else if (item.prop.kind === 'cable' && item.cableMesh !== undefined) {
      const anchor = vec(item.prop.anchor)
      const midHands = rig.worldPositionOf('wrist_L').lerp(rig.worldPositionOf('wrist_R'), 0.5)
      alignCylinder(item.cableMesh, anchor, midHands)
      if (item.handleMesh !== undefined) {
        item.handleMesh.position.copy(midHands)
      }
    } else if (item.prop.kind === 'calf_machine' && item.kneePad !== undefined) {
      const kL = rig.worldPositionOf('lowerleg01_L')
      const kR = rig.worldPositionOf('lowerleg01_R')
      const midKnee = kL.lerp(kR, 0.5)
      item.kneePad.position.set(midKnee.x, midKnee.y + 0.11, midKnee.z - 0.04)
    }
  }
}

// The geometries under an object, freed (the materials are shared, and so is the body's)
const disposeObject = (root: Object3D) => {
  root.traverse((obj) => {
    if (
      obj instanceof Mesh &&
      !(obj instanceof SkinnedMesh) &&
      obj.geometry instanceof BufferGeometry
    ) {
      obj.geometry.dispose()
    }
  })
}

// --- Shared WebGLRenderer pool & animation loop

let sharedRenderer: WebGLRenderer | null = null
let sharedEnv: Texture | null = null
let templateModel: Object3D | null = null
let loadingPromise: Promise<void> | null = null

// A figure in its canvas, as the page drives it
export interface Figure {
  // The camera at a preset: degrees round the move (0 its front, 90 its left) and above it
  readonly view: (azimuth: number, elevation: number) => void
  readonly play: (playing: boolean) => void
  // 1, or 0.5 slowed down
  readonly speed: (speed: number) => void
  readonly dispose: () => void
}

interface ActiveFigure {
  readonly canvas: HTMLCanvasElement
  readonly ctx: CanvasRenderingContext2D
  readonly move: StudioMove
  readonly scene: Scene
  readonly camera: PerspectiveCamera
  readonly dynamicProps: Array<DynamicProp>
  readonly propsGroup: Group
  // The body, once the model is loaded
  rig: StudioRig | null
  // The box the move reaches over its loop, from the posed skeleton: what the camera frames
  readonly fitCenter: Vector3
  readonly fitHalf: Vector3
  visible: boolean
  playing: boolean
  speed: number
  // Seconds into the loop
  elapsed: number
  azimuth: number
  elevation: number
  // To be drawn again at the next frame
  dirty: boolean
}

const figures = new Set<ActiveFigure>()
let rafId = 0
let lastTick = 0

const getRenderer = (): { renderer: WebGLRenderer; env: Texture } => {
  if (sharedRenderer === null || sharedEnv === null) {
    const renderer = new WebGLRenderer({
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
    })
    renderer.outputColorSpace = SRGBColorSpace
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.96
    renderer.shadowMap.enabled = true
    renderer.shadowMap.type = PCFShadowMap
    const pmrem = new PMREMGenerator(renderer)
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    pmrem.dispose()
    sharedRenderer = renderer
    sharedEnv = env
    return { renderer, env }
  }
  return { renderer: sharedRenderer, env: sharedEnv }
}

// The model is there: every figure gets its body and is drawn again
const adopt = (model: Object3D) => {
  templateModel = model
  for (const fig of figures) {
    attachRig(fig)
    fig.dirty = true
  }
  wake()
}

const ensureModel = () => {
  loadingPromise ??= new GLTFLoader()
    .loadAsync(MODEL_URL)
    .then((gltf) => adopt(gltf.scene))
    .catch((error: unknown) => {
      console.warn('mannequin: not loaded', error)
    })
  return loadingPromise
}

const FIT_BONES = [
  'head',
  'spine01',
  'root',
  'upperleg01_L',
  'upperleg01_R',
  'lowerleg01_L',
  'lowerleg01_R',
  'foot_L',
  'foot_R',
  'lowerarm01_L',
  'lowerarm01_R',
  'wrist_L',
  'wrist_R',
] as const

const computeAutoFit = (fig: ActiveFigure) => {
  if (fig.rig === null) {
    return
  }
  const min = new Vector3(Infinity, Infinity, Infinity)
  const max = new Vector3(-Infinity, -Infinity, -Infinity)
  const samples = 8
  for (let i = 0; i < samples; i++) {
    const t = (fig.move.duration * i) / samples
    fig.rig.pose(studioPoseAt(fig.move, t))
    for (const b of FIT_BONES) {
      const p = fig.rig.worldPositionOf(b)
      min.min(p)
      max.max(p)
    }
  }
  // Margin for head crown (+0.15m), shoe soles/toes (+0.14m), and hands (+0.12m)
  min.addScalar(-0.15)
  max.addScalar(0.16)
  min.y = Math.max(0, min.y)
  fig.fitCenter.copy(min).lerp(max, 0.5)
  fig.fitHalf.copy(max).sub(min).multiplyScalar(0.5)
}

const attachRig = (fig: ActiveFigure) => {
  if (templateModel === null || fig.rig !== null) {
    return
  }
  fig.rig = new StudioRig(templateModel)
  fig.scene.add(fig.rig.root)
  computeAutoFit(fig)
}

const buildScene = (move: StudioMove, env: Texture) => {
  const scene = new Scene()
  scene.background = new Color(0xffffff)
  scene.environment = env

  const sky = new HemisphereLight(0xffffff, 0xf0f1f5, 0.62)
  scene.add(sky)

  // A soft light from above, for Garmin's short, soft shadow on the floor
  const key = new DirectionalLight(0xffffff, 1.15)
  key.position.set(1.2, 6, 1.8)
  key.castShadow = true
  key.shadow.mapSize.set(1024, 1024)
  key.shadow.radius = 8
  key.shadow.bias = -0.0005
  key.shadow.camera.near = 1
  key.shadow.camera.far = 14
  key.shadow.camera.left = -2.2
  key.shadow.camera.right = 2.2
  key.shadow.camera.top = 2.2
  key.shadow.camera.bottom = -2.2
  scene.add(key)

  const rim = new DirectionalLight(0xffffff, 0.45)
  rim.position.set(-2.2, 3, -2.5)
  scene.add(rim)

  const floor = new Mesh(new PlaneGeometry(12, 12), new ShadowMaterial({ opacity: 0.095 }))
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  scene.add(floor)

  const { group: propsGroup, dynamic: dynamicProps } = buildProps(move.props)
  scene.add(propsGroup)
  return { scene, propsGroup, dynamicProps }
}

const renderFigure = (fig: ActiveFigure, renderer: WebGLRenderer) => {
  // Its box, else a 16:9 one until it is laid out
  const rect = fig.canvas.getBoundingClientRect()
  const cssW = Math.max(1, Math.round(rect.width > 0 ? rect.width : 640))
  const cssH = Math.max(1, Math.round(rect.height > 0 ? rect.height : 360))
  const dpr = Math.min(window.devicePixelRatio > 0 ? window.devicePixelRatio : 1, 2)
  const w = Math.round(cssW * dpr)
  const h = Math.round(cssH * dpr)
  if (fig.canvas.width !== w || fig.canvas.height !== h) {
    fig.canvas.width = w
    fig.canvas.height = h
  }
  if (renderer.domElement.width !== w || renderer.domElement.height !== h) {
    renderer.setSize(w, h, false)
  }

  // Update pose
  if (fig.rig !== null) {
    const pose = studioPoseAt(fig.move, fig.elapsed)
    fig.rig.pose(pose)
    updateDynamicProps(fig.rig, fig.dynamicProps)
  }

  // Update camera from spherical orbit around auto-fitted bounds (fills ~72% of 16:9 stage like Garmin)
  const aspect = w / h
  fig.camera.aspect = aspect
  fig.camera.updateProjectionMatrix()
  const halfFovV = FOV * 0.5 * DEG
  const halfFovH = Math.atan(Math.tan(halfFovV) * aspect)
  const az = fig.azimuth * DEG
  const el = fig.elevation * DEG
  const viewDir = new Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az)
  ).normalize()
  const rightAxis = new Vector3().crossVectors(Y_UP, viewDir).normalize()
  const upAxis = new Vector3().crossVectors(viewDir, rightAxis).normalize()
  // Project the 3D bounding half-extents onto the camera's right, up, and depth axes
  const half = fig.fitHalf
  const projW =
    Math.abs(rightAxis.x) * half.x + Math.abs(rightAxis.y) * half.y + Math.abs(rightAxis.z) * half.z
  const projH =
    Math.abs(upAxis.x) * half.x + Math.abs(upAxis.y) * half.y + Math.abs(upAxis.z) * half.z
  const projD =
    Math.abs(viewDir.x) * half.x + Math.abs(viewDir.y) * half.y + Math.abs(viewDir.z) * half.z
  const distV = projH / Math.tan(halfFovV)
  const distH = projW / Math.tan(halfFovH)
  const fitDist = Math.max(distV, distH) * 1.24 + projD * 0.65
  const focus = fig.fitCenter
  fig.camera.position.set(
    focus.x + fitDist * viewDir.x,
    Math.max(0.14, focus.y + fitDist * viewDir.y),
    focus.z + fitDist * viewDir.z
  )
  fig.camera.lookAt(focus)

  renderer.render(fig.scene, fig.camera)
  fig.ctx.clearRect(0, 0, w, h)
  fig.ctx.drawImage(renderer.domElement, 0, 0, w, h)
  fig.dirty = false
}

const tick = (now: number) => {
  rafId = 0
  const dt = lastTick === 0 ? 0 : Math.min(0.08, (now - lastTick) / 1000)
  lastTick = now
  const { renderer } = getRenderer()
  let keepGoing = false

  for (const fig of figures) {
    if (!fig.visible) {
      continue
    }
    if (fig.playing && fig.rig !== null) {
      fig.elapsed = (fig.elapsed + dt * fig.speed) % fig.move.duration
      fig.dirty = true
      keepGoing = true
    }
    if (fig.dirty) {
      renderFigure(fig, renderer)
    }
  }

  if (keepGoing) {
    rafId = requestAnimationFrame(tick)
  } else {
    lastTick = 0
  }
}

const wake = () => {
  if (rafId === 0 && figures.size > 0) {
    lastTick = 0
    rafId = requestAnimationFrame(tick)
  }
}

// A drag on a moving figure turns the camera round it: degrees per pixel
const ORBIT_X = 0.45
const ORBIT_Y = 0.35

// The camera turned by a drag, its elevation kept between the floor and above the head
const orbit = (fig: ActiveFigure, azimuth: number, elevation: number) => {
  fig.azimuth += azimuth
  fig.elevation = Math.max(2, Math.min(76, fig.elevation + elevation))
  fig.dirty = true
  wake()
}

// The pointer's drags on a canvas, until the returned function stops listening; `onOrbit` is told
// when a drag starts turning the camera
const dragging = (fig: ActiveFigure, onOrbit: () => void) => {
  const { canvas } = fig
  let last: { x: number; y: number; moved: boolean } | null = null
  const pressed = (event: PointerEvent) => {
    canvas.setPointerCapture(event.pointerId)
    last = { x: event.clientX, y: event.clientY, moved: false }
  }
  const moved = (event: PointerEvent) => {
    if (last === null) {
      return
    }
    const dx = event.clientX - last.x
    const dy = event.clientY - last.y
    if (!last.moved && (dx !== 0 || dy !== 0)) {
      onOrbit()
    }
    last = { x: event.clientX, y: event.clientY, moved: last.moved || dx !== 0 || dy !== 0 }
    orbit(fig, -dx * ORBIT_X, dy * ORBIT_Y)
  }
  const released = (event: PointerEvent) => {
    if (canvas.hasPointerCapture(event.pointerId)) {
      canvas.releasePointerCapture(event.pointerId)
    }
    last = null
  }
  canvas.addEventListener('pointerdown', pressed)
  canvas.addEventListener('pointermove', moved)
  canvas.addEventListener('pointerup', released)
  canvas.addEventListener('pointercancel', released)
  return () => {
    canvas.removeEventListener('pointerdown', pressed)
    canvas.removeEventListener('pointermove', moved)
    canvas.removeEventListener('pointerup', released)
    canvas.removeEventListener('pointercancel', released)
  }
}

const noop = () => {
  // Nothing to drive: the canvas has no 2D context
}

// A figure drawn into a canvas until disposed: playing or paused, or still in the middle of its
// move (a list's thumbnail, which no drag turns)
export const show = (
  canvas: HTMLCanvasElement,
  move: StudioMove,
  options: { readonly still: boolean; readonly playing: boolean; readonly onOrbit: () => void }
): Figure => {
  const ctx = canvas.getContext('2d')
  if (ctx === null) {
    return { view: noop, play: noop, speed: noop, dispose: noop }
  }

  const { env } = getRenderer()
  const { scene, propsGroup, dynamicProps } = buildScene(move, env)
  const camera = new PerspectiveCamera(FOV, 16 / 9, 0.05, 30)

  const fig: ActiveFigure = {
    canvas,
    ctx,
    move,
    scene,
    camera,
    dynamicProps,
    propsGroup,
    rig: null,
    fitCenter: vec(move.focus),
    fitHalf: new Vector3(move.radius * 0.7, move.radius * 0.7, move.radius * 0.7),
    visible: true,
    playing: !options.still && options.playing,
    speed: 1,
    elapsed: options.still ? move.duration * 0.45 : 0,
    azimuth: move.defaultView.azimuth,
    elevation: move.defaultView.elevation,
    dirty: true,
  }

  attachRig(fig)
  void ensureModel()

  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries.some((entry) => entry.isIntersecting)
      if (fig.visible !== visible) {
        fig.visible = visible
        if (visible) {
          fig.dirty = true
          wake()
        }
      }
    },
    { rootMargin: '120px' }
  )
  observer.observe(canvas)
  const stopDragging = options.still ? noop : dragging(fig, options.onOrbit)

  figures.add(fig)
  wake()

  return {
    view: (azimuth, elevation) => {
      fig.azimuth = azimuth
      fig.elevation = Math.max(-10, Math.min(78, elevation))
      fig.dirty = true
      wake()
    },
    play: (playing) => {
      fig.playing = !options.still && playing
      fig.dirty = true
      wake()
    },
    speed: (speed) => {
      fig.speed = speed
    },
    dispose: () => {
      stopDragging()
      observer.disconnect()
      figures.delete(fig)
      disposeObject(fig.propsGroup)
      if (figures.size === 0 && rafId !== 0) {
        cancelAnimationFrame(rafId)
        rafId = 0
      }
    },
  }
}
