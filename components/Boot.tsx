"use client";

import { useEffect, useRef, useState } from "react";
import { useTypewriter } from "@/hooks/useTypewriter";

const CHECKS = ["os", "display", "audio", "user"] as const;
const DOT_COUNT = 6;
const FINAL_LINE = "core systems functional.";

// timing (ms)
const FIRST_DOT_LAG = 120;
const DOT_MIN = 70;
const DOT_JITTER = 90;
const OK_DELAY = 140;
const NEXT_LINE_DELAY = 160;
const FINAL_TYPE_SPEED = 14;
const FINAL_START_DELAY = 120;
const PAUSE_BEFORE_CLEAR = 700;

export default function Boot({ onDone }: { onDone: () => void }) {
  const doneTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const [line, setLine] = useState(0); // which check is running
  const [dots, setDots] = useState(0); // dots typed so far on that check
  const [ok, setOk] = useState(false); // has "ok." landed yet
  const allChecked = line >= CHECKS.length;

  // dots creep out one at a time, then "ok.", then the next check starts
  useEffect(() => {
    if (allChecked) return;
    let timer: ReturnType<typeof setTimeout>;

    if (ok) {
      timer = setTimeout(() => {
        setLine((l) => l + 1);
        setDots(0);
        setOk(false);
      }, NEXT_LINE_DELAY);
    } else if (dots < DOT_COUNT) {
      const lag = dots === 0 ? FIRST_DOT_LAG : 0;
      timer = setTimeout(
        () => setDots((d) => d + 1),
        lag + DOT_MIN + Math.random() * DOT_JITTER,
      );
    } else {
      timer = setTimeout(() => setOk(true), OK_DELAY);
    }

    return () => clearTimeout(timer);
  }, [line, dots, ok, allChecked]);

  const final = useTypewriter(FINAL_LINE, {
    active: allChecked,
    speed: FINAL_TYPE_SPEED,
    startDelay: FINAL_START_DELAY,
    onDone: () => {
      doneTimer.current = setTimeout(onDone, PAUSE_BEFORE_CLEAR);
    },
  });

  useEffect(() => () => clearTimeout(doneTimer.current), []);

  return (
    <div className="term">
      {CHECKS.slice(0, line).map((check) => (
        <div className="line" key={check}>
          {check}
          {".".repeat(DOT_COUNT)} <span className="ok">ok.</span>
        </div>
      ))}

      {!allChecked && (
        <div className="line">
          {CHECKS[line]}
          {".".repeat(dots)}
          {ok && (
            <>
              {" "}
              <span className="ok">ok.</span>
            </>
          )}
          <span className="cursor" aria-hidden="true" />
        </div>
      )}

      {allChecked && (
        <div className="line line--gold">
          {final}
          <span className="cursor" aria-hidden="true" />
        </div>
      )}
    </div>
  );
}