import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { CaffeineTag, GarminTag, JournalTag, MealsTag, StatusTag, StrengthTag } from './tags.ts'

// The home page: the dashboard, the Garmin session and its syncs, today's caffeine
export class GetDashboard extends UiRpc.QueryService<GetDashboard>()('dashboard/GetDashboard', {
  group: WebRpcs,
  client: Api,
  tag: 'Dashboard',
  staleTime: '1 minute',
  tags: [GarminTag, CaffeineTag, JournalTag, StrengthTag, MealsTag, StatusTag],
}) {}
