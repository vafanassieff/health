import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

// The exercise library's answer to a search. Its data change with the app alone: never stale.
export class GetStrengthMoves extends UiRpc.QueryService<GetStrengthMoves>()(
  'strength/GetStrengthMoves',
  {
    group: WebRpcs,
    client: Api,
    tag: 'StrengthMoves',
    staleTime: 'Infinity',
  }
) {}
