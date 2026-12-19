import { useEffect, useRef, useState } from "react";

type Options = {
  /** Only types while true. Typed text is kept when this turns false. */
  active: boolean;
  /** Base delay between characters, in ms. */
  speed?: number;
  /** Pause before the first character, in ms. */
  startDelay?: number;
  onDone?: () => void;
};

export function useTypewriter(
  text: string,
  { active, speed = 70, startDelay = 0, onDone }: Options,
): string {
  const [count, setCount] = useState(0);
  const onDoneRef = useRef(onDone);

  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    if (!active) return;

    let i = 0;
    let timer: ReturnType<typeof setTimeout>;
    setCount(0);

    const tick = () => {
      i += 1;
      setCount(i);
      if (i >= text.length) {
        onDoneRef.current?.();
        return;
      }
      // a little jitter so it reads as typing, not a ticker
      timer = setTimeout(tick, speed + Math.random() * 45);
    };

    timer = setTimeout(tick, startDelay + speed);
    return () => clearTimeout(timer);
  }, [text, active, speed, startDelay]);

  return text.slice(0, count);
}
