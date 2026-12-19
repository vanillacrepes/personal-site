import { parseLink } from "@/lib/music/links";
import { TRACK_LIMIT } from "@/lib/music/defaults";
import type { Queue, SearchHit, Track } from "@/lib/music/types";

/**
 * Server-side link resolution for the client-side YouTube player.
 * Everything here is plain `fetch` (no binaries), so it runs on serverless
 * hosts. Audio itself is streamed by YouTube's IFrame player in the browser.
 */

export class MusicError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

async function getText(url: string, label: string): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: {
        "user-agent": UA,
        "accept-language": "en-US,en;q=0.9",
        cookie: "CONSENT=YES+1",
      },
      cache: "no-store",
    });
  } catch {
    throw new MusicError(`could not reach ${label} right now. try again in a moment.`);
  }
  if (!res.ok) throw new MusicError(`${label} didn't return anything readable.`);
  return res.text();
}

/* ---------- tiny TTL cache ---------- */

function ttlCache<T>(ttlMs: number) {
  const map = new Map<string, { at: number; value: T }>();
  return {
    get(key: string): T | undefined {
      const hit = map.get(key);
      if (!hit) return undefined;
      if (Date.now() - hit.at > ttlMs) {
        map.delete(key);
        return undefined;
      }
      return hit.value;
    },
    set(key: string, value: T) {
      map.set(key, { at: Date.now(), value });
      if (map.size > 500) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
    },
  };
}

const queueCache = ttlCache<Queue>(30 * 60_000);
const searchCache = ttlCache<SearchHit | null>(24 * 60 * 60_000);

/* ---------- youtube (oEmbed + RSS) ---------- */

const decode = (s: string) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

async function oEmbed(videoId: string): Promise<{ title: string; author: string }> {
  const watch = `https://www.youtube.com/watch?v=${videoId}`;
  const text = await getText(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`,
    "youtube",
  );
  try {
    const data = JSON.parse(text) as { title?: string; author_name?: string };
    return { title: data.title || "untitled", author: data.author_name || "" };
  } catch {
    throw new MusicError("youtube didn't return anything readable.");
  }
}

async function resolveYouTube(
  kind: "video" | "playlist",
  id: string,
  url: string,
): Promise<Queue> {
  if (kind === "video") {
    const { title, author } = await oEmbed(id);
    const track: Track = {
      key: `yt:${id}`,
      videoId: id,
      title,
      artist: author,
      duration: 0,
    };
    return {
      source: { provider: "youtube", kind, id, url },
      title,
      tracks: [track],
    };
  }

  // RSS feed lists the most recent 15 entries of a playlist (no API key needed)
  const xml = await getText(
    `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(id)}`,
    "youtube",
  );
  const tracks: Track[] = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const body = m[1];
    const videoId = body.match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1];
    if (!videoId) continue;
    const title = decode(body.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "") || "untitled";
    const artist = decode(body.match(/<author>\s*<name>([\s\S]*?)<\/name>/)?.[1] ?? "");
    tracks.push({ key: `yt:${videoId}`, videoId, title, artist, duration: 0 });
  }
  if (!tracks.length) throw new MusicError("that playlist is empty or private.", 400);
  const feedTitle = decode(xml.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "") || "youtube playlist";
  return {
    source: { provider: "youtube", kind, id, url },
    title: feedTitle,
    tracks: tracks.slice(0, TRACK_LIMIT),
  };
}

/* ---------- search (youtube results page, no API key) ---------- */

type YtVideoRenderer = {
  videoId?: string;
  title?: { runs?: { text?: string }[]; simpleText?: string };
  ownerText?: { runs?: { text?: string }[] };
  lengthText?: { simpleText?: string };
};

function parseLength(text: string | undefined): number {
  if (!text) return 0;
  const parts = text.split(":").map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return 0;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

export async function searchTrack(query: string): Promise<SearchHit | null> {
  const clean = query.trim().slice(0, 200);
  if (!clean) return null;
  const cacheKey = clean.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let hit: SearchHit | null = null;
  try {
    const html = await getText(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(clean)}&hl=en&gl=US`,
      "youtube",
    );
    const data = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
    if (data) {
      const parsed = JSON.parse(data[1]);
      const first = findFirst(parsed, "videoRenderer") as YtVideoRenderer | undefined;
      if (first?.videoId) {
        hit = {
          videoId: first.videoId,
          title: first.title?.runs?.map((r) => r.text).join("") || first.title?.simpleText || clean,
          artist: first.ownerText?.runs?.[0]?.text || "",
          duration: parseLength(first.lengthText?.simpleText),
        };
      }
    }
  } catch {
    hit = null;
  }
  searchCache.set(cacheKey, hit);
  return hit;
}

