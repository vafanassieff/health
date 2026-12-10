import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

// Every exercise the app runs, with how it is shown done
export class GetStrengthLibrary extends UiRpc.QueryService<GetStrengthLibrary>()(
  'strength/GetStrengthLibrary',
  {
    group: WebRpcs,
    client: Api,
    tag: 'StrengthLibrary',
    staleTime: '1 minute',
  }
) {}
