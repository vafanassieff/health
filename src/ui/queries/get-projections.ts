import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { SettingsTag } from './get-settings.ts'
import { GarminTag, RacesTag } from './tags.ts'

// Where the last weeks lead by the next race, the load where the planned sessions take it; the
// races read while their part is on
export class GetProjections extends UiRpc.QueryService<GetProjections>()('vision/GetProjections', {
  group: WebRpcs,
  client: Api,
  tag: 'Projections',
  staleTime: '1 minute',
  tags: [GarminTag, RacesTag, SettingsTag],
}) {}
