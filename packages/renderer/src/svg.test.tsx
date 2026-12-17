// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"device":{"prefersColorScheme":"dark"}}}
import { Text } from "react-native";
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { defaults, resolveColor } from "@usepico/ui-api";
import { Roots, type SvgProps } from "@usepico/renderer";
import { fakeDaemon, freshStore, snapshot } from "../test/daemon.tsx";

const root = { action: "acme/app/root", input: {} };

// A shell's own Svg, which shows what it was given to draw.
const Listed = ({ xml, width, height }: SvgProps) => <Text>{`${width}x${height} ${xml}`}</Text>;

it("draws each Svg with the component the shell gives Roots, in the color the node names", async () => {
  const daemon = fakeDaemon();
  const container = document.createElement("div");
  document.body.append(container);
  const view = createRoot(container);
  onTestFinished(() => view.unmount());
  view.render(<Roots roots={[root]} client={daemon.client} store={freshStore()} Svg={Listed} />);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(
    root.action,
    snapshot(
      { t: "Svg", p: { xml: '<svg viewBox="0 0 1 1"/>', width: 8, height: 4, color: "#ff00ff" } },
      { t: "Svg", p: { xml: "<svg/>", width: 2, height: 2 } },
    ),
  );
  await vi.waitFor(() =>
    expect(container.textContent).toBe(
      '8x4 <svg color="#ff00ff" viewBox="0 0 1 1"/>' +
        `2x2 <svg color="${resolveColor(defaults, "dark", "$foreground")}"/>`,
    ),
  );
  expect(container.querySelector("img")).toBeNull();
});
