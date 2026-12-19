"use client";

import { useEffect, useRef } from "react";
import type { KeyboardEvent as ReactKeyboardEvent } from "react";
import { useMusic } from "../MusicProvider";

function fmt(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The music tab: plays the default playlist, or whatever a `play <link>` queued. */
export default function Music() {
  const music = useMusic();
  const { queue, index, track, playing, loading, error, time, duration, volume } =
    music;

  // nothing queued yet: load the default playlist and start it
  const askedDefault = useRef(false);
  useEffect(() => {
    if (!queue && !loading && !askedDefault.current) {
      askedDefault.current = true;
      void music.playDefault();
    }
  }, [queue, loading, music.playDefault]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = duration || track?.duration || 0;
  const pct = total > 0 ? Math.min(100, (time / total) * 100) : 0;
  const volPct = Math.round(volume * 100);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case " ":
        e.preventDefault();
        music.toggle();
        break;
      case "ArrowRight":
        e.preventDefault();
        music.seek(time + 5);
        break;
      case "ArrowLeft":
        e.preventDefault();
        music.seek(time - 5);
        break;
      case "n":
      case "N":
        music.next();
        break;
      case "p":
      case "P":
        music.prev();
        break;
      case "ArrowUp":
        e.preventDefault();
        music.setVolume(volume + 0.05);
        break;
      case "ArrowDown":
        e.preventDefault();
        music.setVolume(volume - 0.05);
        break;
    }
  };

  const status = !track
    ? queue
      ? "ready"
      : "music"
    : playing
      ? "now playing"
      : "paused";

  return (
    <div
      className="music"
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label="Music player"
    >
      <div className="music-now">
        <div className="line">
          <span className="label">♪</span> {status}
        </div>
        <div className="music-title">
          {track ? track.title : "nothing queued yet"}
        </div>
        {track?.artist && <div className="dim">{track.artist}</div>}
        {queue && (
          <div className="dim music-meta">
            {queue.title} · track {index + 1}/{queue.tracks.length} · &gt;play
            [link] in the shell
          </div>
        )}
      </div>

      {loading && <div className="line dim">{loading}</div>}
      {error && <div className="line out-line--error">{error}</div>}

      <div className="music-progress">
        <button
          type="button"
          className="music-bar"
          aria-label="Seek"
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = (e.clientX - rect.left) / rect.width;
            if (total > 0) music.seek(ratio * total);
          }}
        >
          <span style={{ width: `${pct}%` }} />
        </button>
        <div className="music-times">
          <span>{fmt(time)}</span>
          <span>{fmt(total)}</span>
        </div>
      </div>

      <div className="music-controls">
        <button type="button" className="music-btn" onClick={music.prev} aria-label="Previous track">
          ◀◀
        </button>
        <button
          type="button"
          className="music-btn music-btn--main"
          onClick={music.toggle}
          aria-label={playing ? "Pause" : "Play"}
        >
          {playing ? "❚❚" : "▶"}
        </button>
        <button type="button" className="music-btn" onClick={music.next} aria-label="Next track">
          ▶▶
        </button>

        <span className="music-vol">
          <span className="dim">vol</span>
          <button
            type="button"
            className="music-bar music-bar--vol"
            aria-label={`Volume ${volPct}%`}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              music.setVolume((e.clientX - rect.left) / rect.width);
            }}
          >
            <span style={{ width: `${volPct}%` }} />
          </button>
          <span className="dim music-vol-num">{volPct}%</span>
        </span>
      </div>

      {queue && queue.tracks.length > 0 && (
        <div className="music-queue" role="list" aria-label="Queue">
          {queue.tracks.map((t, i) => (
            <button
              type="button"
              key={`${t.key}-${i}`}
              role="listitem"
              className={`music-item${i === index ? " music-item--active" : ""}`}
              onClick={() => music.select(i)}
            >
              <span className="music-item-num">
                {i === index ? (playing ? "▶" : "·") : String(i + 1).padStart(2, "0")}
              </span>
              <span className="music-item-title">{t.title} — {t.artist}</span>
              <span className="dim music-item-dur">
                {t.duration ? fmt(t.duration) : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
