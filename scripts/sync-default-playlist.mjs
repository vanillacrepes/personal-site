#!/usr/bin/env node
/**
 * Downloads the default playlist (DEFAULT_PLAYLIST_URL in lib/music/defaults.ts)
 * into public/music/default so the player can start it instantly from local
 * files instead of streaming it.
 *
 * Run it on your machine whenever you change the playlist in defaults.ts:
 *
 *   npm run sync:music              (all tracks, up to TRACK_LIMIT)
 *   npm run sync:music -- --limit 5 (just a few, for a quick test)
 *
 * It needs `yt-dlp` (and ffmpeg) installed and on PATH, and the playlist's
 * source must be a public Spotify or YouTube link. The result (audio files +
 * manifest.json) goes into public/music/default; commit that folder to ship it.
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, readdir, rm, unlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

/* ---------- args ---------- */

const argv = process.argv.slice(2);
const argValue = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const OUT_DIR = path.resolve(ROOT, argValue("--out") ?? "public/music/default");
const LIMIT_OVERRIDE = Number(argValue("--limit") ?? 0);

/* ---------- helpers ---------- */

const log = (...parts) => console.log("[sync-default]", ...parts);

async function getText(url, label) {
  const res = await fetch(url, {
    headers: {
      "user-agent": UA,
      "accept-language": "en-US,en;q=0.9",
      cookie: "CONSENT=YES+1",
    },
  });
  if (!res.ok) throw new Error(`${label} returned ${res.status}`);
  return res.text();
}

const decode = (s) =>
  s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

/* ---------- link parsing (mirrors lib/music/links.ts) ---------- */

const SPOTIFY_KINDS = ["track", "playlist", "album"];
const YT_ID = /^[A-Za-z0-9_-]{6,}$/;
const SPOTIFY_ID = /^[A-Za-z0-9]+$/;

function parseLink(input) {
  const raw = String(input ?? "").trim();
  const uri = raw.match(/^spotify:(track|playlist|album):([A-Za-z0-9]+)/);
  if (uri) return { provider: "spotify", kind: uri[1], id: uri[2] };
  let url;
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
    const at = parts.findIndex((p) => SPOTIFY_KINDS.includes(p));
    if (at === -1) return null;
    const id = parts[at + 1] ?? "";
    return SPOTIFY_ID.test(id) ? { provider: "spotify", kind: parts[at], id } : null;
  }
  return null;
}

/* ---------- resolving links into tracks ---------- */

async function youtubeOEmbed(videoId) {
  const watch = `https://www.youtube.com/watch?v=${videoId}`;
  const text = await getText(
    `https://www.youtube.com/oembed?url=${encodeURIComponent(watch)}&format=json`,
    "youtube oembed",
  );
  const data = JSON.parse(text);
  return { title: data.title || "untitled", artist: data.author_name || "" };
}

async function youtubePlaylist(id) {
  const xml = await getText(
    `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(id)}`,
    "youtube rss",
  );
  const tracks = [];
  for (const m of xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
    const body = m[1];
    const videoId = body.match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1];
    if (!videoId) continue;
    tracks.push({
      videoId,
      title: decode(body.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "") || "untitled",
      artist: decode(body.match(/<author>\s*<name>([\s\S]*?)<\/name>/)?.[1] ?? ""),
    });
  }
  const title = decode(xml.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "") || "youtube playlist";
  return { title, tracks };
}

async function spotifyEntity(id, kind) {
  const html = await getText(`https://open.spotify.com/embed/${kind}/${id}`, "spotify");
  const match = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/,
  );
  const entity = match && JSON.parse(match[1])?.props?.pageProps?.state?.data?.entity;
  if (!entity) throw new Error("spotify embed had no entity data");
  return entity;
}

async function spotifyTracks(id, kind) {
  const entity = await spotifyEntity(id, kind);
  if (kind === "track") {
    const artist = (entity.artists ?? []).map((a) => a.name).filter(Boolean).join(", ");
    return {
      title: entity.title ?? entity.name ?? "track",
      tracks: [
        {
          videoId: null,
          title: entity.title ?? entity.name ?? "untitled",
          artist,
          duration: Math.round((entity.duration ?? 0) / 1000),
        },
      ],
    };
  }
  const tracks = (entity.trackList ?? []).map((item) => ({
    videoId: null,
    title: item.title?.trim() || "untitled",
    artist: item.subtitle?.trim() || "",
    duration: Math.round((item.duration ?? 0) / 1000),
  }));
  return { title: entity.name || entity.title || "spotify playlist", tracks };
}

function findFirst(root, key) {
  const stack = [root];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (key in node) return node[key];
    const children = Object.values(node);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return undefined;
}

/** First YouTube search result for a free-text query, via the results page. */
async function youtubeSearch(query) {
  const html = await getText(
    `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}&hl=en&gl=US`,
    "youtube search",
  );
  const data = html.match(/var ytInitialData = (\{[\s\S]*?\});<\/script>/);
  if (!data) return null;
  const first = findFirst(JSON.parse(data[1]), "videoRenderer");
  if (!first?.videoId) return null;
  return {
    videoId: first.videoId,
    title: first.title?.runs?.map((r) => r.text).join("") || first.title?.simpleText || query,
    artist: first.ownerText?.runs?.[0]?.text || "",
  };
}

async function resolvePlaylist(link, limit) {
  const parsed = parseLink(link);
  if (!parsed) throw new Error(`DEFAULT_PLAYLIST_URL is not a supported link: ${link}`);
  let result;
  if (parsed.provider === "youtube") {
    if (parsed.kind === "video") {
      const meta = await youtubeOEmbed(parsed.id);
      result = { title: meta.title, tracks: [{ videoId: parsed.id, ...meta }] };
    } else {
      result = await youtubePlaylist(parsed.id);
    }
  } else {
    result = await spotifyTracks(parsed.id, parsed.kind);
  }
  result.tracks = result.tracks.slice(0, limit);
  return result;
}

