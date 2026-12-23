import { Query } from 'effect/ui'

// What a command of the pages makes stale: the queries carrying the tag read again
// (see each query in this directory, and a command's `invalidates`)

// The Garmin session, the syncs and what they bring in
export const GarminTag = Query.Tag('garmin')
export const CaffeineTag = Query.Tag('caffeine')
export const MealsTag = Query.Tag('meals')
// The journal's notes, the pains pinned on the body map
export const JournalTag = Query.Tag('journal')
// The strength logbook and the machines' settings
export const StrengthTag = Query.Tag('strength')
export const RacesTag = Query.Tag('races')
// The status periods (ill, injured, away) the morning reads
export const StatusTag = Query.Tag('status')
// A map area's download
export const AreaTag = Query.Tag('area')
// The applications allowed on the MCP
export const AccessTag = Query.Tag('access')
