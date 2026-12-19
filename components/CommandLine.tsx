"use client";

import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, RefObject } from "react";
import { SECTIONS } from "@/lib/sections";
import { makePrompt } from "@/lib/browser";
import { useMusic } from "./MusicProvider";

type OutLine = { head?: string; text: string; tone?: "error" | "dim" };

const COMMANDS = [
  "help",
  "go",
  "ls",
  "top",
  "find",
  "next",
  "prev",
  "play",
  "clear",
  "reset",
];
const ALIASES: Record<string, string> = {
  "?": "help",
  cd: "go",
  goto: "go",
  grep: "find",
  search: "find",
  n: "next",
  p: "prev",
  cls: "clear",
};

const HELP: OutLine[] = [
  { head: "help", text: "show this list" },
  { head: "go <section>", text: "jump to a section (cd works too)" },
  { head: "ls", text: "list the sections" },
  { head: "find <word>", text: "highlight matches, jump to the first" },
  { head: "next, prev", text: "step through matches" },
  { head: "top", text: "back to the start" },
  { head: "play <link>", text: "play a youtube or spotify link" },
  { head: "clear", text: "remove highlights (esc works too)" },
  { head: "reset", text: "forget who you are and start over" },
  { text: "tab completes. up arrow repeats.", tone: "dim" },
];

/* ---------- highlight helpers (CSS Custom Highlight API) ---------- */

type HighlightRegistry = {
  set(name: string, h: object): void;
  delete(name: string): void;
};
type HighlightCtor = new (...ranges: Range[]) => object;

function highlightApi() {
  const registry = (CSS as unknown as { highlights?: HighlightRegistry })
    .highlights;
  const Ctor = (globalThis as unknown as { Highlight?: HighlightCtor })
    .Highlight;
  return registry && Ctor ? { registry, Ctor } : null;
}

function clearHighlights() {
  const api = highlightApi();
  if (api) {
    api.registry.delete("find");
    api.registry.delete("find-active");
  } else {
    window.getSelection()?.removeAllRanges();
  }
}

function paintHighlights(ranges: Range[], active: number) {
  const api = highlightApi();
  if (api) {
    api.registry.delete("find");
    api.registry.delete("find-active");
    api.registry.set("find", new api.Ctor(...ranges));
    const hl = new api.Ctor(ranges[active]) as { priority?: number };
    hl.priority = 1;
    api.registry.set("find-active", hl);
  } else {
    // no Highlight API: fall back to selecting the current match
    const sel = window.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(ranges[active]);
  }
}

function findRanges(root: Element, query: string): Range[] {
  const needle = query.toLowerCase();
  const ranges: Range[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = (node.textContent ?? "").toLowerCase();
    let from = 0;
    for (;;) {
      const i = text.indexOf(needle, from);
      if (i === -1) break;
      const range = document.createRange();
      range.setStart(node, i);
      range.setEnd(node, i + needle.length);
      ranges.push(range);
      from = i + needle.length;
    }
  }
  return ranges;
}

/** Scrolls only the given container, never the page or the window. */
function scrollInside(
  container: HTMLElement,
  target: Element | Range,
  anchor: number,
) {
  const c = container.getBoundingClientRect();
  const t = target.getBoundingClientRect();
  const top =
    container.scrollTop + (t.top - c.top) - container.clientHeight * anchor - 12;
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  container.scrollTo({
    top: Math.max(0, top),
    behavior: reduce ? "auto" : "smooth",
  });
}

/* ---------- component ---------- */

type LogEntry = { cmd: string; out: OutLine[] };

