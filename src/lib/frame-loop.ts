type Draw = (now: number) => void;

/** Shortest wait between two frames; with display rates of 60 to 144 Hz this gives 30 to 36 a second. */
const MIN_FRAME_GAP_MS = 25;

const draws = new Set<Draw>();
let frame = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let lastDrawn = Number.NEGATIVE_INFINITY;

function request() {
  timer = undefined;
  frame = requestAnimationFrame(run);
}

function run(now: number) {
  // A late request can be answered with the display frame that has just gone by.
  if (now - lastDrawn < MIN_FRAME_GAP_MS) return request();
  lastDrawn = now;
  for (const draw of draws) draw(now);
  timer = setTimeout(request, Math.max(0, now + MIN_FRAME_GAP_MS - performance.now()));
}

/**
 * Draws now, and then about 30 times a second instead of at the display's rate. For the
 * slow motion that never ends (the background shaders and what floats above them): each
 * new frame makes the browser blend every translucent and blurred surface again, so
 * frames nobody can tell apart are expensive. All loops draw in the same frames.
 *
 * `soon` draws on the next display frame, for something the eye follows (the pointer).
 */
export function startFrameLoop(draw: Draw): { soon(): void; stop(): void } {
  draw(performance.now());
  draws.add(draw);
  if (draws.size === 1) request();

  return {
    soon() {
      if (timer === undefined) return;
      clearTimeout(timer);
      lastDrawn = Number.NEGATIVE_INFINITY;
      request();
    },
    stop() {
      draws.delete(draw);
      if (draws.size > 0) return;
      clearTimeout(timer);
      timer = undefined;
      cancelAnimationFrame(frame);
    },
  };
}
