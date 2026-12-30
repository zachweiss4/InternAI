import type { CSSProperties } from 'react';

export interface RevealOptions {
  /** Where the element starts, as a CSS transform. It ends in its own place. */
  from: string;
  /** Seconds. */
  duration: number;
  /** Seconds. */
  delay?: number;
  ease?: string;
}

/**
 * Inline style for `.internai-reveal` (custom-style.css): the element fades in while it
 * moves into place. On its own it plays when the page is first painted; <Reveal> holds it
 * until the element is scrolled into view.
 */
export function revealStyle({ from, duration, delay = 0, ease }: RevealOptions): CSSProperties {
  return {
    // Revealed cards stay put when hovered; only their border and shadow react.
    transform: 'none',
    '--reveal-from': from,
    '--reveal-duration': `${duration}s`,
    '--reveal-delay': `${delay}s`,
    ...(ease && { '--reveal-ease': ease }),
  } as CSSProperties;
}
