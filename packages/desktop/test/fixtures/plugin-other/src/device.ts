import type { Component, DeviceTree } from "@usepico/ui-api";

const label = "acme/other";

const counter = (count: number): DeviceTree => ({
  t: "View",
  p: { style: { padding: 16, gap: 8 } },
  c: [
    { t: "Text", c: [label] },
    {
      t: "Pressable",
      p: { onPress: { event: "add" }, label: `${label} add one` },
      c: [`count: ${count}`],
    },
  ],
});

// Counts presses from the value it saved on this device, and saves each new count.
export const Counter: Component = (_props, host) => {
  let count = typeof host.saved === "number" ? host.saved : 0;
  host.render(counter(count));
  return {
    update: () => undefined,
    result: () => undefined,
    dispatch: (event) => {
      if (event !== "add") return;
      count += 1;
      host.save(count);
      host.render(counter(count));
    },
    resize: () => undefined,
    dispose: () => undefined,
  };
};
