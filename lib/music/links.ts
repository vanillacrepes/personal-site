import type { LinkKind, ParsedLink } from "./types";

const SPOTIFY_KINDS: readonly LinkKind[] = ["track", "playlist", "album"];
const YT_ID = /^[A-Za-z0-9_-]{6,}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]+$/;

/**
 * Parses a YouTube or Spotify link (or a `spotify:` URI) into the bits the
 * player needs. Returns null for anything else.
 *
 * Supported:
 *   youtube.com/watch?v=ID, youtu.be/ID, /shorts/ID, /embed/ID, /live/ID
 *   youtube.com/playlist?list=ID, music.youtube.com equivalents
 *   open.spotify.com/track|playlist|album/ID (with or without /intl-xx)
 *   spotify:track|playlist|album:ID
 */
export function parseLink(input: string): ParsedLink | null {
  const raw = input.trim();
  if (!raw) return null;

  const uri = raw.match(/^spotify:(track|playlist|album):([A-Za-z0-9]+)/);
  if (uri) {
    return { provider: "spotify", kind: uri[1] as LinkKind, id: uri[2] };
  }

  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");

  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return YT_ID.test(id) ? { provider: "youtube", kind: "video", id } : null;
  }

  if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (url.pathname === "/playlist") {
      const list = url.searchParams.get("list");
      return list ? { provider: "youtube", kind: "playlist", id: list } : null;
    }
    const v = url.searchParams.get("v");
    if (v) return YT_ID.test(v) ? { provider: "youtube", kind: "video", id: v } : null;
    const short = url.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]+)/);
    if (short) return { provider: "youtube", kind: "video", id: short[1] };
    return null;
  }

  if (host === "open.spotify.com" || host === "play.spotify.com") {
    const parts = url.pathname.split("/").filter(Boolean);
    const at = parts.findIndex((p) => SPOTIFY_KINDS.includes(p as LinkKind));
    if (at === -1) return null;
    const id = parts[at + 1] ?? "";
    if (!SPOTIFY_ID.test(id)) return null;
    return { provider: "spotify", kind: parts[at] as LinkKind, id };
  }

  return null;
}
