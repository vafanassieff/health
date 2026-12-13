// node ids.mjs <structures.json> > src/strength/structures.ts: the model's muscle and tendon ids
// as the strength programme's list, to regenerate with the model
import { readFileSync } from 'node:fs'

const catalog = JSON.parse(readFileSync(process.argv[2], 'utf8'))
const ids = Object.entries(catalog)
  .filter(([, structure]) => structure.kind === 'muscle' || structure.kind === 'tendon')
  .map(([id]) => id)
  .toSorted()
process.stdout
  .write(`// The anatomy model's muscles and tendons (data/anatomy/structures.json, outside git): their ids
// only, so the programme's muscles are checked in CI too. Regenerate it with the model; the
// strength tests check it against the real catalog when DATA_DIR/anatomy is there.
export const MODEL_MUSCLES_AND_TENDONS = [
${ids.map((id) => `  '${id}',`).join('\n')}
] as const
`)
