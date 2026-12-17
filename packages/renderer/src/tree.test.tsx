// @vitest-environment happy-dom
import { expect, it, vi } from "vitest";
import { Subscription } from "@usepico/renderer/testing";
import { Faulty, fakeDaemon, inRenderer, shown, snapshot } from "../test/daemon.tsx";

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

it("lays a ScrollView's children out through its content container, as React Native requires, and renders them", async () => {
  const daemon = fakeDaemon();
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(
    root.action,
    snapshot({
      t: "ScrollView",
      p: { style: { alignItems: "center", justifyContent: "flex-end", padding: 3 } },
      c: [{ t: "Text", c: ["inside"] }],
    }),
  );
  await vi.waitFor(() => expect(screen.text()).toBe("inside"));
  const laidOut = [...screen.container.querySelectorAll<HTMLElement>("*")].filter(
    (element) => element.style.alignItems === "center",
  );
  expect(laidOut.map((element) => [element.textContent, element.style.justifyContent])).toEqual([
    ["inside", "flex-end"],
  ]);
  const [content] = laidOut;
  expect(content?.parentElement?.style.padding).toBe("3px");
  expect(content?.style.padding).toBe("");
  screen.unmount();
});

it("renders a placeholder in place of a view whose tree throws while it renders, and the view again once a new tree renders", async () => {
  const daemon = fakeDaemon();
  const screen = inRenderer(daemon.client, <Subscription call={root} Tree={Faulty} />);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot("fault"));
  await vi.waitFor(() =>
    expect(screen.text()).toBe('Cannot show acme/app/root: showing it threw "injected fault"'),
  );
  daemon.send(root.action, snapshot("fixed"));
  await vi.waitFor(() => expect(screen.text()).toBe("fixed"));
  screen.unmount();
});
