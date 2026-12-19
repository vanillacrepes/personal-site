const GLYPHS = "!<>-_\\/[]{}=+*^?#%&$@";
const TICK_MS = 45;

export type ScrambleHandle = {
  /** Resolves when the run ends (or is cancelled). */
  done: Promise<void>;
  /** Stops the run and puts the original text back. */
  cancel: () => void;
  /** Puts the original text back (safe to call more than once). */
  restore: () => void;
};

type Entry = { node: Text; original: string; at: number[] };

const randomGlyph = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)];

/**
 * Breaks every character inside the given roots into random glyphs over
 * `durationMs`, then puts the original text back. Spaces are left alone so
 * the layout doesn't jump. With `keepNoise`, the text stays scrambled when
 * the run finishes (it's restored on `restore()` / `cancel()` instead).
 */
export function scrambleText(
  roots: HTMLElement[],
  durationMs = 900,
  { keepNoise = false }: { keepNoise?: boolean } = {},
): ScrambleHandle {
  const entries: Entry[] = [];

  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node: Node | null;
    while ((node = walker.nextNode())) {
      const original = node.textContent ?? "";
      if (!original.trim()) continue;
      entries.push({
        node: node as Text,
        original,
        at: Array.from(original, (ch) =>
          /\s/.test(ch) ? Infinity : Math.random() * durationMs * 0.7,
        ),
      });
    }
  }

  const restore = () => {
    for (const e of entries) e.node.textContent = e.original;
  };

  if (!entries.length) {
    return { done: Promise.resolve(), cancel: () => {}, restore };
  }

  let resolveDone!: () => void;
  const done = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const t0 = performance.now();
  let timer: ReturnType<typeof setInterval> | undefined;
  let finished = false;

  const tick = () => {
    const t = performance.now() - t0;
    if (t >= durationMs) {
      clearInterval(timer);
      finished = true;
      if (!keepNoise) restore();
      resolveDone();
      return;
    }
    for (const e of entries) {
      const orig = e.original;
      let out = "";
      for (let i = 0; i < orig.length; i++) {
        out += t >= e.at[i] ? randomGlyph() : orig[i];
      }
      e.node.textContent = out;
    }
  };

  const cancel = () => {
    if (finished) {
      restore();
      return;
    }
    finished = true;
    clearInterval(timer);
    restore();
    resolveDone();
  };

  tick();
  if (!finished) timer = setInterval(tick, TICK_MS);

  return { done, cancel, restore };
}
