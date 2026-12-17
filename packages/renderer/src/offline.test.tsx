// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import type { Outcome } from "@usepico/ui-api";
import { decodeDaemonTree, makeRelay, TreeView } from "@usepico/renderer/testing";
import { fakeDaemon, inRenderer, sha256, shown, snapshot } from "../test/daemon.tsx";

const root = { action: "acme/app/root", input: {} };
const fetchAction = "acme/app/device";
const imageAction = "acme/app/image";
const png =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6YQAAAABJRU5ErkJggg==";

const counter = `module.exports.Counter = function (props, host) {
  host.render({ t: "Text", c: [props.label] });
  return { update: () => {}, result: () => {}, dispatch: () => {}, resize: () => {}, dispose: () => {} };
};`;

const device = (sha: string) => ({
  t: "Device",
  p: {
    module: { sha256: sha, fetch: { action: fetchAction, input: {} } },
    export: "Counter",
    props: { label: "counter runs" },
  },
});

// What the shells' clients answer a call whose connection closed before it answered.
const lost: Outcome = {
  _tag: "Failure",
  error: { code: "disconnected", message: "lost the connection to pico/server" },
};

const fetches = (calls: ReadonlyArray<{ readonly action: string }>, action: string) =>
  calls.filter((call) => call.action === action).length;

it.each(["before", "after"])(
  "fetches a Device's code again over the next connection and runs it when its fetch failed because the connection closed, %s the next connection came up",
  async (when) => {
    let answer: (outcome: Outcome) => void = () => undefined;
    const first = fakeDaemon({
      [fetchAction]: () => new Promise<Outcome>((resolve) => (answer = resolve)),
    });
    const second = fakeDaemon({ [fetchAction]: () => ({ _tag: "Success", output: counter }) });
    const relay = makeRelay(sha256);
    relay.up(first.client);
    const screen = shown([root], relay.client);
    await vi.waitFor(() => expect(first.open(root.action)).toHaveLength(1));
    const node = device(await sha256(counter));
    first.send(root.action, snapshot(node, "sibling"));
    await vi.waitFor(() => expect(fetches(first.calls, fetchAction)).toBe(1));
    relay.down();
    if (when === "before") answer(lost);
    relay.up(second.client);
    if (when === "after") answer(lost);
    second.send(root.action, snapshot(node, "sibling"));
    await vi.waitFor(() => expect(screen.text()).toBe("counter runssibling"));
    expect(fetches(second.calls, fetchAction)).toBe(1);
    screen.unmount();
  },
);

it("shows an Image whose fetch was made while no connection was up once the next one comes up", async () => {
  const daemon = fakeDaemon({ [imageAction]: () => ({ _tag: "Success", output: png }) });
  const relay = makeRelay(sha256);
  const image = {
    t: "Image",
    p: {
      src: { sha256: await sha256(png), fetch: { action: imageAction, input: {} } },
      alt: "drawn offline",
      width: 1,
      height: 1,
    },
  };
  const screen = inRenderer(relay.client, <TreeView tree={decodeDaemonTree(image)} />);
  await vi.waitFor(() => expect(screen.container.childElementCount).toBe(1));
  relay.up(daemon.client);
  await vi.waitFor(() =>
    expect(screen.container.querySelector("img")?.getAttribute("src")).toBe(png),
  );
  expect(fetches(daemon.calls, imageAction)).toBe(1);
  screen.unmount();
});
