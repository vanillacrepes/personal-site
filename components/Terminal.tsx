"use client";

import { useEffect, useRef, useState } from "react";
import type { AnimationEvent, CSSProperties } from "react";
import Intro from "./Intro";
import Boot from "./Boot";
import ResetConfirm from "./ResetConfirm";
import TabBar from "./TabBar";
import type { TabView } from "./TabBar";
import MusicProvider from "./MusicProvider";
import { useDraggable } from "@/hooks/useDraggable";
import { useGlitchTitle } from "@/hooks/useGlitchTitle";
import { clearName, readName } from "@/lib/visitor";
import { scrambleText } from "@/lib/scramble";
import { DEFAULT_APP_ID, getApp } from "@/lib/apps";
import Content from "./Content";

type Phase = "intro" | "flicker" | "boot" | "clear" | "closing" | "windowed";
type ResetStage = "idle" | "scrambling" | "confirm";

/** One open tab. `key` identifies the instance; `appId` picks the app. */
type Tab = { key: string; appId: string };

const FLICKER_FALLBACK_MS = 2800; // safety net if animationend never fires
const CLEAR_MS = 800;
const SCRAMBLE_MS = 900;

const INITIAL_TABS: Tab[] = [
  { key: DEFAULT_APP_ID, appId: DEFAULT_APP_ID },
  { key: "music", appId: "music" },
];

