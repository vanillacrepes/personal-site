"use client";

import { useEffect, useRef, useState } from "react";
import { useGlitchTitle } from "@/hooks/useGlitchTitle";
import { makePrompt } from "@/lib/browser";

// the same idle/alias glitch as the titlebar, trimmed to a single pair
const WORDS = ["someone"];
const ALIASES = ["ephemera"];

export default function ResetConfirm({
  name,
  onCancel,
  onConfirm,
}: {
  name: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const who = useGlitchTitle(true, WORDS, ALIASES);
  const prompt = makePrompt(name);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const submit = () => {
    if (draft === "y") onConfirm();
    else if (draft === "n") onCancel();
  };

  return (
    <div className="reset-screen" onClick={() => inputRef.current?.focus()}>
      <div className="term">
        <div className="line">
          <span className="label">{who}</span>: are you sure? (y/n)
        </div>

        <div className="line">
          <span className="label">{prompt}</span> <span>{draft}</span>
          <span className="cursor" aria-hidden="true" />
          <input
            ref={inputRef}
            className="ghost-input"
            value={draft}
            maxLength={1}
            onChange={(e) =>
              setDraft(e.target.value.toLowerCase().replace(/[^yn]/g, ""))
            }
            onKeyDown={(e) => {
              if (e.key === "Enter") submit();
              else if (e.key === "Escape") onCancel();
            }}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            aria-label="Confirm reset (y/n)"
          />
        </div>
      </div>
    </div>
  );
}
