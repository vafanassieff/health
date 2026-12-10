import * as NodeServices from '@effect/platform-node/NodeServices'
import { expect, it as test } from '@effect/vitest'
import { Array as Arr, Effect, FileSystem, Path, String as Str } from 'effect'

import { over } from '../../test/over.ts'

// A double hyphen inside an XML comment makes the whole file unreadable: the browser then shows no
// icon at all (the tab's, the installed app's), and says so only in its console
test.effect('the icon is XML a browser reads', () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    const path = yield* Path.Path
    const svg = yield* fs.readFileString(
      yield* path.fromFileUrl(new URL('../../public/icon.svg', import.meta.url))
    )
    const comments = Arr.map([...Str.matchAll(svg, /<!--(.*?)-->/gsu)], ([, text = '']) => text)
    expect(comments.length).toBeGreaterThan(0)
    expect(
      Arr.filter(comments, (text) => Str.includes(text, '--') || Str.endsWith(text, '-'))
    ).toStrictEqual([])
  }).pipe(over(NodeServices.layer))
)
