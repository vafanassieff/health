import { UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

import { SettingsTag } from './get-settings.ts'
import { GarminTag } from './tags.ts'

// The connection page: Garmin's session and its syncs, Withings, and Yazio with the nutrition part
// (the settings' change shows or hides it)
export class GetConnections extends UiRpc.QueryService<GetConnections>()(
  'connections/GetConnections',
  {
    group: WebRpcs,
    client: Api,
    tag: 'Connections',
    staleTime: '1 minute',
    tags: [GarminTag, SettingsTag],
  }
) {}
