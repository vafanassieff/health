import { Option } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { AreaTag } from './tags.ts'

// How a map area's download goes; null before one since the server started. Asked again every
// 2 s while the download runs (a missed answer: the next one asks again).
export class GetArea extends UiRpc.QueryService<GetArea>()('races/GetArea', {
  group: WebRpcs,
  client: Api,
  tag: 'Area',
  staleTime: '1 minute',
  refetchInterval: (result) => {
    const phase = Option.getOrNull(AsyncResult.value(result))?.phase
    return phase === 'queued' || phase === 'relief' || phase === 'photos' ? '2 seconds' : undefined
  },
  tags: [AreaTag],
}) {}
