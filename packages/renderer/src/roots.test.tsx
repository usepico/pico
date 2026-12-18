// @vitest-environment happy-dom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { fakeDaemon, shown, snapshot } from "../test/daemon.tsx";

const call = (action: string) => ({ action, input: {} });

it("says no UI plugin answered when Initialize answers no roots, and subscribes to nothing", () => {
  const daemon = fakeDaemon();
  const screen = shown([], daemon.client);
  return vi.waitFor(() => {
    expect(screen.text()).toContain("No UI plugin answered");
    expect(daemon.subscriptions).toHaveLength(0);
  });
});

it("names every root action when more than one answers, says it shows none of them, and subscribes to none", async () => {
  const daemon = fakeDaemon();
  const screen = shown([call("acme/one/root"), call("acme/two/root")], daemon.client);
  await vi.waitFor(() =>
    expect(screen.text()).toBe(
      "2 UI roots answered, so this window shows none of them: acme/one/root, acme/two/root. Turn off the plugins that add all but one of them.",
    ),
  );
  expect(daemon.subscriptions).toHaveLength(0);
});

it("subscribes to the one root and renders its rows sorted by order, then by key", async () => {
  const daemon = fakeDaemon();
  const root = { action: "acme/app/root", input: { page: 2 } };
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  expect(daemon.subscriptions.map((each) => each.call)).toStrictEqual([root]);
  daemon.send(root.action, {
    _tag: "Snapshot",
    rows: [
      { key: "b", order: "1", node: "B" },
      { key: "c", order: "0", node: "C" },
      { key: "a", order: "1", node: "A" },
    ],
  });
  await vi.waitFor(() => expect(screen.text()).toBe("CAB"));
});

it("puts a row by its key, drops a row by its key, and replaces every row on a Snapshot", async () => {
  const daemon = fakeDaemon();
  const root = call("acme/app/root");
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot("one", "two"));
  await vi.waitFor(() => expect(screen.text()).toBe("onetwo"));
  daemon.send(root.action, { _tag: "Put", row: { key: "row0", order: "2", node: "ONE" } });
  await vi.waitFor(() => expect(screen.text()).toBe("twoONE"));
  daemon.send(root.action, { _tag: "Put", row: { key: "new", order: "1", node: "new" } });
  await vi.waitFor(() => expect(screen.text()).toBe("newtwoONE"));
  daemon.send(root.action, { _tag: "Drop", key: "row1" });
  await vi.waitFor(() => expect(screen.text()).toBe("newONE"));
  daemon.send(root.action, snapshot("fresh"));
  await vi.waitFor(() => expect(screen.text()).toBe("fresh"));
});

it("keeps the rows it shows when the subscription ends, and shows the problem when it ends before any row", async () => {
  const daemon = fakeDaemon();
  const shownRoot = call("acme/app/root");
  const screen = shown([shownRoot], daemon.client);
  await vi.waitFor(() => expect(daemon.open(shownRoot.action)).toHaveLength(1));
  daemon.send(shownRoot.action, snapshot("still here"));
  await vi.waitFor(() => expect(screen.text()).toBe("still here"));
  // act flushes the render the end causes, so the text below is what the end left.
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => daemon.end(shownRoot.action, "lost the connection to pico/server"));
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  expect(screen.text()).toBe("still here");

  const failed = fakeDaemon();
  const missing = call("acme/missing/root");
  const other = shown([missing], failed.client);
  await vi.waitFor(() => expect(failed.open(missing.action)).toHaveLength(1));
  failed.end(missing.action, "no action acme/missing/root");
  await vi.waitFor(() => expect(other.text()).toContain("no action acme/missing/root"));
});

it("calls the action of a pressed Pressable once per press", async () => {
  const daemon = fakeDaemon({ "acme/app/ping": () => ({ _tag: "Success", output: 1 }) });
  const root = call("acme/app/root");
  const ping = { action: "acme/app/ping", input: { from: "button" } };
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(
    root.action,
    snapshot({ t: "Pressable", p: { onPress: { call: ping }, label: "Ping" }, c: ["Ping"] }),
  );
  await vi.waitFor(() => expect(screen.buttons()).toHaveLength(1));
  screen.buttons()[0]?.click();
  expect(daemon.calls).toStrictEqual([ping]);
  screen.buttons()[0]?.click();
  expect(daemon.calls).toStrictEqual([ping, ping]);
});

