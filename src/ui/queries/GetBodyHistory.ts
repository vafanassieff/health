import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { JournalTag } from './tags.ts'

// The pains pinned on the body map over the last days
export class GetBodyHistory extends UiRpc.QueryService<GetBodyHistory>()('body/GetBodyHistory', {
  group: WebRpcs,
  client: Api,
  tag: 'BodyHistory',
  staleTime: '1 minute',
  tags: [JournalTag],
}) {}
