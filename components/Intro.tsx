"use client";

import { useEffect, useRef, useState } from "react";
import { useTypewriter } from "@/hooks/useTypewriter";
import { saveName, MAX_NAME_LENGTH } from "@/lib/visitor";

type Step = "asking" | "input" | "greeting";

const QUESTION = "who are you?";
const PAUSE_AFTER_GREETING_MS = 900;

type Props = {
  onSubmit: (name: string) => void;
  onComplete: () => void;
};

export default function Intro({ onSubmit, onComplete }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const completeTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [step, setStep] = useState<Step>("asking");
  const [draft, setDraft] = useState("");
  const [name, setName] = useState("");

  const question = useTypewriter(QUESTION, {
    active: step === "asking",
    startDelay: 700,
    onDone: () => setStep("input"),
  });

  const greeting = useTypewriter(`hello, ${name}`, {
    active: step === "greeting",
    speed: 60,
    startDelay: 350,
    onDone: () => {
      completeTimer.current = setTimeout(onComplete, PAUSE_AFTER_GREETING_MS);
    },
  });

  useEffect(() => {
    if (step === "input") inputRef.current?.focus();
  }, [step]);

  useEffect(() => () => clearTimeout(completeTimer.current), []);

  const submit = () => {
    const clean = draft.trim().replace(/\s+/g, " ");
    if (!clean) return;
    saveName(clean);
    setName(clean);
    onSubmit(clean);
    setStep("greeting");
  };

  const inInput = step === "input";

  return (
    <div className="term" onClick={() => inputRef.current?.focus()}>
      <div className="line">
        <span className="label">stranger:</span> <span>{question}</span>
        {step === "asking" && <span className="cursor" aria-hidden="true" />}
      </div>

      {step !== "asking" && (
        <div className="line">
          <span className="label label--user">####:</span>{" "}
          <span>{inInput ? draft : name}</span>
          {inInput && (
            <>
              <span className="cursor" aria-hidden="true" />
              <input
                ref={inputRef}
                className="ghost-input"
                value={draft}
                maxLength={MAX_NAME_LENGTH}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") submit();
                }}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="go"
                aria-label="Your name"
              />
            </>
          )}
        </div>
      )}

      {step === "greeting" && (
        <div className="line">
          <span className="label">stranger:</span> <span>{greeting}</span>
          <span className="cursor" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}
