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
