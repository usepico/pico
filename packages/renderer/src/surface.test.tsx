// @vitest-environment happy-dom
import { createRoot } from "react-dom/client";
import { expect, it, onTestFinished, vi } from "vitest";
import { Bleed, Roots } from "@usepico/renderer";
import { fakeDaemon, freshStore, snapshot } from "../test/daemon.tsx";

const root = { action: "acme/app/root", input: {} };

const theme = (text: string, ...inner: ReadonlyArray<unknown>) => ({
  t: "Theme",
  p: {},
  c: [{ t: "Text", c: [text] }, ...inner],
});

// The style of the Theme surface whose first child shows the given text.
const surfaceOf = (container: HTMLElement, text: string) => {
  const label = [...container.querySelectorAll<HTMLElement>("*")].find(
    (each) => each.textContent === text && each.children.length === 0,
  );
  const surface = label?.parentElement;
  if (surface === null || surface === undefined) throw new Error(`no surface holds ${text}`);
  return surface.style;
};

// Renders the root under the strips a shell names, and shows the given rows of its view.
const shown = async (text: string, ...rows: ReadonlyArray<unknown>) => {
  const daemon = fakeDaemon();
  const container = document.createElement("div");
  document.body.append(container);
  const view = createRoot(container);
  onTestFinished(() => view.unmount());
  view.render(
    <Bleed.Provider value={{ top: 47, right: 1, bottom: 34, left: 2 }}>
      <Roots roots={[root]} client={daemon.client} store={freshStore()} />
    </Bleed.Provider>,
  );
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(...rows));
  await vi.waitFor(() => expect(container.textContent).toBe(text));
  return container;
};

const unbled = (style: CSSStyleDeclaration) =>
  expect([style.marginTop, style.marginBottom, style.paddingTop, style.paddingBottom]).toEqual([
    "0px",
    "0px",
    "0px",
    "0px",
  ]);

it("paints the strips a shell names with the outermost Theme's background, keeping its children out of them, and leaves inner Themes as they are", async () => {
  const container = await shown("outerinner", theme("outer", theme("inner")));
  const outer = surfaceOf(container, "outer");
  expect([outer.marginTop, outer.marginRight, outer.marginBottom, outer.marginLeft]).toEqual([
    "-47px",
    "-1px",
    "-34px",
    "-2px",
  ]);
  expect([outer.paddingTop, outer.paddingRight, outer.paddingBottom, outer.paddingLeft]).toEqual([
    "47px",
    "1px",
    "34px",
    "2px",
  ]);
  unbled(surfaceOf(container, "inner"));
});

it("leaves the strips to the shell when a Theme shares the root's view with a sibling", async () => {
  const container = await shown("headerbelow", {
    t: "View",
    c: [{ t: "Text", c: ["header"] }, theme("below")],
  });
  unbled(surfaceOf(container, "below"));
});

it("leaves the strips to the shell when the root's view has two Themes", async () => {
  const container = await shown("firstsecond", theme("first"), theme("second"));
  unbled(surfaceOf(container, "first"));
  unbled(surfaceOf(container, "second"));
});
