import { Locator } from 'effect/ui/testing'

// For the charts' tests: the n-th of the elements a locator finds (a chart's marks have no name)
export const nth = (locator: Locator.Locator, index: number) =>
  Locator.make(`${locator.description} #${index}`, (root) =>
    locator.all(root).slice(index, index + 1)
  )
