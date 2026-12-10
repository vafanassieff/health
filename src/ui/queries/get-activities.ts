import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { GarminTag } from './tags.ts'

// Every activity, of one sport when asked
export class GetActivities extends UiRpc.QueryService<GetActivities>()('activities/GetActivities', {
  group: WebRpcs,
  client: Api,
  tag: 'Activities',
  staleTime: '1 minute',
  tags: [GarminTag],
}) {}
