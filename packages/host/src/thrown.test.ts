import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { booted, builtins, homeWith, roots, setUp } from "../test/boot.ts";

const broken = (message: string) => ({ _tag: "Off", reason: { _tag: "Broken", message } });

describe("Host.layer", () => {
  it.effect(
    "turns off a plugin that throws a value with no text form, while it loads or while the host reads its export, and starts the rest",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: Object.fromEntries(
            ["loads", "masks", "reads"].map((name) => [name, `${roots.faceless}/${name}`]),
          ),
        });
        const report = yield* booted(home, builtins.slice(0, 1));
        expect(report.plugins).toStrictEqual([
          { id: "test/fine", status: { _tag: "On" } },
          {
            dir: `${home}/user/plugins/loads`,
            status: broken(
              "its src/index.ts failed to import: a thrown value the host cannot turn into text",
            ),
          },
          {
            dir: `${home}/user/plugins/masks`,
            id: "test/masks",
            status: broken(
              "its default export threw while the host read it: a thrown value the host cannot turn into text",
            ),
          },
          {
            dir: `${home}/user/plugins/reads`,
            id: "test/reads",
            status: broken(
              "its default export threw while the host read it: a thrown value the host cannot turn into text",
            ),
          },
        ]);
        expect(setUp(report)).toStrictEqual(["test/fine set up"]);
      }),
  );
});
