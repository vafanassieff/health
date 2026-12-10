import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { RacesTag } from './tags.ts'

// The races the user prepares
export class GetRaces extends UiRpc.QueryService<GetRaces>()('races/GetRaces', {
  group: WebRpcs,
  client: Api,
  tag: 'Races',
  staleTime: '1 minute',
  tags: [RacesTag],
}) {}
