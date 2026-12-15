import { type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Smoothly animates container height transitions when inner content resizes,
 * respecting prefers-reduced-motion.
 */
export function useMorphHeight<T extends HTMLElement>(
  contentRef: RefObject<T | null>,
): RefObject<HTMLDivElement | null> {
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const inner = contentRef.current;
    if (!wrapper || !inner) return;

    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const update = () => {
      wrapper.style.height = `${inner.offsetHeight}px`;
    };
    update();

    if (reduced || typeof ResizeObserver === "undefined") {
      return;
    }

    const observer = new ResizeObserver(update);
    observer.observe(inner);

    const frame = requestAnimationFrame(() => {
      wrapper.style.transition = "height 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      wrapper.style.overflow = "hidden";
    });

    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [contentRef]);

  return wrapperRef;
}
