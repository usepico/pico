const paints = ["drawImage", "fill", "fillRect", "fillText", "stroke", "strokeText"] as const;

// The time that painting what was noted may take, in milliseconds.
const slice = 4;

// A browser only notes what a page draws and paints it with the next frame. pdf.js draws for 15 ms and then waits for a
// frame, and a page of a million lines leaves half a second of painting in that time, in which the window stands still.
// Reading a pixel paints what is noted, so a context that does this every few calls makes pdf.js count that time.
export const steadyContext = (canvas: HTMLCanvasElement): CanvasRenderingContext2D => {
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (context === null) throw new Error("the canvas has no context");
  let every = 64;
  let left = every;
  const painted = () => {
    left -= 1;
    if (left > 0) return;
    const from = performance.now();
    context.getImageData(0, 0, 1, 1);
    every = performance.now() - from > slice ? Math.max(1, every >> 1) : Math.min(4096, every * 2);
    left = every;
  };
  for (const name of paints) {
    const paint = context[name] as (...args: ReadonlyArray<unknown>) => void;
    Object.defineProperty(context, name, {
      value: (...args: ReadonlyArray<unknown>) => {
        paint.apply(context, args as Array<unknown>);
        painted();
      },
    });
  }
  return context;
};
