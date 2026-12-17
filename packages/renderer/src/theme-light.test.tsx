// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"device":{"prefersColorScheme":"light"}}}
import { expect, it, vi } from "vitest";
import { defaults, resolveColor } from "@usepico/ui-api";
import { fakeDaemon, rgba, shown, snapshot, styleOf } from "../test/daemon.tsx";
import { themed } from "../test/themed.ts";

const root = { action: "acme/app/root", input: {} };

it("resolves $tokens with the light table when the OS prefers light, leaving the dark-only override out", async () => {
  const daemon = fakeDaemon();
  const screen = shown([root], daemon.client);
  await vi.waitFor(() => expect(daemon.open(root.action)).toHaveLength(1));
  daemon.send(root.action, snapshot(themed));
  await vi.waitFor(() => expect(screen.text()).toBe("plainmonoinner"));
  expect(styleOf(screen.container, "plain").color).toBe(
    rgba(resolveColor(defaults, "light", "$foreground")),
  );
  expect(styleOf(screen.container, "inner").color).toBe(rgba("#586e75"));
  const surface = screen.container.querySelector<HTMLElement>("[style*='border-radius']");
  expect(surface?.style.backgroundColor).toBe(rgba(resolveColor(defaults, "light", "$card")));
});
