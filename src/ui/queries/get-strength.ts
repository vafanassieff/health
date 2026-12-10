import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { GarminTag, JournalTag, StrengthTag } from './tags.ts'

// The Renfo page: the programme, the week placed, the sessions done, the pains against the week
export class GetStrength extends UiRpc.QueryService<GetStrength>()('strength/GetStrength', {
  group: WebRpcs,
  client: Api,
  tag: 'Strength',
  staleTime: '1 minute',
  tags: [StrengthTag, JournalTag, GarminTag],
}) {}
