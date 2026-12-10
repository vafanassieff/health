import { readFileSync } from 'node:fs'

import { expect, it } from 'vitest'

// A double hyphen inside an XML comment makes the whole file unreadable: the browser then shows no
// icon at all (the tab's, the installed app's), and says so only in its console
it('the icon is XML a browser reads', () => {
  const svg = readFileSync(new URL('../../public/icon.svg', import.meta.url), 'utf8')
  const comments = [...svg.matchAll(/<!--(.*?)-->/gsu)].map(([, text = '']) => text)
  expect(comments.length).toBeGreaterThan(0)
  expect(comments.filter((text) => text.includes('--') || text.endsWith('-'))).toEqual([])
})
