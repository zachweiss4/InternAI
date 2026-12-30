/** Shortest wait between two frames; with display rates of 60 to 144 Hz this gives 30 to 36 a second. */
const MIN_FRAME_GAP_MS = 25;

/**
 * Redraws a slow, soft background shader about 30 times a second instead of at the
 * display's rate. Each new frame also makes the browser blend every translucent and
 * blurred surface above it again, so frames nobody can tell apart are expensive.
 *
 * `soon` draws on the next display frame, for something the eye follows (the pointer).
 */
export function startShaderLoop(draw: (now: number) => void): { soon(): void; stop(): void } {
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastDrawn = Number.NEGATIVE_INFINITY;

  const request = () => {
    timer = undefined;
    frame = requestAnimationFrame(run);
  };
  const run = (now: number) => {
    // A late request can be answered with the display frame that has just gone by.
    if (now - lastDrawn < MIN_FRAME_GAP_MS) return request();
    lastDrawn = now;
    draw(now);
    timer = setTimeout(request, Math.max(0, now + MIN_FRAME_GAP_MS - performance.now()));
  };

  run(performance.now());

  return {
    soon() {
      if (timer === undefined) return;
      clearTimeout(timer);
      lastDrawn = Number.NEGATIVE_INFINITY;
      request();
    },
    stop() {
      clearTimeout(timer);
      cancelAnimationFrame(frame);
    },
  };
}
