"use client";

import type { AppProps } from "@/lib/apps";
import Closing from "../Closing";
import { useRef } from "react";

/** The default tab: the welcome/whoami sequence plus the command line. */
export default function Shell({
  name,
  active,
  showCommand = false,
  onIntroDone,
  onReset,
  onOpenApp,
  scrollRef,
}: AppProps) {
  const fallbackRef = useRef<HTMLElement | null>(null);

  return (
    <Closing
      name={name}
      active={active}
      showCommand={showCommand}
      onDone={() => onIntroDone?.()}
      onReset={() => onReset?.()}
      onOpenApp={onOpenApp}
      scrollRef={scrollRef ?? fallbackRef}
    />
  );
}
