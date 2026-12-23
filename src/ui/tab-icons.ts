import type { Html } from 'effect/ui/html'

import type { TabKey } from './nav.ts'

// The tab bar's icons: a thin line over each label, in the label's colour (the stroke is the
// current colour, so a theme and its dark mode colour it as they colour the text). Decorative:
// the label names the tab.
const PATHS: Record<TabKey, string> = {
  // A sun: the day
  today:
    'M12 8.5a3.5 3.5 0 1 1 0 7a3.5 3.5 0 1 1 0-7M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8',
  // A stopwatch: the sessions
  training:
    'M12 6a7.5 7.5 0 1 1 0 15a7.5 7.5 0 1 1 0-15M12 13.5V9.5M10 2.5h4M12 2.5V6M18.2 7.3l1.3-1.3',
  // A crescent moon: the nights and the body
  recovery: 'M19.5 14.5A8 8 0 0 1 9.5 4.5a8 8 0 1 0 10 10z',
  // A fork and a knife: the meals
  nutrition: 'M7 3v18M4.5 3v5a2.5 2.5 0 0 0 5 0V3M17 21V3c-2 1.5-3 4.5-3 8h3',
  // An eye: the vision (the races, the projections, the analyses)
  vision:
    'M2.5 12C5 7.5 8.2 5.5 12 5.5s7 2 9.5 6.5c-2.5 4.5-5.7 6.5-9.5 6.5S5 16.5 2.5 12zM12 9a3 3 0 1 1 0 6a3 3 0 1 1 0-6',
}

export const TabIcon = <M>(h: Html.H<M>, tab: TabKey) =>
  h.svg
    .class('tab-icon')
    .attrs({
      viewBox: '0 0 24 24',
      width: '22',
      height: '22',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '1.5',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    })
    .children(h.path.attrs({ d: PATHS[tab] }))
