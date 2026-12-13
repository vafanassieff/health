import { Array as Arr, pipe } from 'effect'
import {
  Color,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicMaterial,
  PerspectiveCamera,
  Raycaster,
  Scene as Stage,
  ShaderMaterial,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from 'three'
import type { BufferGeometry, Object3D } from 'three'
import { acceleratedRaycast, computeBoundsTree, SAH } from 'three-mesh-bvh'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'

import {
  isShown,
  painLevel,
  pinRadius,
  readPalette,
  structureLabel,
  structureOf,
} from '../../anatomy/catalog.ts'
import type { BodyPoint } from '../../anatomy/catalog.ts'

import type { BodySceneProps } from './body-scene.ts'
import { clickOf, hoverOf, lookKey, lookOf, PIN, pointOf, screenOf } from './look.ts'
import type { Hit, HoloLook } from './look.ts'

// The body map's scene in plain three.js, in the browser only: body-scene.ts's mount imports this
// module on demand, so three.js stays out of the server and of the entry chunk. The model keeps
// the identity transform, so a hit point is the model-space point a note stores.

const MODEL_URL = '/anatomy/runner.glb'

export interface SceneEvents {
  readonly onHover: (hovered: { readonly id: string; readonly point: BodyPoint } | null) => void
  readonly onPick: (id: string, point: BodyPoint) => void
  readonly onPin: (time: string) => void
}

export interface Scene {
  // Settled once the model is in the scene; rejected when it does not load
  readonly loaded: Promise<void>
  // The props of a later render: the scene follows, nothing is rebuilt
  readonly update: (props: BodySceneProps) => void
  readonly dispose: () => void
}

const VERTEX = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
void main() {
  vec4 position_ = modelViewMatrix * vec4(position, 1.0);
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-position_.xyz);
  gl_Position = projectionMatrix * position_;
}`

// An ink drawing: the contour, where the surface turns away, in a hairline at the look's strength;
// the faces seen straight on only tinted by its fill, so the layers behind read through
const FRAGMENT = /* glsl */ `
uniform vec3 color;
uniform float opacity;
uniform float fill;
varying vec3 vNormal;
varying vec3 vView;
void main() {
  float contour = smoothstep(0.6, 0.97, 1.0 - abs(dot(normalize(vNormal), normalize(vView))));
  gl_FragColor = vec4(color, clamp(mix(fill, 1.0, contour) * opacity, 0.0, 1.0));
  #include <colorspace_fragment>
}`

const holoMaterial = (look: HoloLook) =>
  new ShaderMaterial({
    uniforms: {
      color: { value: new Color(look.color) },
      opacity: { value: look.opacity },
      fill: { value: look.fill },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  })

const isMesh = (object: Object3D): object is Mesh => object instanceof Mesh

// The label over the canvas, at the point it names: the anchor is moved, the label inside is the
// sheet's (.body-tip, which shifts itself beside the pointer)
const makeTip = () => {
  const anchor = document.createElement('div')
  anchor.style.cssText =
    'position:absolute;top:0;left:0;transform-origin:0 0;display:none;pointer-events:none'
  const box = document.createElement('div')
  box.style.cssText = 'position:absolute;pointer-events:none'
  const label = document.createElement('div')
  label.className = 'body-tip'
  box.append(label)
  anchor.append(box)
  return { anchor, label }
}

// The pins' own key: what of them is drawn
const pinsKey = (pins: BodySceneProps['pins']) =>
  pipe(
    pins,
    Arr.map((pin) => `${pin.time}|${pin.body.pain}|${pin.body.point?.join(',') ?? ''}`),
    Arr.join(';')
  )

export const createScene = (
  host: HTMLElement,
  initial: BodySceneProps,
  events: SceneEvents
): Scene => {
  let props = initial
  let hovered: { readonly id: string; readonly point: BodyPoint } | null = null
  let pressed: { readonly hits: ReadonlyArray<Hit>; readonly x: number; readonly y: number } = {
    hits: [],
    x: 0,
    y: 0,
  }
  let frame = 0
  let disposed = false

  // The sheet's colours, once
  const palette = readPalette(getComputedStyle(document.documentElement))

  const canvas = document.createElement('canvas')
  canvas.style.display = 'block'
  const renderer = new WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
  })
  const stage = new Stage()
  stage.background = new Color(palette.stage)
  const camera = new PerspectiveCamera(32, 1, 0.01, 20)
  // The whole body in view, head to toes (1.71 m), with a margin
  camera.position.set(0, 0.92, 3.5)

  // The canvas in a box of its own, the label after it: the sheet finds the element the controls
  // listen on by this shape (div > div > canvas)
  const box = document.createElement('div')
  box.style.cssText = 'width:100%;height:100%'
  box.append(canvas)
  const tip = makeTip()
  host.append(box, tip.anchor)

  const controls = new OrbitControls(camera, host)
  controls.target.set(0, 0.86, 0)
  controls.minDistance = 0.25
  controls.maxDistance = 6
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const followMotion = () => {
    controls.enableDamping = !reducedMotion.matches
  }
  followMotion()
  reducedMotion.addEventListener('change', followMotion)
  controls.update()

  const model = new Group()
  const pins = new Group()
  stage.add(model, pins)
  const parts: Array<Mesh<BufferGeometry, ShaderMaterial>> = []
  // The pins' dots, which a click can land on (not their halos)
  let dots: Array<Mesh> = []
  let drawnPins = ''

  // One material per look, made when first needed, all disposed with the scene
  const materials = new Map<string, ShaderMaterial>()
  const materialOf = (look: HoloLook) => {
    const key = lookKey(look)
    const known = materials.get(key)
    if (known !== undefined) {
      return known
    }
    const made = holoMaterial(look)
    materials.set(key, made)
    return made
  }

  const placeTip = () => {
    const structure = hovered === null ? undefined : structureOf(props.catalog, hovered.id)
    if (hovered === null || structure === undefined) {
      tip.anchor.style.display = 'none'
      return
    }
    tip.label.textContent = structureLabel(structure.french, structure.side)
    const point = new Vector3(...hovered.point)
    const distance = point.distanceTo(camera.position)
    // Behind the camera: no label
    const ahead = point.clone().sub(camera.position).dot(camera.getWorldDirection(new Vector3()))
    const [x, y] = screenOf(point.project(camera), {
      width: host.clientWidth,
      height: host.clientHeight,
    })
    tip.anchor.style.display = ahead > 0 ? 'block' : 'none'
    tip.anchor.style.transform = `translate3d(${x}px,${y}px,0)`
    // Nearer labels over farther ones, all under the page's own layers (the tab bar)
    tip.anchor.style.zIndex = String(
      Math.round((10 * (camera.far - distance)) / (camera.far - camera.near))
    )
  }

  const draw = () => {
    frame = 0
    // The damping's next step: it asks for another frame while the camera still moves
    controls.update()
    renderer.render(stage, camera)
    placeTip()
  }
  // Nothing moves by itself: a frame when asked
  const invalidate = () => {
    if (frame === 0 && !disposed) {
      frame = requestAnimationFrame(draw)
    }
  }
  controls.addEventListener('change', invalidate)

  let sized = ''
  const resize = () => {
    const width = host.clientWidth
    const height = host.clientHeight
    const ratio = Math.min(Math.max(devicePixelRatio, 1), 2)
    const size = `${width}x${height}@${ratio}`
    if (width === 0 || height === 0 || size === sized) {
      return
    }
    sized = size
    renderer.setPixelRatio(ratio)
    renderer.setSize(width, height)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
    // At once: a resized canvas is blank until drawn
    cancelAnimationFrame(frame)
    draw()
  }
  const observer = new ResizeObserver(resize)
  observer.observe(host)

  // Every structure shown or peeled, in its look
  const paint = () => {
    const layers = new Set(props.layers)
    const state = { ...props, hovered: hovered?.id ?? null, palette }
    for (const part of parts) {
      const structure = structureOf(props.catalog, part.name)
      part.visible = structure !== undefined && isShown(structure, layers, props.side)
      part.material = materialOf(lookOf(part.name, state))
    }
  }

  const clearPins = () => {
    for (const dot of dots) {
      dot.geometry.dispose()
    }
    pins.traverse((object) => {
      if (isMesh(object) && object.material instanceof MeshBasicMaterial) {
        object.material.dispose()
      }
    })
    pins.clear()
    dots = []
  }

  const drawPins = () => {
    const key = pinsKey(props.pins)
    if (key === drawnPins) {
      return
    }
    drawnPins = key
    clearPins()
    for (const pin of props.pins) {
      const point = pin.body.point
      if (point === undefined) {
        continue
      }
      const color = palette.pain[painLevel(pin.body.pain)]
      const geometry = new SphereGeometry(pinRadius(pin.body.pain), 16, 12)
      // Over the model, whatever is in front
      const dot = new Mesh(geometry, new MeshBasicMaterial({ color, depthTest: false }))
      dot.name = `${PIN}${pin.time}`
      const halo = new Mesh(
        geometry,
        new MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.35,
          depthWrite: false,
          depthTest: false,
        })
      )
      halo.scale.setScalar(1.8)
      const group = new Group()
      group.position.set(...point)
      group.add(dot, halo)
      pins.add(group)
      dots.push(dot)
    }
    pins.updateMatrixWorld(true)
  }

  const apply = () => {
    paint()
    drawPins()
    invalidate()
  }

  // What the pointer's ray goes through, nearest first: of each shown structure its first hit (a
  // hit on a peeled layer is no hit), and the pins
  const raycaster = new Raycaster()
  raycaster.firstHitOnly = true
  const pointer = new Vector2()
  const hitsAt = (event: MouseEvent): Array<Hit> => {
    const bounds = host.getBoundingClientRect()
    if (bounds.width === 0 || bounds.height === 0) {
      return []
    }
    pointer.set(
      ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
      -((event.clientY - bounds.top) / bounds.height) * 2 + 1
    )
    camera.updateMatrixWorld()
    raycaster.setFromCamera(pointer, camera)
    const seen = new Set<string>()
    return Arr.flatMap(
      raycaster.intersectObjects([...Arr.filter(parts, (part) => part.visible), ...dots], false),
      (hit) => {
        if (seen.has(hit.object.name)) {
          return []
        }
        seen.add(hit.object.name)
        return [{ name: hit.object.name, point: pointOf(hit.point) }]
      }
    )
  }

  const hover = (next: typeof hovered) => {
    if (next === null && hovered === null) {
      return
    }
    hovered = next
    paint()
    invalidate()
    events.onHover(next)
  }
  const onPointerMove = (event: PointerEvent) => {
    const next = hoverOf(hitsAt(event))
    // The label stays where the structure was first touched
    if (next?.id !== hovered?.id) {
      hover(next)
    }
  }
  const onPointerOut = () => hover(null)
  const onPointerDown = (event: PointerEvent) => {
    pressed = { hits: hitsAt(event), x: event.clientX, y: event.clientY }
  }
  const onClick = (event: MouseEvent) => {
    const click = clickOf(
      hitsAt(event),
      pressed.hits,
      Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y)
    )
    if (click === null) {
      return
    }
    if (click.tag === 'pin') {
      events.onPin(click.time)
    } else if (click.tag === 'pick') {
      events.onPick(click.id, click.point)
    } else {
      hover(null)
    }
  }
  host.addEventListener('pointermove', onPointerMove, { passive: true })
  host.addEventListener('pointerdown', onPointerDown, { passive: true })
  host.addEventListener('pointerleave', onPointerOut, { passive: true })
  host.addEventListener('pointercancel', onPointerOut, { passive: true })
  host.addEventListener('click', onClick, { passive: true })

  // Meshopt-compressed (EXT_meshopt_compression, KHR_mesh_quantization)
  const load = async () => {
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(MODEL_URL)
    // Every mesh in its place: the quantized model keeps its scale in the nodes' transforms
    gltf.scene.updateMatrixWorld(true)
    const found: Array<Mesh> = []
    gltf.scene.traverse((object) => {
      if (isMesh(object)) {
        found.push(object)
      }
    })
    // The page left while the model came
    if (disposed) {
      for (const source of found) {
        source.geometry.dispose()
      }
      return
    }
    const state = { ...props, hovered: null, palette }
    for (const source of found) {
      const geometry = source.geometry
      // Each ray stops at its first triangle. The library's own way to give a geometry its tree.
      computeBoundsTree.call(geometry, { strategy: SAH })
      const part = new Mesh(geometry, materialOf(lookOf(source.name, state)))
      part.name = source.name
      part.matrixAutoUpdate = false
      part.matrix.copy(source.matrixWorld)
      part.raycast = acceleratedRaycast
      model.add(part)
      parts.push(part)
    }
    model.updateMatrixWorld(true)
    apply()
  }
  const loaded = load()
  // A scene left before its model came never has its failure read
  void loaded.catch(() => {})

  resize()
  apply()

  return {
    loaded,
    update: (next) => {
      props = next
      apply()
    },
    dispose: () => {
      disposed = true
      cancelAnimationFrame(frame)
      observer.disconnect()
      reducedMotion.removeEventListener('change', followMotion)
      host.removeEventListener('pointermove', onPointerMove)
      host.removeEventListener('pointerdown', onPointerDown)
      host.removeEventListener('pointerleave', onPointerOut)
      host.removeEventListener('pointercancel', onPointerOut)
      host.removeEventListener('click', onClick)
      controls.removeEventListener('change', invalidate)
      controls.dispose()
      clearPins()
      for (const part of parts) {
        part.geometry.dispose()
      }
      for (const material of materials.values()) {
        material.dispose()
      }
      renderer.dispose()
      renderer.forceContextLoss()
      box.remove()
      tip.anchor.remove()
    },
  }
}
