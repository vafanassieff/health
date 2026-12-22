import { Option, Schema, String as Str } from 'effect'

import type { JournalRow } from '../tables.ts'

import { PAIN_KINDS, PAIN_WHEN, SIDES } from './body-terms.ts'

// The user's journal, without I/O: one note per file in data/journal/YYYY/ (the source of truth, as
// every file of data/), named by the instant it was written, its key

// Its own pattern: the ingest's CLI does not load the API's
const Day = Schema.String.check(Schema.isPattern(/^\d{4}-\d{2}-\d{2}$/u))

// Metres in the anatomy model's space (Y up, origin between the feet). Loose on purpose: the
// write checks the model's bounds (anatomy/catalog.ts), so a rescaled model never makes an old
// note undecodable.
const Coordinate = Schema.Finite.check(Schema.isBetween({ minimum: -2, maximum: 2 }))

// A pain pinned on the body map (ui/pages/body-page.ts) or logged with log_note: the structure is an id
// of data/anatomy/structures.json (e.g. vastus_lateralis_r)
export const NoteBodyJson = Schema.Struct({
  structure: Schema.String.check(Schema.isPattern(/^[a-z0-9_]{1,64}$/u)),
  side: Schema.Literals(SIDES),
  // Where it was clicked on the model; none when named without the model
  point: Schema.optionalKey(Schema.Tuple([Coordinate, Coordinate, Coordinate])),
  pain: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10 })),
  kind: Schema.Literals(PAIN_KINDS),
  when: Schema.UniqueArray(Schema.Literals(PAIN_WHEN)),
  // The day it started
  since: Schema.optionalKey(Day),
})
export type NoteBody = typeof NoteBodyJson.Type

export const JournalNoteJson = Schema.Struct({
  // The ISO instant it was written
  time: Schema.String,
  // The day it is about
  day: Day,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
  body: Schema.optionalKey(NoteBodyJson),
})
export type JournalNote = typeof JournalNoteJson.Type

// Its file, relative to data/ (no ':' in a file name)
export const notePath = (time: string) =>
  `journal/${Str.slice(time, 0, 4)}/${Str.replaceAll(time, ':', '-')}.json`

export const decodeNote = Schema.decodeUnknownOption(JournalNoteJson)

// A pinned pain as the journal table keeps it: its JSON text
const encodeBody = Schema.encodeOption(Schema.fromJsonString(NoteBodyJson))

// The journal table from the note files read (the ingest's part without I/O), and why each refused
// file was. Two files of the same instant (one copied by hand) make one row: the last one read.
export const journalRows = (
  files: ReadonlyArray<{ readonly path: string; readonly json: Option.Option<unknown> }>
) => {
  const rows = new Map<string, JournalRow>()
  const errors = new Map<string, string>()
  for (const file of files) {
    const row = Option.flatMap(
      Option.flatMap(file.json, decodeNote),
      (note): Option.Option<JournalRow> =>
        note.body === undefined
          ? Option.some({ ...note, body: null })
          : Option.map(encodeBody(note.body), (body) => ({ ...note, body }))
    )
    if (Option.isSome(row)) {
      rows.set(row.value.time, row.value)
    } else {
      errors.set(file.path, 'not a journal note')
    }
  }
  return { rows: [...rows.values()], errors }
}
