import type { Page } from "playwright";

export interface Sampled {
  readonly seen: number;
  readonly plain: number;
}

interface Sampler extends Sampled {
  stop: boolean;
}

// `look` runs in the page once per frame, after every requestAnimationFrame callback of the frame
// and before it is painted, so it sees exactly what a person is about to see. It answers whether
// the frame shows plain text, or undefined when the frame has nothing to judge.
// A ResizeObserver callback runs at that point, and the probe is resized in each frame to call it.
export const startSampling = (page: Page, key: string, look: () => boolean | undefined) =>
  page.evaluate(`((key, look) => {
    const sampler = { seen: 0, plain: 0, stop: false };
    window[key] = sampler;
    const probe = document.createElement("div");
    probe.style.cssText = "position:fixed;top:0;left:0;height:1px;width:1px;pointer-events:none;visibility:hidden";
    document.body.append(probe);
    new ResizeObserver(() => {
      const plain = look();
      if (plain === undefined) return;
      sampler.seen++;
      if (plain) sampler.plain++;
    }).observe(probe);
    let width = 1;
    const frame = () => {
      if (sampler.stop) return probe.remove();
      width = width === 1 ? 2 : 1;
      probe.style.width = width + "px";
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  })(${JSON.stringify(key)}, ${look.toString()})`);

export const stopSampling = (page: Page, key: string): Promise<Sampled> =>
  page.evaluate((key) => {
    const sampler = (window as unknown as Record<string, Sampler>)[key] as Sampler;
    sampler.stop = true;
    return { seen: sampler.seen, plain: sampler.plain };
  }, key);
