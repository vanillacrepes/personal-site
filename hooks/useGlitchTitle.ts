import { useEffect, useRef, useState } from "react";

const BASES = ["stranger", "someone?"];
const TARGETS = ["vanillacrepes", "ephemera"];
const GLYPHS = "!<>-_\\/[]{}=+*^?#%&$@";

const FRAMES = 6; // frames per morph
const FRAME_MS = 40;
const HOLD_MS = 500; // how long the alias stays readable
const CYCLE_MIN_MS = 3000; // one full cycle (idle + glitch) lasts 3-5s
const CYCLE_MAX_MS = 5000;
const GLITCH_MS = FRAMES * FRAME_MS * 2 + HOLD_MS;

const pick = <T>(arr: readonly T[]): T =>
  arr[Math.floor(Math.random() * arr.length)];

function mix(from: string, to: string, p: number): string {
  const len = Math.max(from.length, to.length);
  let out = "";
  for (let i = 0; i < len; i++) {
    const r = Math.random();
    if (r < p * 0.7) out += to[i] ?? "";
    else if (r < 0.75) out += pick([...GLYPHS]);
    else out += from[i] ?? "";
  }
  return out;
}

/**
 * A word that idles between `bases` and periodically glitches into a random
 * one of `targets` before settling back.
 */
export function useGlitchTitle(
  active: boolean,
  bases: readonly string[] = BASES,
  targets: readonly string[] = TARGETS,
): string {
  const [title, setTitle] = useState(bases[0]);
  const words = useRef({ bases, targets });
  words.current = { bases, targets };

  useEffect(() => {
    if (!active) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const { bases, targets } = words.current;
    let cancelled = false;
    const wait = (ms: number) =>
      new Promise<void>((resolve) => setTimeout(resolve, ms));

    const morph = async (from: string, to: string) => {
      for (let k = 1; k <= FRAMES; k++) {
        if (cancelled) return;
        setTitle(k === FRAMES ? to : mix(from, to, k / FRAMES));
        await wait(FRAME_MS);
      }
    };

    const run = async () => {
      let current = bases[0];
      while (!cancelled) {
        const cycle =
          CYCLE_MIN_MS + Math.random() * (CYCLE_MAX_MS - CYCLE_MIN_MS);
        await wait(cycle - GLITCH_MS);

        const target = pick(targets);
        await morph(current, target);
        current = target;
        await wait(HOLD_MS);

        const base = pick(bases);
        await morph(current, base);
        current = base;
      }
    };

    run();
    return () => {
      cancelled = true;
    };
  }, [active]);

  return title;
}