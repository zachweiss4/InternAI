'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';
import { type RevealOptions, revealStyle } from '@/lib/reveal-style';

interface RevealProps extends RevealOptions {
  as?: 'div' | 'header' | 'aside' | 'article' | 'li';
  /** Share of the element that must be on screen before it appears. */
  amount: number;
  className?: string;
  children: ReactNode;
}

/** Fades and moves its content into place the first time it is scrolled into view. */
export function Reveal({ as = 'div', amount, className = '', children, ...reveal }: RevealProps) {
  const Tag = as as 'div';
  const ref = useRef<HTMLDivElement>(null);
  const [waiting, setWaiting] = useState(true);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        setWaiting(false);
      },
      { threshold: amount },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [amount]);

  return (
    <Tag
      ref={ref}
      data-waiting={waiting || undefined}
      className={`internai-reveal ${className}`}
      style={revealStyle(reveal)}
    >
      {children}
    </Tag>
  );
}
