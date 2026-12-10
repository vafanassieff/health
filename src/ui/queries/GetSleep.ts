import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { CaffeineTag, GarminTag, MealsTag } from './tags.ts'

// The nights over a period, their analysis and the meals logged
export class GetSleep extends UiRpc.QueryService<GetSleep>()('sleep/GetSleep', {
  group: WebRpcs,
  client: Api,
  tag: 'Sleep',
  staleTime: '1 minute',
  tags: [GarminTag, MealsTag, CaffeineTag],
}) {}