export default function Terminal() {
  const windowRef = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<Phase>("intro");
  const [name, setName] = useState("");
  const [maximized, setMaximized] = useState(false);
  const bodyRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [mounted, setMounted] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const [resetStage, setResetStage] = useState<ResetStage>("idle");
  const [resetSignal, setResetSignal] = useState(0);

  // tabs: each one hosts a mini-app from the registry in lib/apps.tsx
  const [tabs, setTabs] = useState<Tab[]>(INITIAL_TABS);
  const [activeKey, setActiveKey] = useState(DEFAULT_APP_ID);
  const tabSeq = useRef(0);
  const tabViews: TabView[] = tabs.map((t) => {
    const app = getApp(t.appId);
    return {
      key: t.key,
      appId: t.appId,
      label: app?.label ?? t.appId,
      closable: app?.closable !== false,
    };
  });

  const openApp = (appId: string) => {
    const existing = tabs.find((t) => t.appId === appId);
    if (existing) {
      setActiveKey(existing.key);
      return;
    }
    const key = `${appId}-${++tabSeq.current}`;
    setTabs((list) => [...list, { key, appId }]);
    setActiveKey(key);
  };

  const closeTab = (key: string) => {
    const index = tabs.findIndex((t) => t.key === key);
    if (index === -1 || tabs[index].key === DEFAULT_APP_ID) return;
    const next = tabs.filter((t) => t.key !== key);
    setTabs(next);
    if (activeKey === key) {
      setActiveKey(next[Math.min(index, next.length - 1)]?.key ?? DEFAULT_APP_ID);
    }
  };

  /** Puts keyboard focus back into whatever app is currently visible. */
  const focusActiveApp = () => {
    requestAnimationFrame(() => {
      windowRef.current
        ?.querySelector<HTMLElement>(".tab-panel:not([hidden]) .ghost-input")
        ?.focus();
    });
  };

  // a returning visitor (refresh in the same tab) skips the intro and boot
  // checks and goes straight to the welcome line
  useEffect(() => {
    const stored = readName();
    if (stored) {
      setName(stored);
      setPhase("closing");
    }
    setMounted(true);
  }, []);

  // `reset` step 1: scramble every line on screen, then ask y/n
  useEffect(() => {
    if (resetStage !== "scrambling") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setResetStage("confirm");
      return;
    }
    const roots = stageRef.current
      ? Array.from(
          stageRef.current.querySelectorAll<HTMLElement>(
            ".page-body, .window-body",
          ),
        )
      : [];
    let cancelled = false;
    // keep the noise frozen while the confirm screen takes over, so the
    // original text never flashes back in
    const handle = scrambleText(roots, SCRAMBLE_MS, { keepNoise: true });
    handle.done.then(() => {
      if (!cancelled) setResetStage("confirm");
    });
    return () => {
      cancelled = true;
      handle.cancel();
    };
  }, [resetStage]);

  // `reset` command: start the scramble + confirmation
  const startReset = () => {
    setResetStage((s) => (s === "idle" ? "scrambling" : s));
  };

  // `reset` confirmed: forget the visitor and start over at the intro
  const resetToIntro = () => {
    clearName();
    setName("");
    setReady(false);
    setMaximized(false);
    setResetStage("idle");
    setTabs(INITIAL_TABS);
    setActiveKey(DEFAULT_APP_ID);
    tabSeq.current = 0;
    setResetSignal((n) => n + 1); // stops music and drops its queue
    setPhase("intro");
    const body = windowRef.current?.querySelector<HTMLElement>(".window-body");
    if (body) body.scrollTop = 0;
  };

  const hasChrome = phase === "windowed";
  const inWorkspace = phase === "closing" || phase === "windowed";
  const small = hasChrome && !maximized;

  const { pos, dragging, handlers } = useDraggable(windowRef, small);
  const title = useGlitchTitle(hasChrome);

  useEffect(() => {
    if (phase === "flicker") {
      const t = setTimeout(() => setPhase("boot"), FLICKER_FALLBACK_MS);
      return () => clearTimeout(t);
    }
    if (phase === "clear") {
      const t = setTimeout(() => setPhase("closing"), CLEAR_MS);
      return () => clearTimeout(t);
    }
  }, [phase]);

  // let the window finish shrinking and the whoami line type before the page appears
  useEffect(() => {
    if (phase !== "windowed") return;
    const t = setTimeout(() => setReady(true), 2600);
    return () => clearTimeout(t);
  }, [phase]);

  const handleAnimationEnd = (e: AnimationEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.pseudoElement) return;
    if (phase === "flicker") setPhase("boot");
  };

  const windowClass = [
    "window",
    hasChrome && "window--chrome",
    small && "window--small",
    dragging && "window--dragging",
    phase === "flicker" && "window--flicker",
    phase === "boot" && "window--power-on",
  ]
    .filter(Boolean)
    .join(" ");

  const windowStyle = {
    "--x": `${pos.x}px`,
    "--y": `${pos.y}px`,
  } as CSSProperties;

  return (
    <div className="stage" ref={stageRef}>
      {ready && (
        <div className="page" inert={resetStage !== "idle"}>
          <div className="page-body" ref={bodyRef}>
            <Content />
          </div>
        </div>
      )}

      <div
        ref={windowRef}
        className={windowClass}
        style={windowStyle}
        onAnimationEnd={handleAnimationEnd}
        inert={resetStage !== "idle"}
      >
        <header className="titlebar" inert={!hasChrome} {...handlers}>
          <span className="titlebar-title">{title}</span>
          <div className="winbtns">
            {/* minimize and close are placeholders for now */}
            <button type="button" className="winbtn" aria-label="Minimize">
              <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                <path d="M1 5h8" />
              </svg>
            </button>
            <button
              type="button"
              className="winbtn"
              aria-label={maximized ? "Restore" : "Fullscreen"}
              onClick={() => setMaximized((m) => !m)}
            >
              <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                {maximized ? (
                  <path d="M3 1.5h5.5V7M1.5 3h5.5v5.5H1.5z" />
                ) : (
                  <path d="M1.5 1.5h7v7h-7z" />
                )}
              </svg>
            </button>
            <button type="button" className="winbtn" aria-label="Close">
              <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
                <path d="M1.5 1.5l7 7M8.5 1.5l-7 7" />
              </svg>
            </button>
          </div>
        </header>

        <div
          className={`window-body${
            inWorkspace ? " window-body--workspace" : ""
          }`}
        >
          {mounted && (phase === "intro" || phase === "flicker") && (
            <Intro
              onSubmit={setName}
              onComplete={() => setPhase("flicker")}
            />
          )}
          {phase === "boot" && <Boot onDone={() => setPhase("clear")} />}
          {phase === "clear" && (
            <div className="term">
              <span className="cursor" aria-hidden="true" />
            </div>
          )}
          {inWorkspace && (
            <MusicProvider resetSignal={resetSignal}>
              <div className="workspace">
                <TabBar
                  tabs={tabViews}
                  activeKey={activeKey}
                  visible={hasChrome}
                  onSelect={setActiveKey}
                  onClose={closeTab}
                  onOpen={openApp}
                />
                {tabs.map((tab) => {
                  const app = getApp(tab.appId);
                  if (!app) return null;
                  const App = app.component;
                  const selected = tab.key === activeKey;
                  return (
                    <div
                      key={tab.key}
                      className="tab-panel"
                      role="tabpanel"
                      hidden={!selected}
                    >
                      <App
                        name={name}
                        active={selected && phase === "windowed"}
                        showCommand={phase === "windowed"}
                        onIntroDone={() => setPhase("windowed")}
                        onReset={startReset}
                        onOpenApp={openApp}
                        scrollRef={bodyRef}
                      />
                    </div>
                  );
                })}
              </div>
            </MusicProvider>
          )}
        </div>
      </div>

      {resetStage === "confirm" && (
        <ResetConfirm
          name={name}
          onCancel={() => {
            setResetStage("idle");
            focusActiveApp();
          }}
          onConfirm={resetToIntro}
        />
      )}
    </div>
  );
}