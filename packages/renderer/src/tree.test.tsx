// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { fakeDaemon, shown, snapshot } from "../test/daemon.tsx";

const root = { action: "acme/app/root", input: {} };

it("renders a placeholder in place of a node it does not know, and the nodes beside it", async () => {
  const daemon = fakeDaemon();
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(
    root.action,
    snapshot({ t: "View", c: [{ t: "Chart" }, { t: "Text", c: ["after"] }] }),
  );
  await vi.waitFor(() => expect(screen.text()).toContain("after"));
  expect(screen.text()).toContain("Cannot show Chart");
  screen.unmount();
});

it("renders a placeholder in place of a view whose tree throws while it renders, and the view again once a new tree renders", async () => {
  const daemon = fakeDaemon();
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(
    root.action,
    snapshot({ t: "ScrollView", p: { style: { alignItems: "center" } }, c: ["inside"] }),
  );
  await vi.waitFor(() =>
    expect(screen.text()).toContain("Cannot show acme/app/root: showing it threw"),
  );
  daemon.send(root.action, snapshot("fixed"));
  await vi.waitFor(() => expect(screen.text()).toBe("fixed"));
  screen.unmount();
});
