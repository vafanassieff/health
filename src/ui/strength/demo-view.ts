import { Effect, Schema } from 'effect'
import { Command, Component, UiSchema } from 'effect/ui'
import { Html, HtmlSubscription } from 'effect/ui/html'

import { Json } from '../../api/rpcs.ts'
import { CLIPS, clipUrl, searchUrl } from '../../strength/demos.ts'
import type { Demo } from '../../strength/demos.ts'

import { Device } from './device.ts'
import { Move3D } from './move-3d.ts'

// How an exercise is done: Garmin's animation of the movement, looping without sound, its five
// angles under it (the one chosen remembered per exercise in this browser); else the app's studio
// mannequin doing it in 3D, with its own five angles; else a link to a video search, opened apart

// The angle chosen for an animation, by its key
const ANGLE = 'garmin.renfo.angle.'

const DemoViewMessage = UiSchema.TaggedEnum({
  CompletedReadAngle: { stored: Schema.NullOr(Schema.String) },
  ChangedReducedMotion: { reduced: Schema.Boolean },
  ClickedStart: {},
  ClickedAngle: { clip: Schema.Finite },
  FailedAngleImage: { clip: Schema.Finite },
})

const ReadAngle = Command.make(
  'ReadAngle',
  { args: { key: Schema.String } },
  Effect.fnUntraced(function* ({ key }) {
    const device = yield* Device
    return DemoViewMessage.CompletedReadAngle({ stored: yield* device.read(`${ANGLE}${key}`) })
  })
)

// The first angle is the default: nothing is kept for it
const KeepAngle = Command.make(
  'KeepAngle',
  { args: { key: Schema.String, clip: Schema.Finite } },
  Effect.fnUntraced(function* ({ key, clip }) {
    const device = yield* Device
    yield* device.write(`${ANGLE}${key}`, clip === 0 ? null : String(clip))
    return Component.noop
  })
)

export const DemoView = Html.component({
  name: 'DemoView',
  props: Schema.Struct({
    demo: Json<Demo>(),
    name: Schema.String,
    compact: Schema.optional(Schema.Boolean),
    // A list of many: still until tapped (a video is 5 MB)
    lazy: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Struct({
    clip: Schema.Finite,
    // The angles whose still did not load: an animation may have fewer than five
    missing: Schema.Array(Schema.Finite),
    started: Schema.Boolean,
    reduced: Schema.Boolean,
  }),
  message: DemoViewMessage,
}).make({
  init: ($) => {
    const { key } = $.props.demo
    return $.set({
      clip: 0,
      missing: [],
      started: !($.props.lazy ?? false),
      reduced: false,
    }).run(...(key === null ? [] : [ReadAngle.make({ key })]))
  },
  update: {
    CompletedReadAngle: ($, { stored }) => {
      const clip = Number(stored)
      return $.evolve({ clip: Number.isInteger(clip) && clip > 0 && clip < CLIPS ? clip : 0 })
    },
    ChangedReducedMotion: ($, { reduced }) => $.evolve({ reduced }),
    ClickedStart: ($) => $.evolve({ started: true }),
    ClickedAngle: ($, { clip }) => {
      const { key } = $.props.demo
      return key === null ? $.model : $.evolve({ clip }).run(KeepAngle.make({ key, clip }))
    },
    FailedAngleImage: ($, { clip }) =>
      $.evolve({ missing: (known) => (known.includes(clip) ? known : [...known, clip]) }),
  },
  // Less motion asked: the animation waits for a tap on its controls
  subscriptions: ({ props }) => [
    props.demo.key !== null &&
      HtmlSubscription.onMediaQuery('(prefers-reduced-motion: reduce)', (reduced) =>
        DemoViewMessage.ChangedReducedMotion({ reduced })
      ),
  ],
  view: (h, model) => {
    const { demo, name } = h.props
    const { key, move } = demo
    const compact = h.props.compact ?? false
    if (!model.started && (key !== null || move !== null)) {
      return h.figure.class('demo').children(
        h.button
          .attrs({ type: 'button', 'aria-label': `Voir la démonstration : ${name}` })
          .class('demo-start')
          .on('click', DemoViewMessage.ClickedStart())
          .children(
            key === null
              ? move !== null &&
                  Move3D(h, { key: 'still', props: { id: move, label: name, still: true } })
              : h.img.attrs({ src: clipUrl(key, 0, 'jpg'), alt: '', loading: 'lazy' }),
            h.span.class('demo-play').children('▶')
          )
      )
    }
    if (key === null && move !== null) {
      return h.figure
        .class('demo', compact && 'compact')
        .children(
          Move3D(h, { props: { id: move, label: name, compact } }),
          demo.note !== null && !compact && h.figcaption.class('note').children(demo.note)
        )
    }
    if (key === null) {
      return h.p
        .class('note', 'demo-search')
        .children(
          h.a
            .attrs({ href: searchUrl(demo.search), target: '_blank', rel: 'noopener noreferrer' })
            .children('Voir une démonstration en vidéo ↗'),
          ' ',
          h.span.class('muted').children('(une recherche YouTube, dans un autre onglet)')
        )
    }
    return h.figure.class('demo', compact && 'compact').children(
      // A new element for each angle, so that it loads and plays from its start; muted as a
      // property too: the attribute alone does not mute an element the script creates
      h.video
        .key(`${key}-${model.clip}`)
        .attrs({
          src: clipUrl(key, model.clip, 'mp4'),
          poster: clipUrl(key, model.clip, 'jpg'),
          autoplay: model.reduced ? undefined : '',
          controls: model.reduced ? '' : undefined,
          muted: '',
          loop: '',
          playsinline: '',
          preload: compact ? 'none' : 'metadata',
          'aria-label': `Démonstration : ${name}`,
        })
        .prop('muted', true),
      !compact &&
        h.div
          .class('demo-angles')
          .attrs({ role: 'group', 'aria-label': 'Angle de vue' })
          .children(
            Array.from(
              { length: CLIPS },
              (_, clip) =>
                !model.missing.includes(clip) &&
                h.button
                  .key(String(clip))
                  .attrs({
                    type: 'button',
                    'aria-pressed': `${clip === model.clip}`,
                    'aria-label': `Vue ${clip + 1}`,
                  })
                  .on('click', DemoViewMessage.ClickedAngle({ clip }))
                  .children(
                    h.img
                      .attrs({ src: clipUrl(key, clip, 'jpg'), alt: '', loading: 'lazy' })
                      .on('error', DemoViewMessage.FailedAngleImage({ clip }))
                  )
            )
          ),
      demo.note !== null && !compact && h.figcaption.class('note').children(demo.note)
    )
  },
})

// Whether there is anything to show of an exercise: an animation, the studio mannequin, or (where
// there is room for it) a search
const shows = (demo: Demo, compact: boolean) =>
  demo.key !== null || demo.move !== null || (demo.search !== '' && !compact)

// An exercise's demonstration, nothing when it has none. One instance per exercise shown (by
// its key in a list, else by what it shows): the angle chosen and the stills known missing are
// the exercise's
export const Demonstration = <M>(
  h: Html.H<M>,
  options: {
    readonly key?: string
    readonly demo: Demo | null
    readonly name: string
    readonly compact?: boolean
    readonly lazy?: boolean
  }
) => {
  const { demo, name, compact = false, lazy = false } = options
  return demo !== null && shows(demo, compact)
    ? DemoView(h, {
        key: options.key ?? `${demo.key ?? demo.move ?? ''} ${name}`,
        props: { demo, name, compact, lazy },
      })
    : null
}
