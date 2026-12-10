import { Schema } from 'effect'

// A race's name in its files and its page's address (a module of its own: the browser's calls
// name a race without loading the course's code)
export const SlugSchema = Schema.String.check(
  Schema.isPattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/u),
  Schema.isMaxLength(64)
).pipe(Schema.brand('Slug'))
export type Slug = typeof SlugSchema.Type
