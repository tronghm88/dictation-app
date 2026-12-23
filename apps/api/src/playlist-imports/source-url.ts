/**
 * The admin's playlist or channel link → canonical source (spec 006 research R8). Only https on
 * youtube.com, www.youtube.com or m.youtube.com. The worker never gets this free text: it gets
 * `kind` + `id` and builds the URL itself (research R3).
 */
export interface ParsedSource {
  kind: 'playlist' | 'channel';
  /** playlist id, `@handle`, `channel/UC…`, `c/<name>` or `user/<name>` */
  id: string;
  /** canonical URL shown to the admin (a channel's normal uploads tab) */
  url: string;
}

const HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com']);
const PLAYLIST_ID = /^[A-Za-z0-9_-]{10,64}$/;
/** Mixes (`RD…`), "watch later" and "liked" are personal or endless lists. */
const PERSONAL_LIST = /^(RD|UL|WL$|LL$)/;
const HANDLE = /^@[A-Za-z0-9._-]{3,30}$/;
const CHANNEL_ID = /^UC[A-Za-z0-9_-]{22}$/;
const LEGACY_NAME = /^[A-Za-z0-9._-]{1,100}$/;

/** Same patterns as the `list_youtube_source` payload (contracts/ingest-api-delta.md §3). */
export function isValidSourceId(kind: 'playlist' | 'channel', id: string): boolean {
  if (kind === 'playlist') return PLAYLIST_ID.test(id) && !PERSONAL_LIST.test(id);
  if (HANDLE.test(id)) return true;
  const [prefix, rest = '', ...more] = id.split('/');
  if (more.length) return false;
  if (prefix === 'channel') return CHANNEL_ID.test(rest);
  return (prefix === 'c' || prefix === 'user') && LEGACY_NAME.test(rest);
}

export function sourceUrl(kind: 'playlist' | 'channel', id: string): string {
  return kind === 'playlist' ? `https://www.youtube.com/playlist?list=${id}` : `https://www.youtube.com/${id}/videos`;
}

/** The canonical source, or null when the link is not a public playlist or channel link. */
export function parseSourceUrl(raw: string): ParsedSource | null {
  let text = raw.trim();
  if (!text || text.length > 500) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!HOSTS.has(url.hostname.toLowerCase())) return null;

  const segments = url.pathname.split('/').filter(Boolean);
  const list = url.searchParams.get('list');
  if ((segments[0] === 'playlist' || segments[0] === 'watch') && segments.length === 1) {
    if (!list || !isValidSourceId('playlist', list)) return null;
    return { kind: 'playlist', id: list, url: sourceUrl('playlist', list) };
  }
  const first = segments[0] ?? '';
  let id: string | null = null;
  if (first.startsWith('@')) id = first;
  else if ((first === 'channel' || first === 'c' || first === 'user') && segments[1]) id = `${first}/${segments[1]}`;
  if (!id || !isValidSourceId('channel', id)) return null;
  return { kind: 'channel', id, url: sourceUrl('channel', id) };
}
