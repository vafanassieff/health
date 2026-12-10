import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { AreaTag } from './tags.ts'

// How a map area's download goes; null before one since the server started
export class GetArea extends UiRpc.QueryService<GetArea>()('races/GetArea', {
  group: WebRpcs,
  client: Api,
  tag: 'Area',
  staleTime: '1 minute',
  tags: [AreaTag],
}) {}
