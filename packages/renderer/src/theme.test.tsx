// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"device":{"prefersColorScheme":"dark"}}}
import { expect, it, vi } from "vitest";
import { defaults, resolveColor } from "@usepico/ui-api";
import { fakeDaemon, rgba, shown, snapshot, styleOf } from "../test/daemon.tsx";
import { themed } from "../test/themed.ts";

const root = { action: "acme/app/root", input: {} };

it("resolves $tokens through the nearest Theme in the dark scheme the OS prefers, and maps the default fonts to web families", async () => {
  const daemon = fakeDaemon();
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(themed));
  await vi.waitFor(() => expect(screen.text()).toBe("plainmonoinner"));
  expect(styleOf(screen.container, "plain").color).toBe(
    rgba(resolveColor(defaults, "dark", "$foreground")),
  );
  expect(styleOf(screen.container, "inner").color).toBe(rgba("#839496"));
  expect(styleOf(screen.container, "mono").fontFamily).toBe(
    "ui-monospace, Menlo, Consolas, monospace",
  );
  expect(styleOf(screen.container, "plain").fontFamily).toBe(
    'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  );
  const theme = screen.container.querySelector<HTMLElement>(
    "[style*='flex-grow: 1'][style*='background-color']",
  );
  expect(theme?.style.backgroundColor).toBe(rgba(resolveColor(defaults, "dark", "$background")));
  const surface = screen.container.querySelector<HTMLElement>("[style*='border-radius']");
  expect(surface?.style.backgroundColor).toBe(rgba("#073642"));
  expect(surface?.style.borderRadius).toBe(`${defaults.dark.radius}px`);
});

const icon =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1" fill="currentColor"/></svg>';
const ownColor =
  '<svg xmlns="http://www.w3.org/2000/svg" color="#0000ff"><text>currentColor</text><rect fill="currentColor"/></svg>';
const prefixed =
  '<svg:svg xmlns:svg="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><svg:rect width="1" height="1" fill="currentColor"/></svg:svg>';
const svg = (color?: string, xml = icon) => ({
  t: "Svg",
  p: { xml, width: 10, height: 10, ...(color === undefined ? {} : { color }) },
});

// The color an element's currentColor takes: the nearest color attribute at or above it.
const inherited = (element: Element | null): string | null =>
  element === null ? null : (element.getAttribute("color") ?? inherited(element.parentElement));

it("draws an Svg's currentColor in its color, a $token resolved through the nearest Theme, and $foreground when it names none, keeps the SVG's own color and text, and keeps a prefixed root element well formed", async () => {
  const daemon = fakeDaemon();
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(
    root.action,
    snapshot(
      svg("#ff0000"),
      svg("#0000ff"),
      {
        t: "Theme",
        p: { dark: { colors: { foreground: "#839496" } } },
        c: [svg("$foreground")],
      },
      svg(),
      svg("#ff0000", ownColor),
      svg("#00ff00", prefixed),
    ),
  );
  // happy-dom percent-encodes the % signs of a data URI it is given once more.
  const decoded = (text: string): string => {
    const next = decodeURIComponent(text);
    return next === text ? text : decoded(next);
  };
  const drawn = () =>
    [...screen.container.querySelectorAll("img")].map((img) =>
      new DOMParser().parseFromString(
        decoded(img.getAttribute("src") ?? "").replace("data:image/svg+xml;utf8,", ""),
        "image/svg+xml",
      ),
    );
  await vi.waitFor(() => expect(drawn()).toHaveLength(6));
  expect(
    [...screen.container.querySelectorAll("img")].map((img) =>
      img.getAttribute("src")?.startsWith("data:image/svg+xml;utf8,"),
    ),
  ).toEqual([true, true, true, true, true, true]);
  const rect = (doc: Document) =>
    [...doc.querySelectorAll("*")].find((element) => element.localName === "rect") ?? null;
  expect(drawn().map((svg) => inherited(rect(svg)))).toEqual([
    "#ff0000",
    "#0000ff",
    "#839496",
    resolveColor(defaults, "dark", "$foreground"),
    "#0000ff",
    "#00ff00",
  ]);
  expect(drawn().map((svg) => svg.getElementsByTagName("parsererror").length)).toEqual([
    0, 0, 0, 0, 0, 0,
  ]);
  expect(drawn()[4]?.querySelector("text")?.textContent).toBe("currentColor");
  expect(drawn()[0]?.querySelector("rect")?.getAttribute("fill")).toBe("currentColor");
});
