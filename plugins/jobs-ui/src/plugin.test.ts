import { describe, expect, it } from "@effect/vitest";
import { ComposerUi } from "@usepico/composer-ui/api";
import jobsUi from "@usepico/jobs-ui/ui";

describe("what the plugin adds to the composer", () => {
  it("lists its tray after the panels other plugins listed, so that it stands next to the message field", () => {
    const handler = jobsUi.hooks.find(({ hook }) => hook === ComposerUi.hooks.panels.name);
    expect(handler?.run([{ type: "acme/notes-ui/card" }])).toStrictEqual([
      { type: "acme/notes-ui/card" },
      { type: "pico/jobs-ui/tray" },
    ]);
  });
});
