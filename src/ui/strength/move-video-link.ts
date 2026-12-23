import type { Html } from 'effect/ui/html'

// An exercise's page on MoveKit's site, which plays its video: MoveKit's licence keeps the video
// out of an app. Opened by a tap only, without the app's address (noreferrer).
export const MoveVideoLink = <M>(
  h: Html.H<M>,
  { url, name }: { readonly url: string; readonly name: string }
) =>
  h.p.class('note').children(
    h.a
      .attrs({
        href: url,
        target: '_blank',
        rel: 'noopener noreferrer',
        'aria-label': `Voir la vidéo chez MoveKit : ${name}`,
      })
      .children('Voir la vidéo chez MoveKit ↗')
  )
