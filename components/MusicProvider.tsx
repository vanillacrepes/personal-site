"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { parseLink } from "@/lib/music/links";
import { DEFAULT_PLAYLIST_URL } from "@/lib/music/defaults";
import type { Queue, Track } from "@/lib/music/types";

export type LoadResult =
  | { ok: true; title: string; count: number }
  | { ok: false; error: string };

export type MusicContextValue = {
  queue: Queue | null;
  index: number;
  track: Track | null;
  playing: boolean;
  /** Short status line while a link or track is being resolved, else null. */
  loading: string | null;
  error: string | null;
  time: number;
  duration: number;
  volume: number;
  /** Replaces the queue with whatever a YouTube/Spotify link points at. */
  loadLink: (link: string, autoplay?: boolean) => Promise<LoadResult>;
  /** Loads and starts (or resumes) the default playlist. Returns null if it resumed. */
  playDefault: () => Promise<LoadResult | null>;
  play: () => void;
  toggle: () => void;
  select: (index: number) => void;
  next: () => void;
  prev: () => void;
  seek: (seconds: number) => void;
  setVolume: (v: number) => void;
};

const MusicContext = createContext<MusicContextValue | null>(null);

export function useMusic(): MusicContextValue {
  const ctx = useContext(MusicContext);
  if (!ctx) throw new Error("useMusic must be used inside <MusicProvider>");
  return ctx;
}