/** Depth-first search for the first object under the given key. */
function findFirst(root: unknown, key: string): unknown {
  const stack: unknown[] = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    const obj = node as Record<string, unknown>;
    if (key in obj) return obj[key];
    const children = Object.values(obj);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return undefined;
}

/* ---------- spotify (embed metadata only) ---------- */

type SpotifyTrackItem = {
  uri?: string;
  title?: string;
  subtitle?: string;
  duration?: number;
};

type SpotifyEntity = {
  name?: string;
  title?: string;
  uri?: string;
  artists?: { name?: string }[];
  duration?: number;
  trackList?: SpotifyTrackItem[];
};

async function fetchSpotifyEntity(id: string, kind: string): Promise<SpotifyEntity> {
  let res: Response;
  try {
    res = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, {
      headers: { "user-agent": UA },
      cache: "no-store",
    });
  } catch {
    throw new MusicError("could not reach spotify right now. try again in a moment.");
  }
  if (!res.ok) throw new MusicError("that spotify link could not be opened.", 400);
  const html = await res.text();
  const match = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
  );
  try {
    const entity: SpotifyEntity | undefined = match
      ? JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity
      : undefined;
    if (!entity) throw new Error("no entity");
    return entity;
  } catch {
    throw new MusicError("spotify didn't return anything readable.", 502);
  }
}

function spotifyTrack(
  item: { uri?: string; title?: string; artist?: string; durationMs?: number },
  fallbackId: string,
): Track {
  const uriId = item.uri?.split(":").pop();
  return {
    key: `sp:${uriId || fallbackId}`,
    videoId: null,
    title: item.title?.trim() || "untitled",
    artist: item.artist?.trim() || "",
    duration: Math.max(0, Math.round((item.durationMs ?? 0) / 1000)),
  };
}

async function resolveSpotify(
  kind: "track" | "playlist" | "album",
  id: string,
  url: string,
): Promise<Queue> {
  const entity = await fetchSpotifyEntity(id, kind);

  if (kind === "track") {
    const artist = (entity.artists ?? [])
      .map((a) => a.name)
      .filter(Boolean)
      .join(", ");
    const track = spotifyTrack(
      {
        uri: entity.uri,
        title: entity.title ?? entity.name,
        artist,
        durationMs: entity.duration,
      },
      id,
    );
    return {
      source: { provider: "spotify", kind, id, url },
      title: track.title,
      tracks: [track],
    };
  }

  const tracks = (entity.trackList ?? [])
    .slice(0, TRACK_LIMIT)
    .map((item, i) =>
      spotifyTrack(
        {
          uri: item.uri,
          title: item.title,
          artist: item.subtitle,
          durationMs: item.duration,
        },
        `${id}-${i}`,
      ),
    );
  if (!tracks.length) {
    throw new MusicError("that spotify playlist is empty or private.", 400);
  }
  return {
    source: { provider: "spotify", kind, id, url },
    title: entity.name || entity.title || "spotify playlist",
    tracks,
  };
}

/* ---------- public entry ---------- */

export async function resolveLink(input: string): Promise<Queue> {
  const parsed = parseLink(input);
  if (!parsed) {
    throw new MusicError(
      "that link isn't supported. use a youtube or spotify link.",
      400,
    );
  }
  const cacheKey = `${parsed.provider}:${parsed.kind}:${parsed.id}`;
  const cached = queueCache.get(cacheKey);
  if (cached) return cached;

  const queue =
    parsed.provider === "youtube"
      ? await resolveYouTube(parsed.kind as "video" | "playlist", parsed.id, input.trim())
      : await resolveSpotify(
          parsed.kind as "track" | "playlist" | "album",
          parsed.id,
          input.trim(),
        );
  queueCache.set(cacheKey, queue);
  return queue;
}
