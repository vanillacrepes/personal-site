import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseLink } from "@/lib/music/links";
import { TRACK_LIMIT } from "@/lib/music/defaults";
import type { Queue, SearchHit, Track } from "@/lib/music/types";

/**
 * Server-side music helpers. Audio is extracted with yt-dlp, which must be on
 * PATH (or pointed to with YTDLP_PATH). Everything is cached in process memory
 * for a short while; nothing is persisted.
 */

const execFileAsync = promisify(execFile);
const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
const MAX_BUFFER = 32 * 1024 * 1024;

export class MusicError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

async function ytdlp(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(YTDLP, args, {
      maxBuffer: MAX_BUFFER,
      windowsHide: true,
      timeout: 60_000,
    });
    return stdout;
  } catch (err) {
    const e = err as { killed?: boolean; message?: string; stderr?: string };
    const why = e.killed ? "timed out" : "yt-dlp failed";
    console.error(`[music] ${why}:`, (e.stderr || e.message || "").slice(0, 500));
    throw new MusicError("could not reach youtube right now. try again in a moment.");
  }
}

async function ytdlpJson<T>(args: string[]): Promise<T> {
  const out = await ytdlp(args);
  try {
    return JSON.parse(out) as T;
  } catch {
    throw new MusicError("got an unexpected answer from youtube.");
  }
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
      // keep the maps from growing forever
      if (map.size > 500) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
    },
    delete(key: string) {
      map.delete(key);
    },
  };
}

const queueCache = ttlCache<Queue>(30 * 60_000);
const searchCache = ttlCache<SearchHit | null>(24 * 60 * 60_000);
const streamCache = ttlCache<string>(25 * 60_000); // googlevideo URLs expire in ~6h

/* ---------- youtube ---------- */

type FlatEntry = {
  id?: string;
  title?: string;
  uploader?: string;
  channel?: string;
  duration?: number | null;
};

type FlatResult = FlatEntry & {
  _type?: string;
  entries?: FlatEntry[];
  title?: string;
};

function toTrack(entry: FlatEntry): Track | null {
  if (!entry.id) return null;
  return {
    key: `yt:${entry.id}`,
    videoId: entry.id,
    title: entry.title || "untitled",
    artist: entry.uploader || entry.channel || "",
    duration: Math.max(0, Math.round(entry.duration ?? 0)),
  };
}

async function resolveYouTube(
  kind: "video" | "playlist",
  id: string,
  url: string,
): Promise<Queue> {
  const target =
    kind === "playlist"
      ? `https://www.youtube.com/playlist?list=${id}`
      : `https://www.youtube.com/watch?v=${id}`;

  const args = ["--flat-playlist", "-J"];
  if (kind === "playlist") args.push("--playlist-end", String(TRACK_LIMIT));
  else args.push("--no-playlist");
  args.push(target);

  const json = await ytdlpJson<FlatResult>(args);

  if (kind === "video") {
    const track = toTrack(json.entries?.[0] ?? json);
    if (!track) throw new MusicError("that youtube video could not be read.", 400);
    return {
      source: { provider: "youtube", kind, id, url },
      title: track.title,
      tracks: [track],
    };
  }

  const tracks = (json.entries ?? [])
    .map(toTrack)
    .filter((t): t is Track => t !== null);
  if (!tracks.length) {
    throw new MusicError("that playlist is empty or private.", 400);
  }
  return {
    source: { provider: "youtube", kind, id, url },
    title: json.title || "youtube playlist",
    tracks,
  };
}

/** Finds the first YouTube result for a free-text query (artist + title). */
export async function searchTrack(query: string): Promise<SearchHit | null> {
  const clean = query.trim().slice(0, 200);
  if (!clean) return null;
  const cacheKey = clean.toLowerCase();
  const cached = searchCache.get(cacheKey);
  if (cached !== undefined) return cached;

  let hit: SearchHit | null = null;
  try {
    const json = await ytdlpJson<FlatResult>([
      "--flat-playlist",
      "-J",
      `ytsearch1:${clean}`,
    ]);
    const entry = json.entries?.[0];
    const track = entry ? toTrack(entry) : null;
    if (track?.videoId) {
      hit = {
        videoId: track.videoId,
        title: track.title,
        artist: track.artist,
        duration: track.duration,
      };
    }
  } catch {
    hit = null;
  }
  searchCache.set(cacheKey, hit);
  return hit;
}

/** Resolves the direct audio stream URL for a YouTube video id. */
export async function getStreamUrl(videoId: string, fresh = false): Promise<string> {
  if (!fresh) {
    const cached = streamCache.get(videoId);
    if (cached) return cached;
  }
  const out = await ytdlp([
    "-f",
    "bestaudio[ext=m4a]/bestaudio",
    "-g",
    "--no-playlist",
    `https://www.youtube.com/watch?v=${videoId}`,
  ]);
  const url = out
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.startsWith("http"));
  if (!url) throw new MusicError("no audio stream could be extracted for that video.");
  streamCache.set(videoId, url);
  return url;
}

/* ---------- spotify (embed metadata only) ---------- */

type SpotifyTrackItem = {
  uri?: string;
  title?: string;
  subtitle?: string;
  duration?: number;
};

type SpotifyEntity = {
  type?: string;
  name?: string;
  title?: string;
  uri?: string;
  artists?: { name?: string }[];
  duration?: number;
  trackList?: SpotifyTrackItem[];
};

async function fetchSpotifyEntity(id: string, kind: string): Promise<SpotifyEntity> {
  const res = await fetch(`https://open.spotify.com/embed/${kind}/${id}`, {
    headers: { "user-agent": "Mozilla/5.0 (compatible; ephemera-player)" },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new MusicError("that spotify link could not be opened.", 400);
  }
  const html = await res.text();
  const match = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
  );
  if (!match) throw new MusicError("spotify didn't return anything readable.", 502);
  try {
    const data = JSON.parse(match[1]);
    const entity: SpotifyEntity | undefined =
      data?.props?.pageProps?.state?.data?.entity;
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

  let queue: Queue;
  if (parsed.provider === "youtube") {
    queue = await resolveYouTube(
      parsed.kind as "video" | "playlist",
      parsed.id,
      input.trim(),
    );
  } else {
    queue = await resolveSpotify(
      parsed.kind as "track" | "playlist" | "album",
      parsed.id,
      input.trim(),
    );
  }
  queueCache.set(cacheKey, queue);
  return queue;
}
