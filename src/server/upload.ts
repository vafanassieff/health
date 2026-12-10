import { Effect, Option, Schema, Stream, String as Str } from 'effect'
import { HttpRouter, HttpServerResponse, Multipart } from 'effect/http'
import type { HttpServerRequest } from 'effect/http'

import { FactsInputSchema, MAX_GPX_BYTES, uploadRefusal } from '../races/race.ts'
import { Races } from '../races/races.ts'
import { Settings } from '../settings.ts'

import { seeOther, sized } from './request.ts'

// A new race from its page's form (ui/pages/races-page.ts): a multipart POST to /races with its
// name, date and GPX; the file goes to data/races/, then the browser to the race's page, or back
// to the form with why not.

type Request = HttpServerRequest.HttpServerRequest

// Why an upload was refused, as /races?error= says it
type UploadError = 'size' | 'fields' | 'gpx' | 'exists' | 'file' | 'terrain'

// The form at most: the GPX and its few fields
const MAX_FORM = MAX_GPX_BYTES + 64 * 1024

interface UploadedFile {
  readonly name: string
  readonly type: string
  readonly bytes: Uint8Array
}

// The form's parts, in memory: each field's first value and each name's first file. Every file
// is read as it comes (the parser waits for it), MAX_FORM bytes at most in all.
const formOf = (request: Request) =>
  Stream.runFoldEffect(
    request.multipartStream,
    () => ({ fields: new Map<string, string>(), files: new Map<string, UploadedFile>() }),
    (form, part) => {
      if (part._tag === 'Field') {
        if (!form.fields.has(part.key)) {
          form.fields.set(part.key, part.value)
        }
        return Effect.succeed(form)
      }
      return Effect.map(part.contentEffect, (bytes) => {
        if (!form.files.has(part.key)) {
          form.files.set(part.key, { name: part.name, type: part.contentType, bytes })
        }
        return form
      })
    }
  ).pipe(Effect.provideContext(Multipart.limitsServices({ maxTotalSize: MAX_FORM })))

const back = (error: UploadError, detail?: string) =>
  seeOther(
    `/races?error=${error}${detail === undefined ? '' : `&detail=${encodeURIComponent(Str.slice(detail, 0, 200))}`}`
  )

export const layer = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const races = yield* Races
    const settings = yield* Settings

    yield* router.add(
      'POST',
      '/races',
      Effect.fnUntraced(function* (request) {
        // The races are an optional part of the app: off, the form does not exist
        if (!(yield* settings.enabled('races'))) {
          return HttpServerResponse.text('Not found\n', { status: 404 })
        }
        if (!sized(request, MAX_FORM)) {
          return back('size')
        }
        const form = yield* formOf(request).pipe(
          Effect.catch((error) =>
            // Not a form this page sends (or cut short): as one without its fields
            Effect.succeed<UploadError>(error.reason._tag === 'BodyTooLarge' ? 'size' : 'fields')
          )
        )
        if (typeof form === 'string') {
          return back(form)
        }
        const file = form.files.get('gpx')
        const name = form.fields.get('name')
        const start = form.fields.get('start_time')
        const facts = Schema.decodeUnknownOption(FactsInputSchema)({
          name: name === undefined ? undefined : Str.trim(name),
          date: form.fields.get('date'),
          ...(start === undefined || start === '' ? {} : { start_time: start }),
        })
        if (file === undefined || file.bytes.length === 0 || Option.isNone(facts)) {
          return back('fields')
        }
        const refusal = uploadRefusal({ ...file, size: file.bytes.length })
        if (refusal !== null) {
          return back(refusal)
        }
        return yield* races
          .add({ facts: facts.value, gpx: new TextDecoder().decode(file.bytes) })
          .pipe(
            Effect.match({
              onSuccess: (slug) => seeOther(`/races/${slug}`),
              onFailure: (error) => {
                if (error._tag === 'TerrainError') {
                  return back('terrain', error.message)
                }
                return back(
                  error.reason === 'exists' || error.reason === 'file' ? error.reason : 'gpx',
                  error.message
                )
              },
            })
          )
      })
    )
  })
)
