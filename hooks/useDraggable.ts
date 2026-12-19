import { useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent, RefObject } from "react";

const clamp = (v: number, max: number) => Math.min(max, Math.max(-max, v));

/**
 * Offsets are measured from the window's centered position, and clamped
 * so the window can't be dragged off-screen.
 */
export function useDraggable(
  windowRef: RefObject<HTMLElement | null>,
  enabled: boolean,
) {
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{
    px: number;
    py: number;
    x: number;
    y: number;
    maxX: number;
    maxY: number;
  } | null>(null);

  const bounds = () => {
    const el = windowRef.current;
    if (!el) return { maxX: 0, maxY: 0 };
    return {
      maxX: Math.max(0, (window.innerWidth - el.offsetWidth) / 2),
      maxY: Math.max(0, (window.innerHeight - el.offsetHeight) / 2),
    };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (!enabled || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const { maxX, maxY } = bounds();
    drag.current = {
      px: e.clientX,
      py: e.clientY,
      x: pos.x,
      y: pos.y,
      maxX,
      maxY,
    };
    setDragging(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d) return;
    setPos({
      x: clamp(d.x + e.clientX - d.px, d.maxX),
      y: clamp(d.y + e.clientY - d.py, d.maxY),
    });
  };

  const end = () => {
    drag.current = null;
    setDragging(false);
  };

  // keep the window on-screen if the viewport shrinks
  useEffect(() => {
    if (!enabled) return;
    const onResize = () => {
      const { maxX, maxY } = bounds();
      setPos((p) => ({ x: clamp(p.x, maxX), y: clamp(p.y, maxY) }));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  return {
    pos,
    dragging,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: end,
      onPointerCancel: end,
    },
  };
}