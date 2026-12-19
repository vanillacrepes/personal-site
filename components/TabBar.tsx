"use client";

import { useEffect, useRef, useState } from "react";
import { APPS } from "@/lib/apps";

export type TabView = {
  key: string;
  appId: string;
  label: string;
  closable: boolean;
};

type Props = {
  tabs: TabView[];
  activeKey: string;
  /** False while the bar is collapsed (window still fullscreen). */
  visible: boolean;
  onSelect: (key: string) => void;
  onClose: (key: string) => void;
  onOpen: (appId: string) => void;
};

export default function TabBar({
  tabs,
  activeKey,
  visible,
  onSelect,
  onClose,
  onOpen,
}: Props) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuWrapRef = useRef<HTMLDivElement>(null);

  // dismiss the "+" menu on outside press or Escape
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!menuWrapRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <div
      className={`tabbar${menuOpen ? " tabbar--open" : ""}`}
      role="tablist"
      aria-label="Terminal tabs"
      inert={!visible}
    >
      <div className="tabbar-tabs">
        {tabs.map((tab) => {
          const selected = tab.key === activeKey;
          return (
            <div
              key={tab.key}
              className={`tab${selected ? " tab--active" : ""}`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={selected}
                className="tab-main"
                onClick={() => onSelect(tab.key)}
              >
                {tab.label}
              </button>
              {tab.closable && (
                <button
                  type="button"
                  className="tab-close"
                  aria-label={`Close ${tab.label}`}
                  onClick={() => onClose(tab.key)}
                >
                  ×
                </button>
              )}
            </div>
          );
        })}
      </div>

      <div className="tabbar-add" ref={menuWrapRef}>
        <button
          type="button"
          className="tabadd"
          aria-label="Open an app"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((o) => !o)}
        >
          +
        </button>
        {menuOpen && (
          <div className="tabmenu" role="menu">
            {APPS.map((app) => {
              const open = tabs.some((t) => t.appId === app.id);
              return (
                <button
                  key={app.id}
                  type="button"
                  role="menuitem"
                  className="tabmenu-item"
                  onClick={() => {
                    onOpen(app.id);
                    setMenuOpen(false);
                  }}
                >
                  <span className="tabmenu-label">
                    {app.label}
                    {open && <span className="dim"> · open</span>}
                  </span>
                  <span className="tabmenu-hint">{app.hint}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
