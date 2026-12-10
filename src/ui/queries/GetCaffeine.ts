import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { CaffeineTag, GarminTag } from './tags.ts'

// The /cafe page: 30 days of caffeine, today's curve, the nights compared
export class GetCaffeine extends UiRpc.QueryService<GetCaffeine>()('caffeine/GetCaffeine', {
  group: WebRpcs,
  client: Api,
  tag: 'Caffeine',
  staleTime: '1 minute',
  tags: [CaffeineTag, GarminTag],
}) {}
