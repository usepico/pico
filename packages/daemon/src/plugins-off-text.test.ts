import { describe, expect, it } from "vitest";
import { pluginsOffText } from "@usepico/daemon/plugins-off-text";

describe("the list of plugins a problem turned off", () => {
  it("is a row per plugin with a one-line reason, the reasons in a column", () => {
    expect(
      pluginsOffText([
        { package: "@me/bare", reason: "no exports" },
        { package: "@me/a-longer-name", reason: "bad type" },
      ]),
    ).toBe(
      [
        "2 plugins are off:",
        "  @me/bare           no exports",
        "  @me/a-longer-name  bad type",
      ].join("\n"),
    );
  });

  it("takes the heading from its caller, with the same rows under it", () => {
    expect(
      pluginsOffText(
        [{ package: "@me/a", reason: "no exports" }],
        (count) => `${count} would be off:`,
      ),
    ).toBe(["1 would be off:", "  @me/a  no exports"].join("\n"));
  });

  it("names the plugins that share a reason on one line, with the reason indented below", () => {
    expect(
      pluginsOffText([
        { package: "@me/a", reason: "refused" },
        { package: "@me/b", reason: "refused" },
        { package: "@me/c", reason: "no exports" },
      ]),
    ).toBe(
      ["3 plugins are off:", "  @me/a, @me/b", "    refused", "  @me/c  no exports"].join("\n"),
    );
  });

  it("keeps the relative indent of a reason that spans lines, below the plugin's name", () => {
    expect(
      pluginsOffText([{ package: "@me/a", reason: "refused:\n- one\n  because two\nfix it" }]),
    ).toBe(
      [
        "1 plugin is off:",
        "  @me/a",
        "    refused:",
        "    - one",
        "      because two",
        "    fix it",
      ].join("\n"),
    );
  });
});
