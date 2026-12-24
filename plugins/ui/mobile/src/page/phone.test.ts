// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { launchPhone } from "@usepico/ui-mobile/phone";
import { deviceDbAt } from "@usepico/ui-page/testing";
import { phoneDocument, settled, textOf } from "../../test/document.ts";

it.effect(
  "shows the bar, why there is no pico, and the session list's page in the default theme's colors",
  () =>
    Effect.gen(function* () {
      const registered = phoneDocument();
      launchPhone({
        readHomeFile: Effect.undefined,
        importBundle: () => Effect.fail("this test imports no bundle"),
        store: deviceDbAt(),
      });
      yield* settled(() => textOf("status") !== "" && textOf("pages") !== "");
      expect(document.querySelector("#bar h1")?.textContent).toBe("Sessions");
      expect(["status", "pages"].map(textOf)).toStrictEqual([
        "Disconnectedcould not find a home: run bun run mobile -- --home <dir> on the Mac",
        "no plugin provides pico/workspaces-ui/tree",
      ]);
      expect(document.documentElement.style.getPropertyValue("--background")).toBe(
        "light-dark(#ffffff, #09090b)",
      );
      expect(registered).toContain("--background");
    }),
);
