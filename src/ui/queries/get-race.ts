import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { AreaTag, RacesTag } from './tags.ts'

// A race with its course for the map and the profile; null when there is none of that slug
export class GetRace extends UiRpc.QueryService<GetRace>()('races/GetRace', {
  group: WebRpcs,
  client: Api,
  tag: 'Race',
  staleTime: '1 minute',
  tags: [RacesTag, AreaTag],
}) {}