const VOLUME_KEY = "ephemera:volume";
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export default function MusicProvider({
  children,
  resetSignal = 0,
}: {
  children: ReactNode;
  resetSignal?: number;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const wantPlayRef = useRef(false);
  const resolvedRef = useRef(new Map<string, string>()); // track key -> youtube id
  const failRef = useRef(0); // consecutive track failures, to stop runaway skipping
  // in-memory audio for upcoming tracks: videoId -> blob object URL
  const blobRef = useRef(new Map<string, string>());
  const blobOrderRef = useRef<string[]>([]);
  const prefetchingRef = useRef(new Map<string, Promise<void>>());
  const genRef = useRef(0); // bumped when the queue changes, cancels prefetches

  const revokeBlob = (videoId: string) => {
    const url = blobRef.current.get(videoId);
    if (!url) return;
    blobRef.current.delete(videoId);
    blobOrderRef.current = blobOrderRef.current.filter((v) => v !== videoId);
    // never pull the rug out from under the track that's loaded right now
    if (audioRef.current?.src !== url) URL.revokeObjectURL(url);
  };

  const clearBlobs = () => {
    for (const videoId of [...blobRef.current.keys()]) revokeBlob(videoId);
  };

  const [queue, setQueue] = useState<Queue | null>(null);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.8);

  const queueRef = useRef<Queue | null>(null);
  const indexRef = useRef(0);
  queueRef.current = queue;
  indexRef.current = index;

  const track = queue?.tracks[index] ?? null;

  /* ---------- transport controls ---------- */

  const toggle = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.getAttribute("src")) {
      // nothing loaded yet: start whatever should be playing
      if (!queueRef.current) void playDefaultRef.current?.();
      return;
    }
    if (audio.paused) {
      wantPlayRef.current = true;
      setError(null);
      audio.play().catch(() => {
        wantPlayRef.current = false;
      });
    } else {
      wantPlayRef.current = false;
      audio.pause();
    }
  }, []);

  const play = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    wantPlayRef.current = true;
    setError(null);
    if (audio.getAttribute("src")) {
      audio.play().catch(() => {
        wantPlayRef.current = false;
      });
    } else if (!queueRef.current) {
      void playDefaultRef.current?.();
    }
  }, []);

  const seek = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !audio.getAttribute("src")) return;
    const max = Number.isFinite(audio.duration) ? audio.duration : seconds;
    audio.currentTime = clamp(seconds, 0, max);
    setTime(audio.currentTime);
  }, []);

  const setVolume = useCallback((v: number) => {
    const next = clamp(Math.round(v * 100) / 100, 0, 1);
    setVolumeState(next);
    if (audioRef.current) audioRef.current.volume = next;
    try {
      localStorage.setItem(VOLUME_KEY, String(next));
    } catch {
      // storage unavailable; volume just won't persist
    }
  }, []);

  const go = useCallback((delta: number) => {
    setIndex((i) => {
      const len = queueRef.current?.tracks.length ?? 0;
      return len ? (i + delta + len) % len : i;
    });
  }, []);

  const next = useCallback(() => {
    setError(null);
    go(1);
  }, [go]);

  const prev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      seek(0);
      return;
    }
    setError(null);
    go(-1);
  }, [go, seek]);

  const select = useCallback(
    (i: number) => {
      wantPlayRef.current = true;
      setError(null);
      if (i === indexRef.current) {
        play();
        return;
      }
      setIndex(i);
    },
    [play],
  );

  /** A track couldn't be found or played: skip on, or stop if none are left. */
  const trackFailed = useCallback(
    (reason: string) => {
      const q = queueRef.current;
      if (!q) return;
      const t = q.tracks[indexRef.current];
      failRef.current += 1;
      if (q.tracks.length > 1 && failRef.current < q.tracks.length) {
        setError(`${reason} “${t?.title ?? "track"}” — skipping`);
        go(1);
        return;
      }
      wantPlayRef.current = false;
      setLoading(null);
      setPlaying(false);
      setError(`${reason} “${t?.title ?? "track"}”`);
    },
    [go],
  );

  const actionsRef = useRef({ next, trackFailed });
  actionsRef.current = { next, trackFailed };

  /* ---------- loading a link / the default ---------- */

  const loadLink = useCallback(
    async (link: string, autoplay = true): Promise<LoadResult> => {
      if (!parseLink(link)) {
        return {
          ok: false,
          error: "that link isn't supported. use a youtube or spotify link.",
        };
      }
      setError(null);
      setLoading("resolving link…");
      try {
        const res = await fetch(
          `/api/music/resolve?url=${encodeURIComponent(link)}`,
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setLoading(null);
          return { ok: false, error: data.error || "could not load that link." };
        }
        const incoming = data as Queue;
        if (!incoming.tracks?.length) {
          setLoading(null);
          return { ok: false, error: "that link has no playable tracks." };
        }
        audioRef.current?.pause();
        genRef.current += 1;
        clearBlobs();
        resolvedRef.current.clear();
        failRef.current = 0;
        wantPlayRef.current = autoplay;
        setTime(0);
        setDuration(incoming.tracks[0].duration || 0);
        setIndex(0);
        setQueue(incoming);
        return {
          ok: true,
          title: incoming.title,
          count: incoming.tracks.length,
        };
      } catch {
        setLoading(null);
        return { ok: false, error: "could not load that link." };
      }
    },
    [],
  );

  const playDefault = useCallback(async (): Promise<LoadResult | null> => {
    if (queueRef.current) {
      play();
      return null;
    }
    const res = await loadLink(DEFAULT_PLAYLIST_URL, true);
    if (!res.ok) setError(res.error);
    return res;
  }, [loadLink, play]);

  const playDefaultRef = useRef(playDefault);
  playDefaultRef.current = playDefault;

  /* ---------- prefetching upcoming tracks into memory ---------- */

  const MAX_PREFETCH = 3; // blobs kept around, ~3-4 MB each

  const prefetchTrack = useCallback(async (target: Track, gen: number) => {
    const inFlight = prefetchingRef.current.get(target.key);
    if (inFlight) return inFlight;

    const job = (async () => {
      try {
        let videoId =
          target.videoId ?? resolvedRef.current.get(target.key) ?? null;
        if (!videoId) {
          const q = `${target.artist} ${target.title}`.trim();
          const res = await fetch(`/api/music/search?q=${encodeURIComponent(q)}`);
          const data = await res.json().catch(() => ({}));
          if (gen !== genRef.current) return;
          if (!res.ok || !data.videoId) return;
          videoId = String(data.videoId);
          resolvedRef.current.set(target.key, videoId);
        }
        if (blobRef.current.has(videoId)) return;

        // make room, oldest first, never evicting what's loaded right now
        while (blobOrderRef.current.length >= MAX_PREFETCH) {
          const oldest = blobOrderRef.current.find(
            (id) => blobRef.current.get(id) !== audioRef.current?.src,
          );
          if (!oldest) break;
          revokeBlob(oldest);
        }
        if (blobOrderRef.current.length >= MAX_PREFETCH) return;

        const res = await fetch(`/api/music/audio?id=${videoId}`);
        if (!res.ok) return;
        const blob = await res.blob();
        if (gen !== genRef.current) return;
        if (blobRef.current.has(videoId)) return;

        blobRef.current.set(videoId, URL.createObjectURL(blob));
        blobOrderRef.current.push(videoId);
      } catch {
        // best-effort: the track just streams normally when it's due
      } finally {
        prefetchingRef.current.delete(target.key);
      }
    })();

    prefetchingRef.current.set(target.key, job);
    return job;
  }, []);

  const prefetchRef = useRef(prefetchTrack);
  prefetchRef.current = prefetchTrack;

  /* ---------- audio element lifecycle ---------- */

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "auto";
    let stored = 0.8;
    try {
      const raw = localStorage.getItem(VOLUME_KEY);
      const parsed = raw === null ? NaN : Number(raw);
      if (Number.isFinite(parsed)) stored = clamp(parsed, 0, 1);
    } catch {
      // storage unavailable
    }
    audio.volume = stored;
    setVolumeState(stored);
    audioRef.current = audio;

    const onTime = () => setTime(audio.currentTime);
    const onMeta = () =>
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    const onPlay = () => setPlaying(true);
    const onPlaying = () => {
      failRef.current = 0;
    };
    const onPause = () => setPlaying(false);
    const onEnded = () => actionsRef.current.next();
    const onError = () => {
      // ignore the error fired when we clear the source ourselves
      if (!audio.getAttribute("src")) return;
      actionsRef.current.trackFailed("couldn't play");
    };

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
      genRef.current += 1;
      for (const url of blobRef.current.values()) URL.revokeObjectURL(url);
      blobRef.current.clear();
      blobOrderRef.current = [];
    };
  }, []);

  // load the current track whenever the queue or position changes
  useEffect(() => {
    const audio = audioRef.current;
    const current = queue?.tracks[index];
    if (!audio || !current) return;
    let cancelled = false;

    (async () => {
      let videoId = current.videoId ?? resolvedRef.current.get(current.key) ?? null;

      if (!videoId) {
        setLoading(`looking up ${current.title}…`);
        setError(null);
        try {
          const q = `${current.artist} ${current.title}`.trim();
          const res = await fetch(`/api/music/search?q=${encodeURIComponent(q)}`);
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.videoId) throw new Error("no match");
          videoId = String(data.videoId);
          resolvedRef.current.set(current.key, videoId);
        } catch {
          if (cancelled) return;
          setLoading(null);
          actionsRef.current.trackFailed("couldn't find");
          return;
        }
        if (cancelled) return;
      }

      setLoading("buffering…");
      setError(null);
      setTime(0);
      setDuration(current.duration || 0);
      // a prefetched copy plays instantly; otherwise stream and prefetch ahead
      const cached = blobRef.current.get(videoId);
      audio.src = cached ?? `/api/music/audio?id=${videoId}`;
      audio.load();
      if (wantPlayRef.current) {
        try {
          await audio.play();
        } catch {
          // autoplay blocked (e.g. after a long resolve): stay paused, the
          // play button will pick it up
        }
      }
      if (!cancelled) setLoading(null);

      // warm the next track into memory while this one plays
      const list = queue?.tracks ?? [];
      if (list.length > 1) {
        const upcoming = list[(index + 1) % list.length];
        if (upcoming.key !== current.key) {
          void prefetchRef.current?.(upcoming, genRef.current);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [queue, index]);

  // `reset` confirmed: stop playback and forget the queue
  const firstReset = useRef(true);
  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    const audio = audioRef.current;
    wantPlayRef.current = false;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    genRef.current += 1;
    clearBlobs();
    resolvedRef.current.clear();
    failRef.current = 0;
    setQueue(null);
    setIndex(0);
    setPlaying(false);
    setLoading(null);
    setError(null);
    setTime(0);
    setDuration(0);
  }, [resetSignal]);

  const value = useMemo<MusicContextValue>(
    () => ({
      queue,
      index,
      track,
      playing,
      loading,
      error,
      time,
      duration,
      volume,
      loadLink,
      playDefault,
      play,
      toggle,
      select,
      next,
      prev,
      seek,
      setVolume,
    }),
    [
      queue,
      index,
      track,
      playing,
      loading,
      error,
      time,
      duration,
      volume,
      loadLink,
      playDefault,
      play,
      toggle,
      select,
      next,
      prev,
      seek,
      setVolume,
    ],
  );

  return (
    <MusicContext.Provider value={value}>{children}</MusicContext.Provider>
  );
}
