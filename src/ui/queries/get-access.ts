import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { AccessTag } from './tags.ts'

// The applications allowed on the MCP, and the MCP's URL
export class GetAccess extends UiRpc.QueryService<GetAccess>()('access/GetAccess', {
  group: WebRpcs,
  client: Api,
  tag: 'Access',
  staleTime: '1 minute',
  tags: [AccessTag],
}) {}
