import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { AreaTag, GarminTag } from './tags.ts'

// An activity with its map's tiles; null when there is none of that id
export class GetActivity extends UiRpc.QueryService<GetActivity>()('activities/GetActivity', {
  group: WebRpcs,
  client: Api,
  tag: 'Activity',
  staleTime: '1 minute',
  tags: [GarminTag, AreaTag],
}) {}
