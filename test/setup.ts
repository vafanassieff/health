import { expect } from 'vitest'

const prototypeIs = (value: unknown, prototype: object | null): value is object =>
  typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === prototype

const bare = (value: unknown) => prototypeIs(value, null)
const literal = (value: unknown) => prototypeIs(value, Object.prototype)

// node:sqlite's rows have no prototype, and toStrictEqual tells objects apart by theirs: a row
// equals the object literal with its fields, each of them still compared strictly
expect.addEqualityTesters([
  function rowEquality(a, b, testers) {
    const row = (bare(a) && (bare(b) || literal(b))) || (literal(a) && bare(b))
    return row ? this.equals({ ...a }, { ...b }, testers, true) : undefined
  },
])
