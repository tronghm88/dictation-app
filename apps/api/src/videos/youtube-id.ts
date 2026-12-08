/**
 * YouTube video ID from a link the learner pastes (F-01). Supported forms: `watch?v=`,
 * `youtu.be/<id>`, `/shorts/<id>`, `/embed/<id>` (also youtube-nocookie.com) and `/live/<id>`,
 * with or without `https://`. A bare ID is not accepted: the learner pastes a link.
 * Returns null for anything else.
 */

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com']);
const NOCOOKIE_HOSTS = new Set(['youtube-nocookie.com', 'www.youtube-nocookie.com']);
const SHORT_HOSTS = new Set(['youtu.be', 'www.youtu.be']);
const PATH_FORMS = new Set(['shorts', 'embed', 'live']);

export function parseYoutubeId(input: string): string | null {
  const raw = input.trim();
  if (raw === '' || /\s/.test(raw)) return null;
  // No scheme ("www.youtube.com/watch?v=…") → assume https; any other scheme is refused below.
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;

  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  const host = url.hostname.toLowerCase();
  const parts = url.pathname.split('/').filter((p) => p !== '');
  let id: string | null | undefined;

  if (SHORT_HOSTS.has(host)) {
    id = parts.length === 1 ? parts[0] : null;
  } else if (YOUTUBE_HOSTS.has(host) || NOCOOKIE_HOSTS.has(host)) {
    if (parts.length === 1 && parts[0] === 'watch' && YOUTUBE_HOSTS.has(host)) {
      id = url.searchParams.get('v');
    } else if (parts.length === 2 && PATH_FORMS.has(parts[0]!)) {
      if (NOCOOKIE_HOSTS.has(host) && parts[0] !== 'embed') return null;
      id = parts[1];
    }
  }

  return id && VIDEO_ID.test(id) ? id : null;
}
