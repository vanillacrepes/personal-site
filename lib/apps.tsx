import type { ComponentType, RefObject } from "react";
import Shell from "@/components/apps/Shell";
import Music from "@/components/apps/Music";

/**
 * Props every terminal "app" (tab) receives. Everything beyond `name` and
 * `active` is terminal plumbing meant for the built-in shell; new apps can
 * ignore it.
 */
export type AppProps = {
  /** The visitor's name. */
  name: string;
  /** True while this app's tab is the visible one. Use it to pause timers,
   *  skip focus stealing, etc. */
  active: boolean;
  /** Shell only: the window has finished shrinking, so play the whoami bit. */
  showCommand?: boolean;
  /** Shell only: the welcome sequence has settled and the window can shrink. */
  onIntroDone?: () => void;
  /** Shell only: the visitor ran `reset`. */
  onReset?: () => void;
  /** Shell only: the scrolling page content, for `go` / `find` / `top`. */
  scrollRef?: RefObject<HTMLElement | null>;
  /** Opens (or focuses) another app's tab, e.g. the shell's `play` command. */
  onOpenApp?: (appId: string) => void;
};

export type AppDefinition = {
  /** Stable id, also used as the React key base for tab instances. */
  id: string;
  /** Shown on the tab and in the "+" menu. */
  label: string;
  /** One-liner shown under the label in the "+" menu. */
  hint: string;
  component: ComponentType<AppProps>;
  /** The home tab can't be closed. Defaults to true. */
  closable?: boolean;
};

/**
 * Registry of mini-applications available as tabs.
 * To add one: build a component that takes `AppProps` and list it here.
 */
export const APPS: readonly AppDefinition[] = [
  {
    id: "shell",
    label: "shell",
    hint: "whoami, go, find…",
    component: Shell,
    closable: false,
  },
  {
    id: "music",
    label: "music",
    hint: "default playlist, or type `play <link>` in the shell",
    component: Music,
  },
];

export const DEFAULT_APP_ID = "shell";

export function getApp(id: string): AppDefinition | undefined {
  return APPS.find((a) => a.id === id);
}