export default function CommandLine({
  name,
  active = true,
  scrollRef,
  onReset,
  onOpenApp,
}: {
  name: string;
  /** Only the visible tab may grab focus or swallow stray typing. */
  active?: boolean;
  scrollRef?: RefObject<HTMLElement | null>;
  onReset: () => void;
  onOpenApp?: (appId: string) => void;
}) {
  const prompt = makePrompt(name);
  const music = useMusic();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const history = useRef<string[]>([]);
  const historyPos = useRef(-1);
  const matches = useRef<Range[]>([]);
  const current = useRef(0);

  const [value, setValue] = useState("");
  const [caret, setCaret] = useState(0);
  const [log, setLog] = useState<LogEntry[]>([]);

  // highlights belong to the page content, so only clean up on unmount
  useEffect(() => clearHighlights, []);

  // focus while this tab is visible, and pull stray typing into the prompt
  useEffect(() => {
    if (!active) return;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1) return;
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLButtonElement ||
        el instanceof HTMLTextAreaElement
      )
        return;
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [active]);

  // keep the newest output and the prompt in view inside the tab
  useEffect(() => {
    const container = rootRef.current?.closest<HTMLElement>(".tab-panel");
    if (container) container.scrollTop = container.scrollHeight;
  }, [log.length]);

  const setInput = (next: string) => {
    setValue(next);
    setCaret(next.length);
  };

  const syncCaret = (el: HTMLInputElement) =>
    setCaret(el.selectionStart ?? el.value.length);

  const clearAll = () => {
    clearHighlights();
    matches.current = [];
    setLog([]);
  };

  const showMatch = (index: number) => {
    const ranges = matches.current;
    const container = scrollRef?.current;
    if (!ranges.length || !container) return 0;
    const i = (index + ranges.length) % ranges.length;
    current.current = i;
    paintHighlights(ranges, i);
    scrollInside(container, ranges[i], 0.33);
    return i;
  };

  /** Runs a command. Returns its output lines, or null when it clears the log. */
  const execute = async (raw: string): Promise<OutLine[] | null> => {
    const [word, ...rest] = raw.trim().split(/\s+/);
    const cmd = ALIASES[word.toLowerCase()] ?? word.toLowerCase();
    const arg = rest.join(" ");
    const container = scrollRef?.current;

    switch (cmd) {
      case "help":
        return HELP;

      case "ls":
        return [{ head: "sections", text: SECTIONS.join("   ") }];

      case "go": {
        if (!arg) {
          return [
            { head: "sections", text: SECTIONS.join("   ") },
            { text: "usage: go <section>", tone: "dim" },
          ];
        }
        const key = arg.toLowerCase().replace(/^~?\/?/, "");
        const id =
          SECTIONS.find((s) => s === key) ??
          SECTIONS.find((s) => s.startsWith(key));
        const el = id
          ? container?.querySelector<HTMLElement>(`[data-section="${id}"]`)
          : null;
        if (!id || !el || !container) {
          return [{ text: `no section “${arg}”. try ls`, tone: "error" }];
        }
        scrollInside(container, el, 0);
        return [{ text: `moved to ~/${id}` }];
      }

      case "top":
        container?.scrollTo({
          top: 0,
          behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "auto"
            : "smooth",
        });
        return [];

      case "find": {
        if (arg.length < 2) {
          return [{ text: "usage: find <word> (2+ characters)", tone: "error" }];
        }
        const root = container?.querySelector(".content");
        const ranges = root ? findRanges(root, arg) : [];
        if (!ranges.length) {
          clearHighlights();
          matches.current = [];
          return [{ text: `no matches for “${arg}”`, tone: "error" }];
        }
        matches.current = ranges;
        showMatch(0);
        const n = ranges.length;
        return [
          {
            text:
              n === 1
                ? `1 match for “${arg}”`
                : `${n} matches for “${arg}”. next and prev step through them.`,
          },
        ];
      }

      case "next":
      case "prev": {
        if (!matches.current.length) {
          return [{ text: "nothing to step through. try find <word>", tone: "dim" }];
        }
        const i = showMatch(current.current + (cmd === "next" ? 1 : -1));
        return [{ text: `match ${i + 1} of ${matches.current.length}` }];
      }

      case "play": {
        onOpenApp?.("music");
        if (!arg) {
          const res = await music.playDefault();
          if (res && !res.ok) return [{ text: res.error, tone: "error" }];
          return [
            {
              text: res
                ? `playing the default playlist: ${res.title} (${res.count} tracks)`
                : "music: playing",
              tone: "dim",
            },
          ];
        }
        const res = await music.loadLink(arg, true);
        if (!res.ok) return [{ text: res.error, tone: "error" }];
        return [
          {
            text: `playing ${res.title} · ${res.count} track${res.count === 1 ? "" : "s"}`,
          },
        ];
      }

      case "clear":
        clearAll();
        return null;

      case "reset":
        clearAll();
        onReset();
        return null;

      default:
        return [{ text: `command not found: ${word}. type help`, tone: "error" }];
    }
  };

  const complete = () => {
    const goMatch = value.match(/^(go|cd|goto)\s+(\S*)$/i);
    const pool: readonly string[] = goMatch
      ? SECTIONS
      : /\s/.test(value)
        ? []
        : COMMANDS;
    const stem = (goMatch ? goMatch[2] : value).toLowerCase();
    const hits = pool.filter((p) => p.startsWith(stem));

    if (hits.length === 1) {
      setInput(goMatch ? `${goMatch[1]} ${hits[0]}` : `${hits[0]} `);
    } else if (hits.length > 1) {
      setLog((l) => [...l, { cmd: value, out: [{ text: hits.join("   "), tone: "dim" }] }]);
    }
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    switch (e.key) {
      case "Enter": {
        const line = value.trim();
        historyPos.current = -1;
        setInput("");
        if (line) {
          const h = history.current;
          if (h[h.length - 1] !== line) h.push(line);
          // some commands (play) wait on the network before printing output
          void execute(line).then((out) => {
            if (out) setLog((l) => [...l, { cmd: line, out }]);
          });
        }
        break;
      }
      case "ArrowUp": {
        e.preventDefault();
        const h = history.current;
        if (!h.length) break;
        historyPos.current = Math.min(h.length - 1, historyPos.current + 1);
        setInput(h[h.length - 1 - historyPos.current]);
        break;
      }
      case "ArrowDown": {
        e.preventDefault();
        const h = history.current;
        if (historyPos.current > 0) {
          historyPos.current -= 1;
          setInput(h[h.length - 1 - historyPos.current]);
        } else {
          historyPos.current = -1;
          setInput("");
        }
        break;
      }
      case "Tab":
        e.preventDefault();
        complete();
        break;
      case "Escape":
        clearHighlights();
        matches.current = [];
        break;
    }
  };

  return (
    <div className="cmd" ref={rootRef}>
      {log.map((entry, i) => (
        <div key={i}>
          <div className="line">
            <span className="label">{prompt}</span> <span>{entry.cmd}</span>
          </div>
          {entry.out.map((line, j) => (
            <div
              key={j}
              className={`out-line${line.tone ? ` out-line--${line.tone}` : ""}`}
            >
              {line.head && <span className="out-head">{line.head}</span>}
              {line.text}
            </div>
          ))}
        </div>
      ))}

      <div className="line cmdline">
        <span className="label">{prompt}</span>{" "}
        <span>{value.slice(0, caret)}</span>
        <span className="cursor" aria-hidden="true" />
        <span>{value.slice(caret)}</span>
        <input
          ref={inputRef}
          className="ghost-input"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            syncCaret(e.target);
          }}
          onSelect={(e) => syncCaret(e.currentTarget)}
          onKeyUp={(e) => syncCaret(e.currentTarget)}
          onKeyDown={onKeyDown}
          autoComplete="off"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="go"
          aria-label="Command"
        />
      </div>
    </div>
  );
}
