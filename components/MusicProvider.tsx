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
import { loadYouTubeApi, YT_STATE } from "@/lib/music/youtube";
import type { YTPlayer } from "@/lib/music/youtube";
import type { Queue, Track } from "@/lib/music/types";

export type LoadResult =
  | { ok: true; title: string; count: number }
  | { ok: false; error: string };

export type MusicContextValue = {
  queue: Queue | null;
  index: number;
  track: Track | null;
  playing: boolean;
  loading: string | null;
  error: string | null;
  time: number;
  duration: number;
  volume: number;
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

/**
 * Owns playback for every tab. Audio is handled by YouTube's IFrame player
 * running in the browser (no server proxy), so it works on static/serverless
 * hosting. Server routes are only used to turn links into track lists and to
 * match Spotify tracks to YouTube videos.
 */
export default function MusicProvider({
  children,
  resetSignal = 0,
}: {
  children: ReactNode;
  resetSignal?: number;
}) {
  const playerRef = useRef<YTPlayer | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const wantPlayRef = useRef(false);
  const hasCuedRef = useRef(false);
  const resolvedRef = useRef(new Map<string, string>()); // track key -> youtube id
  const failRef = useRef(0); // consecutive track failures, to stop runaway skipping

  const [playerReady, setPlayerReady] = useState(false);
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
  const playingRef = useRef(false);
  queueRef.current = queue;
  indexRef.current = index;
  playingRef.current = playing;

  const track = queue?.tracks[index] ?? null;

  /* ---------- transport controls ---------- */

  const toggle = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    if (!hasCuedRef.current) {
      if (!queueRef.current) void playDefaultRef.current?.();
      else playDefaultRef.current?.();
      return;
    }
    if (player.getPlayerState() === YT_STATE.PLAYING) {
      wantPlayRef.current = false;
      player.pauseVideo();
    } else {
      wantPlayRef.current = true;
      setError(null);
      player.playVideo();
    }
  }, []);

  const play = useCallback(() => {
    const player = playerRef.current;
    if (!player) return;
    wantPlayRef.current = true;
    setError(null);
    if (hasCuedRef.current) player.playVideo();
    else if (!queueRef.current) void playDefaultRef.current?.();
  }, []);

  const seek = useCallback((seconds: number) => {
    const player = playerRef.current;
    if (!player || !hasCuedRef.current) return;
    const total = player.getDuration();
    const max = Number.isFinite(total) && total > 0 ? total : seconds;
    player.seekTo(clamp(seconds, 0, max), true);
    setTime(clamp(seconds, 0, max));
  }, []);

  const setVolume = useCallback((v: number) => {
    const next = clamp(Math.round(v * 100) / 100, 0, 1);
    setVolumeState(next);
    playerRef.current?.setVolume(Math.round(next * 100));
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
    wantPlayRef.current = true;
    go(1);
  }, [go]);

  const prev = useCallback(() => {
    const player = playerRef.current;
    if (player && hasCuedRef.current && player.getCurrentTime() > 3) {
      seek(0);
      return;
    }
    setError(null);
    wantPlayRef.current = true;
    go(-1);
  }, [go, seek]);

  const select = useCallback(
    (i: number) => {
      wantPlayRef.current = true;
      setError(null);
      if (i === indexRef.current) {
        hasCuedRef.current && playerRef.current?.seekTo(0, true);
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
      hasCuedRef.current = false;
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
        playerRef.current?.stopVideo();
        hasCuedRef.current = false;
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
    if (!res.ok) {
      setLoading(null);
      setError(res.error);
    }
    return res;
  }, [loadLink, play]);

  const playDefaultRef = useRef(playDefault);
  playDefaultRef.current = playDefault;

  /* ---------- youtube player lifecycle ---------- */

  useEffect(() => {
    let disposed = false;
    let player: YTPlayer | null = null;

    let stored = 0.8;
    try {
      const raw = localStorage.getItem(VOLUME_KEY);
      const parsed = raw === null ? NaN : Number(raw);
      if (Number.isFinite(parsed)) stored = clamp(parsed, 0, 1);
    } catch {
      // storage unavailable
    }

    loadYouTubeApi()
      .then((YT) => {
        if (disposed || !hostRef.current) return;
        player = new YT.Player(hostRef.current, {
          width: 160,
          height: 90,
          playerVars: {
            controls: 0,
            disablekb: 1,
            playsinline: 1,
            rel: 0,
            modestbranding: 1,
            iv_load_policy: 3,
          },
          events: {
            onReady: () => {
              if (disposed) return;
              player?.setVolume(Math.round(stored * 100));
              setVolumeState(stored);
              playerRef.current = player;
              setPlayerReady(true);
            },
            onStateChange: (e) => {
              switch (e.data) {
                case YT_STATE.PLAYING:
                  failRef.current = 0;
                  setPlaying(true);
                  setLoading(null);
                  break;
                case YT_STATE.PAUSED:
                  setPlaying(false);
                  break;
                case YT_STATE.BUFFERING:
                  if (wantPlayRef.current) setLoading("buffering…");
                  break;
                case YT_STATE.ENDED:
                  // loop: step on in the queue, or replay a one-track queue
                  if (queueRef.current?.tracks.length === 1) {
                    wantPlayRef.current = true;
                    player?.seekTo(0, true);
                    player?.playVideo();
                  } else {
                    actionsRef.current.next();
                  }
                  break;
              }
            },
            onError: () => {
              if (!hasCuedRef.current) return;
              actionsRef.current.trackFailed("couldn't play");
            },
          },
        });
      })
      .catch(() => {
        if (!disposed) setError("could not load the youtube player. check your connection.");
      });

    return () => {
      disposed = true;
      playerRef.current = null;
      setPlayerReady(false);
      try {
        player?.destroy();
      } catch {
        // player may already be gone
      }
    };
  }, []);

  // load the current track whenever the queue, position, or player changes
  useEffect(() => {
    const player = playerRef.current;
    const current = queue?.tracks[index];
    if (!player || !playerReady || !current) return;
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

      setError(null);
      setTime(0);
      setDuration(current.duration || 0);
      hasCuedRef.current = true;
      if (wantPlayRef.current) {
        setLoading("buffering…");
        player.loadVideoById(videoId);
      } else {
        setLoading(null);
        player.cueVideoById(videoId);
      }

      // resolve the next track's id ahead of time so skipping is quick
      const list = queue?.tracks ?? [];
      if (list.length > 1) {
        const upcoming = list[(index + 1) % list.length];
        if (upcoming.key !== current.key && upcoming.videoId == null && !resolvedRef.current.has(upcoming.key)) {
          const q = `${upcoming.artist} ${upcoming.title}`.trim();
          fetch(`/api/music/search?q=${encodeURIComponent(q)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => {
              if (d?.videoId && upcoming.key !== current.key) {
                resolvedRef.current.set(upcoming.key, String(d.videoId));
              }
            })
            .catch(() => {});
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [queue, index, playerReady]);

  // poll position while something is playing
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => {
      const player = playerRef.current;
      if (!player) return;
      const t = player.getCurrentTime();
      const d = player.getDuration();
      if (Number.isFinite(t)) setTime(t);
      if (Number.isFinite(d) && d > 0) setDuration(d);
    }, 250);
    return () => clearInterval(id);
  }, [playing]);

  // `reset` confirmed: stop playback and forget the queue
  const firstReset = useRef(true);
  useEffect(() => {
    if (firstReset.current) {
      firstReset.current = false;
      return;
    }
    wantPlayRef.current = false;
    hasCuedRef.current = false;
    playerRef.current?.stopVideo();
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
    <MusicContext.Provider value={value}>
      {children}
      {/* The IFrame player must stay rendered (not display:none) to keep
          playing, so it lives offscreen at a fixed spot. */}
      <div className="yt-host" aria-hidden="true">
        <div ref={hostRef} />
      </div>
    </MusicContext.Provider>
  );
}
