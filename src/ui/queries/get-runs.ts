import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { GarminTag } from './tags.ts'

// The runs over a span of weeks
export class GetRuns extends UiRpc.QueryService<GetRuns>()('runs/GetRuns', {
  group: WebRpcs,
  client: Api,
  tag: 'Runs',
  staleTime: '1 minute',
  tags: [GarminTag],
}) {}
