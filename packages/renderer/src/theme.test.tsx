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
const svg = (color?: string) => ({
  t: "Svg",
  p: { xml: icon, width: 10, height: 10, ...(color === undefined ? {} : { color }) },
});

it("draws an Svg's currentColor in its color, a $token resolved through the nearest Theme, and $foreground when it names none", async () => {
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
    ),
  );
  // happy-dom percent-encodes the % signs of a data URI it is given once more.
  const decoded = (text: string): string => {
    const next = decodeURIComponent(text);
    return next === text ? text : decoded(next);
  };
  const drawn = () =>
    [...screen.container.querySelectorAll("img")].map((img) =>
      decoded(img.getAttribute("src") ?? "").replace("data:image/svg+xml;utf8,", ""),
    );
  await vi.waitFor(() => expect(drawn()).toHaveLength(4));
  expect(drawn()).toEqual(
    ["#ff0000", "#0000ff", "#839496", resolveColor(defaults, "dark", "$foreground")].map((color) =>
      icon.replace("currentColor", color),
    ),
  );
});
