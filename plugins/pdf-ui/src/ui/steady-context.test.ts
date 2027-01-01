import { expect, it } from "vitest";
import { steadyContext } from "@usepico/pdf-ui/testing";

// A canvas that notes each stroke and takes cost ms to paint one when a pixel is read, on a clock of its own.
const drawn = (strokes: number, cost: number) => {
  const own = performance.now;
  let now = 0;
  performance.now = () => now;
  let noted = 0;
  let most = 0;
  let reads = 0;
  const context = {
    stroke: () => {
      noted += 1;
      most = Math.max(most, noted);
    },
    getImageData: () => {
      reads += 1;
      now += noted * cost;
      noted = 0;
    },
    drawImage: () => undefined,
    fill: () => undefined,
    fillRect: () => undefined,
    fillText: () => undefined,
    strokeText: () => undefined,
  };
  try {
    const steady = steadyContext({ getContext: () => context } as unknown as HTMLCanvasElement);
    for (let stroke = 0; stroke < strokes; stroke++) steady.stroke();
  } finally {
    performance.now = own;
  }
  return { most, reads };
};

it("paints slow lines soon after they are drawn, so that no more than a few wait for a frame", () => {
  const { most, reads } = drawn(10_000, 0.5);
  expect(most).toBeLessThanOrEqual(64);
  expect(reads).toBeGreaterThan(500);
});

it("rarely reads a pixel while lines are fast", () => {
  expect(drawn(100_000, 0.0001).reads).toBeLessThan(50);
});
