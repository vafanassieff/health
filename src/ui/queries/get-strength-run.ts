import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { StrengthTag } from './tags.ts'

// The session player's session: its steps, its exercises and their next loads; null when there is none
export class GetStrengthRun extends UiRpc.QueryService<GetStrengthRun>()(
  'strength/GetStrengthRun',
  {
    group: WebRpcs,
    client: Api,
    tag: 'StrengthRun',
    staleTime: '1 minute',
    tags: [StrengthTag],
  }
) {}
