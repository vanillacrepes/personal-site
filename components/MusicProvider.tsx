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
import { fetchLocalPlaylist } from "@/lib/music/local";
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
  /** True when the browser blocked autoplay; the next click/keypress starts it. */
  autoplayBlocked: boolean;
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

/** "local" plays bundled audio files with an <audio> element; "yt" uses the
 *  YouTube IFrame player for everything else. */
type Engine = "local" | "yt";

/**
 * Owns playback for every tab. The default playlist prefers the pre-downloaded
 * files in public/music/default (instant start, no network); anything else is
 * streamed by YouTube's IFrame player in the browser. Server routes only turn
 * links into track lists and match Spotify tracks to YouTube videos.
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
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const engineRef = useRef<Engine | null>(null);
  const loadedSigRef = useRef<string | null>(null);
  const wantPlayRef = useRef(false);
  const hasCuedRef = useRef(false);
  const resolvedRef = useRef(new Map<string, string>()); // track key -> youtube id
  const failRef = useRef(0); // consecutive track failures, to stop runaway skipping
  const pendingGestureRef = useRef(false); // waiting for a click/scroll/key to start audio
  const gestureCleanupRef = useRef<(() => void) | null>(null);

  const [playerReady, setPlayerReady] = useState(false);
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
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

  /** Drops the "waiting for a gesture" state and its listeners. */
  const clearGestureUnlock = useCallback(() => {
    pendingGestureRef.current = false;
    setAutoplayBlocked(false);
    gestureCleanupRef.current?.();
    gestureCleanupRef.current = null;
  }, []);

  /** Start playback on the next click, keypress, touch or scroll anywhere,
   *  unless the music tab's own controls already handle it. */
  const armGestureUnlock = useCallback(() => {
    pendingGestureRef.current = true;
    setAutoplayBlocked(true);
    if (gestureCleanupRef.current) return;

    const events = ["pointerdown", "keydown", "touchstart", "touchend", "wheel", "scroll"] as const;

    const cleanup = () => {
      for (const type of events) {
        window.removeEventListener(type, onGesture, true);
      }
      gestureCleanupRef.current = null;
    };

    const start = () => {
      cleanup();
      pendingGestureRef.current = false;
      setAutoplayBlocked(false);
      const audio = audioRef.current;
      if (engineRef.current === "local" && audio?.getAttribute("src")) {
        wantPlayRef.current = true;
        audio.play().catch((err: unknown) => {
          if ((err as { name?: string } | null)?.name === "NotAllowedError") {
            // e.g. a scroll that didn't count as a gesture: wait for another
            armGestureUnlock();
            return;
          }
          wantPlayRef.current = false;
        });
      } else if (engineRef.current === "yt" && hasCuedRef.current) {
        wantPlayRef.current = true;
        playerRef.current?.playVideo();
        // if the iframe player is also held back, the timeout re-arms
        window.setTimeout(() => {
          if (wantPlayRef.current && !playingRef.current) armGestureUnlock();
        }, 1500);
      } else if (queueRef.current) {
        wantPlayRef.current = true;
        setReloadTick((n) => n + 1);
      } else {
        void playDefaultRef.current?.();
      }
    };

    const onGesture = (e: Event) => {
      if (!pendingGestureRef.current) {
        cleanup();
        return;
      }
      const target = e.target instanceof Element ? e.target : null;
      // keys inside the music tab go through its own shortcuts; its buttons
      // call play/toggle themselves
      if (e.type === "keydown") {
        if (target?.closest(".music")) return;
      } else if (e.type !== "scroll" && e.type !== "wheel" && target?.closest(".music button")) {
        return;
      }
      start();
    };

    for (const type of events) {
      window.addEventListener(type, onGesture, { capture: true, passive: true });
    }
    gestureCleanupRef.current = cleanup;
  }, []);

  const startLocal = useCallback(
    (audio: HTMLAudioElement) => {
      wantPlayRef.current = true;
      audio.play().catch((err: unknown) => {
        if ((err as { name?: string } | null)?.name === "NotAllowedError") {
          // no user gesture yet: keep wanting to play and retry on first input
          armGestureUnlock();
          return;
        }
        wantPlayRef.current = false;
        setPlaying(false);
      });
    },
    [armGestureUnlock],
  );

  const play = useCallback(() => {
    wantPlayRef.current = true;
    setError(null);
    if (engineRef.current === "local") {
      const audio = audioRef.current;
      if (audio?.getAttribute("src")) {
        startLocal(audio);
      }
      return;
    }
    if (engineRef.current === "yt" && hasCuedRef.current && playerRef.current) {
      playerRef.current.playVideo();
      return;
    }
    // nothing loaded yet: retry the current track, or start the default
    if (queueRef.current) setReloadTick((n) => n + 1);
    else void playDefaultRef.current?.();
  }, [startLocal]);

  const toggle = useCallback(() => {
    if (engineRef.current === "local") {
      const audio = audioRef.current;
      if (!audio || !audio.getAttribute("src")) return;
      if (audio.paused) {
        setError(null);
        startLocal(audio);
      } else {
        wantPlayRef.current = false;
        clearGestureUnlock();
        audio.pause();
      }
      return;
    }
    const player = playerRef.current;
    if (engineRef.current === "yt" && hasCuedRef.current && player) {
      if (player.getPlayerState() === YT_STATE.PLAYING) {
        wantPlayRef.current = false;
        clearGestureUnlock();
        player.pauseVideo();
      } else {
        wantPlayRef.current = true;
        setError(null);
        player.playVideo();
      }
      return;
    }
    play();
  }, [clearGestureUnlock, play, startLocal]);

  const seek = useCallback((seconds: number) => {
    if (engineRef.current === "local") {
      const audio = audioRef.current;
      if (!audio || !audio.getAttribute("src")) return;
      const total = audio.duration;
      const max = Number.isFinite(total) && total > 0 ? total : seconds;
      audio.currentTime = clamp(seconds, 0, max);
      setTime(audio.currentTime);
      return;
    }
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
    if (audioRef.current) audioRef.current.volume = next;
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
    const at =
      engineRef.current === "local"
        ? audioRef.current?.currentTime ?? 0
        : engineRef.current === "yt" && hasCuedRef.current
          ? playerRef.current?.getCurrentTime() ?? 0
          : 0;
    if (at > 3) {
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
        seek(0);
        play();
        return;
      }
      setIndex(i);
    },
    [play, seek],
  );

  /** A track couldn't be found or played: skip on, or stop if none are left. */
  const trackFailed = useCallback(
    (reason: string) => {
      const q = queueRef.current;
      if (!q) return;
      const t = q.tracks[indexRef.current];
      failRef.current += 1;
      hasCuedRef.current = false;
      engineRef.current = null;
      loadedSigRef.current = null;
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

  /** Silences whichever engine is active without firing its events. */
  const stopPlayback = useCallback(() => {
    engineRef.current = null;
    loadedSigRef.current = null;
    hasCuedRef.current = false;
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    // pauseVideo (not stopVideo) so YouTube doesn't report the track as ended
    playerRef.current?.pauseVideo();
  }, []);

  const applyQueue = useCallback(
    (incoming: Queue, autoplay: boolean): LoadResult => {
      stopPlayback();
      resolvedRef.current.clear();
      failRef.current = 0;
      wantPlayRef.current = autoplay;
      setError(null);
      setTime(0);
      setDuration(incoming.tracks[0].duration || 0);
      setIndex(0);
      setQueue(incoming);
      return { ok: true, title: incoming.title, count: incoming.tracks.length };
    },
    [stopPlayback],
  );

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
        return applyQueue(incoming, autoplay);
      } catch {
        setLoading(null);
        return { ok: false, error: "could not load that link." };
      }
    },
    [applyQueue],
  );

  const playDefault = useCallback(async (): Promise<LoadResult | null> => {
    if (queueRef.current) {
      play();
      return null;
    }
    setError(null);
    setLoading("loading playlist…");
    // bundled audio first (instant); otherwise resolve the link live
    const local = await fetchLocalPlaylist();
    if (local) return applyQueue(local, true);
    const res = await loadLink(DEFAULT_PLAYLIST_URL, true);
    if (!res.ok) {
      setLoading(null);
      setError(res.error);
    }
    return res;
  }, [applyQueue, loadLink, play]);

  const playDefaultRef = useRef(playDefault);
  playDefaultRef.current = playDefault;

  // Load the default playlist quietly so it's ready and shown, but playback
  // only starts on the first click, scroll or keypress.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const local = await fetchLocalPlaylist();
      if (cancelled || queueRef.current || wantPlayRef.current) return;
      if (local) {
        applyQueue(local, false);
      } else {
        const res = await loadLink(DEFAULT_PLAYLIST_URL, false);
        if (cancelled || queueRef.current || wantPlayRef.current) return;
        if (!res.ok) {
          setLoading(null);
          setError(res.error);
        }
      }
      if (!cancelled && !wantPlayRef.current) armGestureUnlock();
    })();
    return () => {
      cancelled = true;
    };
  }, [applyQueue, loadLink, armGestureUnlock]);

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
              if (engineRef.current !== "yt") return;
              switch (e.data) {
                case YT_STATE.PLAYING:
                  failRef.current = 0;
                  pendingGestureRef.current = false;
                  setAutoplayBlocked(false);
                  gestureCleanupRef.current?.();
                  gestureCleanupRef.current = null;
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
              if (engineRef.current !== "yt" || !hasCuedRef.current) return;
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

  /* ---------- local audio element (bundled default playlist) ---------- */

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
    audioRef.current = audio;
    const mine = () => engineRef.current === "local";

    const onTime = () => {
      if (mine()) setTime(audio.currentTime);
    };
    const onMeta = () => {
      if (mine() && Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onPlay = () => {
      if (!mine()) return;
      failRef.current = 0;
      pendingGestureRef.current = false;
      setAutoplayBlocked(false);
      gestureCleanupRef.current?.();
      gestureCleanupRef.current = null;
      setPlaying(true);
      setLoading(null);
    };
    const onPause = () => {
      if (mine()) setPlaying(false);
    };
    const onEnded = () => {
      if (mine()) actionsRef.current.next();
    };
    const onError = () => {
      if (!mine() || !audio.getAttribute("src")) return;
      actionsRef.current.trackFailed("couldn't play");
    };

    audio.addEventListener("timeupdate", onTime);
    audio.addEventListener("durationchange", onMeta);
    audio.addEventListener("loadedmetadata", onMeta);
    audio.addEventListener("play", onPlay);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("ended", onEnded);
    audio.addEventListener("error", onError);

    return () => {
      audio.removeEventListener("timeupdate", onTime);
      audio.removeEventListener("durationchange", onMeta);
      audio.removeEventListener("loadedmetadata", onMeta);
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("ended", onEnded);
      audio.removeEventListener("error", onError);
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
      gestureCleanupRef.current?.();
      gestureCleanupRef.current = null;
    };
  }, []);

  // load the current track whenever the queue, position, or player changes
  useEffect(() => {
    const current = queue?.tracks[index];
    if (!queue || !current) return;
    const sig = `${queue.source.url}|${index}`;
    // already loaded (e.g. the youtube player just became ready)
    if (loadedSigRef.current === sig && engineRef.current) return;

    /* ----- bundled file: instant, no network ----- */
    if (current.src) {
      const audio = audioRef.current;
      if (!audio) return;
      loadedSigRef.current = sig;
      engineRef.current = "local";
      playerRef.current?.pauseVideo();
      setLoading(null);
      setError(null);
      setTime(0);
      setDuration(current.duration || 0);
      audio.loop = queue.tracks.length === 1; // single-track queue loops itself
      audio.src = current.src;
      audio.load();
      if (wantPlayRef.current) {
        startLocal(audio);
      }
      return;
    }

    /* ----- youtube: needs the IFrame player ----- */
    const player = playerRef.current;
    if (!player || !playerReady) return;
    loadedSigRef.current = sig;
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
          loadedSigRef.current = null;
          setLoading(null);
          actionsRef.current.trackFailed("couldn't find");
          return;
        }
        if (cancelled) return;
      }

      // hand over from the local engine, if it was playing
      const audio = audioRef.current;
      if (audio && audio.getAttribute("src")) {
        audio.pause();
        audio.removeAttribute("src");
        audio.load();
      }
      engineRef.current = "yt";
      hasCuedRef.current = true;
      setError(null);
      setTime(0);
      setDuration(current.duration || 0);
      if (wantPlayRef.current) {
        setLoading("buffering…");
        player.loadVideoById(videoId);
        // if the browser's autoplay policy holds the player back, unlock it
        // on the next click/keypress
        window.setTimeout(() => {
          if (
            !cancelled &&
            wantPlayRef.current &&
            engineRef.current === "yt" &&
            !playingRef.current
          ) {
            armGestureUnlock();
          }
        }, 2000);
      } else {
        setLoading(null);
        player.cueVideoById(videoId);
      }

      // resolve the next track's id ahead of time so skipping is quick
      const list = queue.tracks ?? [];
      if (list.length > 1) {
        const upcoming = list[(index + 1) % list.length];
        if (
          upcoming.key !== current.key &&
          upcoming.videoId == null &&
          !upcoming.src &&
          !resolvedRef.current.has(upcoming.key)
        ) {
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
  }, [queue, index, playerReady, reloadTick, startLocal, armGestureUnlock]);

  // (local tracks update time/duration through their own audio events)
  // poll position while the youtube engine is playing
  useEffect(() => {
    if (!playing || engineRef.current !== "yt") return;
    const id = setInterval(() => {
      if (engineRef.current !== "yt") return;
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
    clearGestureUnlock();
    stopPlayback();
    resolvedRef.current.clear();
    failRef.current = 0;
    setQueue(null);
    setIndex(0);
    setPlaying(false);
    setLoading(null);
    setError(null);
    setTime(0);
    setDuration(0);
  }, [resetSignal, stopPlayback, clearGestureUnlock]);

  const value = useMemo<MusicContextValue>(
    () => ({
      queue,
      index,
      track,
      playing,
      autoplayBlocked,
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
      autoplayBlocked,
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
