import { Effect } from 'effect'
import { Component, Mount } from 'effect/ui'

// In one column (≤ 820 px) a panel of the body map opens under the model: brought into view when
// it appears
export const RevealPanel = Mount.make('RevealPanel', {}, (node: HTMLElement) =>
  Effect.sync(() => {
    if (!matchMedia('(max-width: 820px)').matches) {
      return
    }
    node.scrollIntoView({
      block: 'start',
      behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    })
  }).pipe(Effect.as(Component.noop))
)
