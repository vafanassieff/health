import { Query, UiRpc } from 'effect/ui'

import { WebRpcs } from '../../api/rpcs.ts'
import { Api } from '../rpc.ts'

export const SettingsTag = Query.Tag('settings')

// The theme and the optional parts that are on (see features.ts): the shell's nav and stylesheet,
// the settings page
export class GetSettings extends UiRpc.QueryService<GetSettings>()('settings/GetSettings', {
  group: WebRpcs,
  client: Api,
  tag: 'Settings',
  staleTime: '5 minutes',
  tags: [SettingsTag],
}) {}
