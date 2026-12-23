import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { CaffeineTag, GarminTag, MealsTag } from './tags.ts'

// What the nights say over a period, and against the caffeine left at bedtime
export class GetAnalyses extends UiRpc.QueryService<GetAnalyses>()('vision/GetAnalyses', {
  group: WebRpcs,
  client: Api,
  tag: 'Analyses',
  staleTime: '1 minute',
  tags: [GarminTag, MealsTag, CaffeineTag],
}) {}
