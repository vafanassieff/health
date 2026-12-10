import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { GarminTag } from './tags.ts'

// The weight trend over the span, today's target and the phase
export class GetNutrition extends UiRpc.QueryService<GetNutrition>()('nutrition/GetNutrition', {
  group: WebRpcs,
  client: Api,
  tag: 'Nutrition',
  staleTime: '1 minute',
  tags: [GarminTag],
}) {}
