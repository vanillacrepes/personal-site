"use client";

import { useEffect, useRef, useState } from "react";

/** Butterfly (the word "love" hidden in its wings). Rendered as a fixed-width grid. */
const ART = [
  "                `         '",
  ";,,,             `       '             ,,,;",
  "`YES8888bo.       :     :       .od8888YES'",
  "  888IO8DO88b.     :   :     .d8888I8DO88",
  "  8LOVEY'  `Y8b.   `   '   .d8Y'  `YLOVE8",
  " jTHEE!  .db.  Yb. '   ' .dY  .db.  8THEE!",
  "   `888  Y88Y    `b ( ) d'    Y88Y  888'",
  "    8MYb  '\"        ,',        \"'  dMY8",
  "   j8prECIOUSgf\"'   ':'   `\"?g8prECIOUSk",
  "     'Y'   .8'     d' 'b     '8.   'Y'",
  "      !   .8' db  d'; ;`b  db '8.   !",
  "         d88  `'  8 ; ; 8  `'  88b",
  "        d88Ib   .g8 ',' 8g.   dI88b",
  "       :888LOVE88Y'     'Y88LOVE888:",
  "       '! THEE888'       `888THEE !'",
  "          '8Y  `Y         Y'  Y8'",
  "           Y                   Y",
  "           !                   !",
];

const GLYPHS = "!<>-_\\/[]{}=+*^?#%&$@";
const TICK_MS = 45;
const WAVE_MS = 1000; // how long the scramble wave takes from the center to the corners
const SETTLE_MIN = 260; // how long each character flickers once the wave reaches it
const SETTLE_MAX = 650;

const ROWS = ART.length;
const COLS = Math.max(...ART.map((line) => line.length));
const CENTER_X = (COLS - 1) / 2;
const CENTER_Y = (ROWS - 1) / 2;
const MAX_DIST = Math.hypot(CENTER_X, CENTER_Y);

type Cell = {
  row: number;
  col: number;
  ch: string;
  start: number;
  end: number;
  glyph: string;
};

const randomGlyph = () => GLYPHS[Math.floor(Math.random() * GLYPHS.length)];

function blankFrame(): string {
  const row = " ".repeat(COLS);
  return Array.from({ length: ROWS }, () => row).join("\n");
}

function planCells(): { cells: Cell[]; duration: number } {
  const cells: Cell[] = [];
  let duration = 0;
  for (let row = 0; row < ROWS; row++) {
    for (let col = 0; col < ART[row].length; col++) {
      const ch = ART[row][col];
      if (ch === " ") continue;
      const dist = Math.min(1, Math.hypot(col - CENTER_X, row - CENTER_Y) / MAX_DIST);
      const start = dist * WAVE_MS * 0.9 + Math.random() * WAVE_MS * 0.1;
      const end = start + SETTLE_MIN + Math.random() * (SETTLE_MAX - SETTLE_MIN);
      cells.push({ row, col, ch, start, end, glyph: randomGlyph() });
      if (end > duration) duration = end;
    }
  }
  return { cells, duration };
}

/**
 * First screen of the page: a full viewport of blank black behind the terminal
 * with the butterfly scrambling in from its center outwards, then a dim hint
 * at the bottom nudging the visitor to scroll (which also starts the music).
 */
export default function Hero() {
  const [frame, setFrame] = useState(blankFrame);
  const [done, setDone] = useState(false);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setFrame(ART.join("\n"));
      setDone(true);
      return;
    }

    const { cells, duration } = planCells();
    const grid: string[][] = ART.map((line) => Array.from({ length: COLS }, (_, i) => line[i] ?? " "));
    const t0 = performance.now();

    const tick = () => {
      const t = performance.now() - t0;
      let finished = true;
      for (const c of cells) {
        if (t >= c.end) {
          grid[c.row][c.col] = c.ch;
        } else {
          finished = false;
          if (t < c.start) {
            grid[c.row][c.col] = " ";
          } else {
            if (Math.random() < 0.5) c.glyph = randomGlyph();
            grid[c.row][c.col] = c.glyph;
          }
        }
      }
      setFrame(grid.map((row) => row.join("")).join("\n"));
      if (finished || t >= duration) {
        if (timerRef.current) clearInterval(timerRef.current);
        timerRef.current = null;
        setFrame(ART.join("\n"));
        setDone(true);
      }
    };

    tick();
    timerRef.current = setInterval(tick, TICK_MS);
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      timerRef.current = null;
    };
  }, []);

  return (
    <section className="hero" aria-label="welcome">
      <pre className="hero-art" aria-hidden="true">{frame}</pre>
      <p className={`hero-hint${done ? " hero-hint--shown" : ""}`}>
        psst, scroll down !
      </p>
    </section>
  );
}
