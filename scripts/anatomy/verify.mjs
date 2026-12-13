// node verify.mjs <runner.glb> <structures.json>: reads the compressed model as the page does
// (meshopt decoded, each node's transform applied) and checks it against its catalog. Prints the
// counts and the bounds; exits 1 on a node without its structure or a structure without its node.
// build.sh runs it beside glTF Transform's node_modules.
import { readFileSync, statSync } from 'node:fs'

import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { MeshoptDecoder } from 'meshoptimizer'

const [file, catalogFile] = process.argv.slice(2)
await MeshoptDecoder.ready
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder })
const json = await io.readAsJSON(file)
const doc = await io.readJSON(json)
const catalog = JSON.parse(readFileSync(catalogFile, 'utf8'))

const TRIANGLES = 4
const min = [Infinity, Infinity, Infinity]
const max = [-Infinity, -Infinity, -Infinity]
let triangles = 0
let vertices = 0
const names = []
const problems = []
for (const node of doc.getRoot().listNodes()) {
  const name = node.getName()
  const mesh = node.getMesh()
  if (mesh === null) {
    problems.push(`${name}: a node without a mesh`)
    continue
  }
  names.push(name)
  const primitives = mesh.listPrimitives()
  if (node.listChildren().length > 0) {
    problems.push(`${name}: a node with children`)
  }
  if (mesh.getName() !== name) {
    problems.push(`${name}: its mesh is named ${mesh.getName()}`)
  }
  if (primitives.length !== 1) {
    problems.push(`${name}: ${primitives.length} primitives`)
  }
  const m = node.getWorldMatrix()
  for (const primitive of primitives) {
    if (primitive.getMode() !== TRIANGLES) {
      problems.push(`${name}: mode ${primitive.getMode()}`)
    }
    if (primitive.getAttribute('NORMAL') === null) {
      problems.push(`${name}: no normals`)
    }
    const positions = primitive.getAttribute('POSITION')
    vertices += positions.getCount()
    triangles += primitive.getIndices().getCount() / 3
    const v = []
    for (let i = 0; i < positions.getCount(); i += 1) {
      positions.getElement(i, v)
      for (let k = 0; k < 3; k += 1) {
        const w = m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + m[12 + k]
        min[k] = Math.min(min[k], w)
        max[k] = Math.max(max[k], w)
      }
    }
  }
}

const ids = Object.keys(catalog)
const made = new Set(names)
const count = (key) => {
  const counts = {}
  for (const structure of Object.values(catalog)) {
    counts[structure[key]] = (counts[structure[key]] ?? 0) + 1
  }
  return counts
}
const report = {
  bytes: statSync(file).size,
  extensionsUsed: json.json.extensionsUsed,
  extensionsRequired: json.json.extensionsRequired,
  meshes: names.length,
  triangles,
  vertices,
  min: min.map((x) => Number(x.toFixed(4))),
  max: max.map((x) => Number(x.toFixed(4))),
  catalog: ids.length,
  kinds: count('kind'),
  sides: count('side'),
  regions: count('region'),
  missing: ids.filter((id) => !made.has(id)),
  extra: names.filter((name) => !Object.hasOwn(catalog, name)),
  duplicates: names.filter((name, index) => names.indexOf(name) !== index),
  badIds: names.filter((name) => !/^[a-z0-9_]+$/u.test(name)),
  problems,
}
process.stdout.write(`${JSON.stringify(report, null, 1)}\n`)
const wrong = [report.missing, report.extra, report.duplicates, report.badIds, problems]
if (wrong.some((list) => list.length > 0)) {
  process.exit(1)
}