it("subscribes once per Subscribe node, and closes a subscription when its node goes away", async () => {
  const daemon = fakeDaemon();
  const root = call("acme/app/root");
  const inner = { action: "acme/app/inner", input: { id: 1 } };
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot({ t: "Subscribe", p: inner }, { t: "Subscribe", p: inner }));
  await vi.waitFor(() => expect(daemon.open(inner.action)).toHaveLength(2));
  daemon.send(inner.action, snapshot("inner"));
  await vi.waitFor(() => expect(screen.text()).toBe("innerinner"));
  daemon.send(root.action, snapshot("no more"));
  await vi.waitFor(() => expect(screen.text()).toBe("no more"));
  expect(daemon.open(inner.action)).toHaveLength(0);
});

it("starts a view afresh when the client changes, so a view whose subscription ended before any row shows the new client's rows", async () => {
  const first = fakeDaemon();
  const root = call("acme/app/root");
  const screen = shown([root], first.client);
  await vi.waitFor(() => expect(first.open(root.action)).toHaveLength(1));
  first.end(root.action, "lost the connection to pico/server");
  await vi.waitFor(() => expect(screen.text()).toContain("lost the connection to pico/server"));
  const second = fakeDaemon();
  screen.rerender(second.client);
  await vi.waitFor(() => expect(second.open(root.action)).toHaveLength(1));
  second.send(root.action, snapshot("from the second client"));
  await vi.waitFor(() => expect(screen.text()).toBe("from the second client"));
  screen.unmount();
});

it("starts a view afresh when the client changes, so a Put from the new client shows without the old client's rows", async () => {
  const first = fakeDaemon();
  const root = call("acme/app/root");
  const screen = shown([root], first.client);
  await vi.waitFor(() => expect(first.open(root.action)).toHaveLength(1));
  first.send(root.action, snapshot("from the first client"));
  await vi.waitFor(() => expect(screen.text()).toBe("from the first client"));
  const second = fakeDaemon();
  screen.rerender(second.client);
  await vi.waitFor(() => expect(second.open(root.action)).toHaveLength(1));
  second.send(root.action, {
    _tag: "Put",
    row: { key: "new", order: "0", node: "from the second client" },
  });
  await vi.waitFor(() => expect(screen.text()).toBe("from the second client"));
  screen.unmount();
});

it("keeps showing a restarted subscription's rows until its new stream sends, then shows only what the new stream sent", async () => {
  const daemon = fakeDaemon();
  const root = call("acme/app/root");
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot("one", "two"));
  await vi.waitFor(() => expect(screen.text()).toBe("onetwo"));
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => daemon.restart(root.action));
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  expect(screen.text()).toBe("onetwo");
  daemon.send(root.action, { _tag: "Put", row: { key: "new", order: "0", node: "new" } });
  await vi.waitFor(() => expect(screen.text()).toBe("new"));
});

it("shows what a restarted subscription's new stream sends after its last stream failed", async () => {
  const daemon = fakeDaemon();
  const root = call("acme/app/root");
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.end(root.action, "lost the connection");
  await vi.waitFor(() =>
    expect(screen.text()).toBe("Cannot show acme/app/root: lost the connection"),
  );
  daemon.restart(root.action);
  daemon.send(root.action, snapshot("back"));
  await vi.waitFor(() => expect(screen.text()).toBe("back"));
});

it("keeps showing a restarted subscription's rows when its new stream ends before it sends, as when the connection drops again", async () => {
  const daemon = fakeDaemon();
  const root = call("acme/app/root");
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot("one", "two"));
  await vi.waitFor(() => expect(screen.text()).toBe("onetwo"));
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => {
    daemon.restart(root.action);
    daemon.end(root.action, "lost the connection");
  });
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", false);
  expect(screen.text()).toBe("onetwo");
  daemon.restart(root.action);
  daemon.send(root.action, snapshot("back"));
  await vi.waitFor(() => expect(screen.text()).toBe("back"));
});