/* ---------- downloading ---------- */

const COOKIES_TMP = process.env.YT_COOKIES
  ? path.join(os.tmpdir(), `yt-cookies-${process.pid}.txt`)
  : null;
const HAS_BOT_HINT = /not a bot|confirm you.{0,3}re not|sign in to confirm/i;

function downloadAudio(videoId, outBase, playerClient) {
  return new Promise((resolve, reject) => {
    const args = [
      "-x",
      "--audio-format",
      "m4a",
      "--audio-quality",
      "5",
      "-f",
      "bestaudio[ext=m4a]/bestaudio",
      "--no-playlist",
      "--no-progress",
      "--newline",
      "--retries",
      "3",
      "--socket-timeout",
      "20",
      "-o",
      outBase,
      `https://www.youtube.com/watch?v=${videoId}`,
    ];
    if (COOKIES_TMP) args.push("--cookies", COOKIES_TMP);
    if (playerClient) args.push("--extractor-args", `youtube:player_client=${playerClient}`);
    const child = spawn("yt-dlp", args, { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err = (err + d).slice(-2000)));
    child.on("error", (e) => reject(new Error(`could not run yt-dlp: ${e.message}`)));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error((err.trim().split(/\r?\n/).pop() || `yt-dlp exited ${code}`).slice(0, 300)));
    });
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** YouTube sometimes answers with a transient 403, so retry the normal client
 *  a couple of times; if it bot-checks us, try other player clients instead. */
async function downloadAudioWithRetry(videoId, outBase) {
  let lastError;
  let botChecked = false;

  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await downloadAudio(videoId, outBase, null);
      return;
    } catch (e) {
      lastError = e;
      botChecked = HAS_BOT_HINT.test(e.message ?? "");
      if (botChecked) break;
      if (attempt < 3) await sleep(1500 * attempt);
    }
  }

  if (botChecked) {
    for (const client of ["tv", "web_embedded"]) {
      try {
        await downloadAudio(videoId, outBase, client);
        return;
      } catch (e) {
        lastError = e;
      }
    }
    if (!COOKIES_TMP) {
      lastError.message +=
        " — YouTube asked for sign-in; try from a normal home connection, or set YT_COOKIES to a cookies.txt file";
    }
  }
  throw lastError;
}

/* ---------- main ---------- */

async function main() {
  const defaultsSrc = await readFile(path.join(ROOT, "lib/music/defaults.ts"), "utf8");
  const link = defaultsSrc.match(/DEFAULT_PLAYLIST_URL\s*=\s*["'`]([^"'`]+)["'`]/)?.[1];
  if (!link) throw new Error("could not find DEFAULT_PLAYLIST_URL in lib/music/defaults.ts");
  const limitFromDefaults = Number(defaultsSrc.match(/TRACK_LIMIT\s*=\s*(\d+)/)?.[1] ?? 50);
  const limit = LIMIT_OVERRIDE > 0 ? LIMIT_OVERRIDE : limitFromDefaults;
  log(`source: ${link}`);

  const { title, tracks } = await resolvePlaylist(link, limit);
  log(`resolved "${title}" with ${tracks.length} track(s)`);

  if (COOKIES_TMP) await writeFile(COOKIES_TMP, process.env.YT_COOKIES, "utf8");
  try {
    await mkdir(OUT_DIR, { recursive: true });
    // clear anything from a previous sync
    for (const name of await readdir(OUT_DIR)) {
      await rm(path.join(OUT_DIR, name), { recursive: true, force: true });
    }

    const manifestTracks = [];
    for (let i = 0; i < tracks.length; i++) {
      const track = tracks[i];
      const label = `${track.artist ? `${track.artist} - ` : ""}${track.title}`;
      const n = `${i + 1}/${tracks.length}`;
      try {
        let videoId = track.videoId;
        if (!videoId) {
          const hit = await youtubeSearch(`${track.artist} ${track.title}`.trim());
          videoId = hit?.videoId ?? null;
        }
        if (!videoId) {
          log(`[${n}] ${label}: no youtube match, skipped`);
          continue;
        }
        const file = `${String(manifestTracks.length + 1).padStart(3, "0")}.m4a`;
        await downloadAudioWithRetry(videoId, path.join(OUT_DIR, file.replace(/\.m4a$/, "")));
        // confirm the file actually landed (yt-dlp appends the extension)
        await readFile(path.join(OUT_DIR, file), { encoding: null }).then((b) =>
          log(`[${n}] ${label}: ok (${(b.length / 1048576).toFixed(1)} MB)`),
        );
        manifestTracks.push({
          title: track.title,
          artist: track.artist,
          duration: track.duration ?? 0,
          file,
        });
      } catch (e) {
        log(`[${n}] ${label}: failed (${e.message}), skipped`);
      }
    }

    if (!manifestTracks.length) throw new Error("no tracks were downloaded");
    const manifest = {
      source: link,
      title,
      generatedAt: new Date().toISOString(),
      tracks: manifestTracks,
    };
    await writeFile(
      path.join(OUT_DIR, "manifest.json"),
      JSON.stringify(manifest, null, 2) + "\n",
      "utf8",
    );
    log(`done: ${manifestTracks.length}/${tracks.length} tracks -> ${path.relative(ROOT, OUT_DIR)}`);
  } finally {
    if (COOKIES_TMP) await unlink(COOKIES_TMP).catch(() => {});
  }
}

main().catch((e) => {
  console.error("[sync-default]", e.message);
  process.exit(1);
});
