"use client";

import { useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { detectBrowser } from "@/lib/browser";
import { useTypewriter } from "@/hooks/useTypewriter";
import CommandLine from "./CommandLine";

const COMMAND = "whoami";
const MOTTO = "memento mori; memento vivere";
const HOLD_MS = 1500; // how long the motto sits before it breaks down
const GLYPHS = "!<>-_\\/[]{}=+*^?#%&$@";

// scramble tuning
const TICK_MS = 50;
const SPREAD_MS = 2200;
const MIN_SCRAMBLE_MS = 600;
const MAX_SCRAMBLE_MS = 1300;

type Stage = "motto" | "scramble" | "done";

const randomGlyph = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)];

export default function Closing({
  name,
  active = true,
  showCommand,
  onDone,
  onReset,
  onOpenApp,
  scrollRef,
}: {
  name: string;
  active?: boolean;
  showCommand: boolean;
  onDone: () => void;
  onReset: () => void;
  onOpenApp?: (appId: string) => void;
  scrollRef: RefObject<HTMLElement | null>;
}) {
  const welcome = `welcome, ${name}`;
  const onDoneRef = useRef(onDone);
  const [prompt] = useState(
    () => `${name.toLowerCase().replace(/\s+/g, "_")}@${detectBrowser()}:`,
  );
  const [stage, setStage] = useState<Stage>("motto");
  const [text, setText] = useState("");
  const [commandDone, setCommandDone] = useState(false);
  // the expand animation only plays once; tab switches must not replay it
  const [commandShown, setCommandShown] = useState(false);

  // types after the window has finished shrinking and the line has expanded
  const command = useTypewriter(COMMAND, {
    active: showCommand,
    speed: 80,
    startDelay: 1200,
    onDone: () => setCommandDone(true),
  });

  useEffect(() => {
    onDoneRef.current = onDone;
  });

  // 1. type the motto, hold, then begin the scramble
  useEffect(() => {
    if (stage !== "motto") return;
    const timer =
      text.length < MOTTO.length
        ? setTimeout(
            () => setText(MOTTO.slice(0, text.length + 1)),
            (text.length === 0 ? 450 : 0) + 55 + Math.random() * 30,
          )
        : setTimeout(() => setStage("scramble"), HOLD_MS);
    return () => clearTimeout(timer);
  }, [stage, text]);

  // 2. scramble the motto into the welcome, left to right with jitter
  useEffect(() => {
    if (stage !== "scramble") return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setText(welcome);
      setStage("done");
      return;
    }

    const length = Math.max(MOTTO.length, welcome.length);
    const plan = Array.from({ length }, (_, i) => {
      const start =
        (i / length) * SPREAD_MS * 0.6 + Math.random() * SPREAD_MS * 0.4;
      return {
        from: MOTTO[i] ?? "",
        to: welcome[i] ?? "",
        start,
        end:
          start +
          MIN_SCRAMBLE_MS +
          Math.random() * (MAX_SCRAMBLE_MS - MIN_SCRAMBLE_MS),
        glyph: randomGlyph(),
      };
    });

    const t0 = performance.now();
    const interval = setInterval(() => {
      const t = performance.now() - t0;
      let out = "";
      let finished = true;

      for (const c of plan) {
        if (t >= c.end) {
          out += c.to;
        } else {
          finished = false;
          if (t < c.start) {
            out += c.from;
          } else {
            if (Math.random() < 0.35) c.glyph = randomGlyph();
            out += c.from === " " && c.to === " " ? " " : c.glyph;
          }
        }
      }

      setText(out);
      if (finished) {
        clearInterval(interval);
        setStage("done");
      }
    }, TICK_MS);

    return () => clearInterval(interval);
  }, [stage, welcome]);

  // 3. settle on the welcome, then let the window shrink
  useEffect(() => {
    if (stage !== "done") return;
    const timer = setTimeout(() => onDoneRef.current(), 800);
    return () => clearTimeout(timer);
  }, [stage]);

  return (
    <div className="term term--fit">
      {showCommand && (
        <div
          className={`line line--command${
            commandShown ? " line--command-settled" : ""
          }`}
          onAnimationEnd={() => setCommandShown(true)}
        >
          <span className="label">{prompt}</span> <span>{command}</span>
        </div>
      )}

      <div className="line">
        {text}
        {!commandDone && <span className="cursor" aria-hidden="true" />}
      </div>

      {commandDone && (
        <CommandLine
          name={name}
          active={active}
          scrollRef={scrollRef}
          onReset={onReset}
          onOpenApp={onOpenApp}
        />
      )}
    </div>
  );
}