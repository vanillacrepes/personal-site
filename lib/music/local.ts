import type { Queue } from "./types";

/**
 * The default playlist can be pre-downloaded into public/music/default by the
 * "Sync default playlist" GitHub Action (scripts/sync-default-playlist.mjs).
 * When that folder exists the player uses those files directly, so the
 * default playlist starts instantly with no network lookup.
 */
export const LOCAL_PLAYLIST_URL = "/music/default";
export const LOCAL_PLAYLIST_MANIFEST = `${LOCAL_PLAYLIST_URL}/manifest.json`;

export type LocalManifestTrack = {
  title: string;
  artist?: string;
  duration?: number;
  file: string;
};

export type LocalManifest = {
  source?: string;
  title?: string;
  generatedAt?: string;
  tracks?: LocalManifestTrack[];
};

/** Loads the bundled default playlist, or null when it hasn't been synced yet. */
export async function fetchLocalPlaylist(): Promise<Queue | null> {
  try {
    const res = await fetch(LOCAL_PLAYLIST_MANIFEST, { cache: "no-cache" });
    if (!res.ok) return null;
    const manifest = (await res.json()) as LocalManifest;
    const listed = (manifest.tracks ?? []).filter(
      (t) => t && typeof t.file === "string" && t.file.length > 0,
    );
    if (!listed.length) return null;

    return {
      source: {
        provider: "local",
        kind: "local",
        id: "default",
        url: manifest.source ?? LOCAL_PLAYLIST_URL,
      },
      title: manifest.title || "default playlist",
      tracks: listed.map((t) => ({
        key: `local:${t.file}`,
        videoId: null,
        src: `${LOCAL_PLAYLIST_URL}/${encodeURIComponent(t.file)}`,
        title: t.title || "untitled",
        artist: t.artist || "",
        duration: Math.max(0, Math.round(t.duration ?? 0)),
      })),
    };
  } catch {
    // missing or broken manifest: caller falls back to resolving live
    return null;
  }
}
