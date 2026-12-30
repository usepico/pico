import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { chooseFeatures, type Plugin } from "@usepico/ui-page/front-end";

// A loaded plugin whose features layer built own and whose replaces layer built replaces, each
// Feature's implementation naming the plugin and the field it came from.
const plugin = (
  name: string,
  own: ReadonlyArray<string>,
  replaces: ReadonlyArray<string> = [],
): Plugin => {
  const built = (field: string, names: ReadonlyArray<string>) =>
    Context.makeUnsafe<never>(
      new Map(names.map((feature) => [`feature/${feature}`, `${name} ${field}`])),
    );
  return {
    _tag: "Loaded",
    plugin: name,
    id: "a".repeat(64),
    context: built("features", own),
    replaces: built("replaces", replaces),
    tabs: [],
    openers: Stream.empty,
    sidebars: [],
    titles: [],
    marks: [],
    hooks: [],
    stylesheet: "",
    commands: [],
    pickers: [],
    presets: [],
    bar: [],
    hold: Effect.succeed(true),
  };
};

const chat = "pico/chat/conversation";
const owner = plugin("pico/chat", [chat]);
const fancy = plugin("acme/fancy", [], [chat]);
const plain = plugin("acme/plain", [], [chat]);

// Each Feature name with the plugin and field whose implementation the window gives it.
const chosen = (plugins: ReadonlyArray<Plugin>) => {
  const { features, notices } = chooseFeatures(plugins);
  return {
    features: Object.fromEntries(
      Array.from(features, ([name, { implementation }]) => [name, implementation]),
    ),
    notices,
  };
};

describe("the Features the window chooses", () => {
  it("gives each Feature its owner's implementation, and the same as <name>/original", () => {
    expect(chosen([owner])).toStrictEqual({
      features: { [chat]: "pico/chat features", [`${chat}/original`]: "pico/chat features" },
      notices: [],
    });
  });

  it("gives a Feature the one plugin's that replaces it, and says so, whether or not the owner is loaded", () => {
    expect([chosen([owner, fancy]), chosen([fancy])]).toStrictEqual([
      {
        features: { [chat]: "acme/fancy replaces", [`${chat}/original`]: "pico/chat features" },
        notices: [`acme/fancy replaces ${chat}`],
      },
      { features: { [chat]: "acme/fancy replaces" }, notices: [`acme/fancy replaces ${chat}`] },
    ]);
  });

  it("applies no replacement of a Feature that several plugins replace, and names them all", () => {
    const third = plugin("acme/third", [], [chat]);
    expect([chosen([plain, owner, fancy]), chosen([plain, third, fancy])]).toStrictEqual([
      {
        features: { [chat]: "pico/chat features", [`${chat}/original`]: "pico/chat features" },
        notices: [
          `acme/fancy and acme/plain each replace ${chat}, so the window uses the one of pico/chat; turn off all but one of them in pico.toml`,
        ],
      },
      {
        features: {},
        notices: [
          `acme/fancy, acme/plain and acme/third each replace ${chat}, so no plugin provides it; turn off all but one of them in pico.toml`,
        ],
      },
    ]);
  });

  it("leaves out a Feature a plugin provides outside its name, and one it replaces inside it, and says what to use instead", () => {
    const thief = plugin("acme/thief", [chat, "acme/thief/own"], ["acme/thief/mine"]);
    expect(chosen([owner, thief])).toStrictEqual({
      features: {
        "acme/thief/own": "acme/thief features",
        "acme/thief/own/original": "acme/thief features",
        [chat]: "pico/chat features",
        [`${chat}/original`]: "pico/chat features",
      },
      notices: [
        `acme/thief provides ${chat}, which is outside acme/thief/, so the window leaves it out; to replace another plugin's Feature, name it in replaces`,
        "acme/thief replaces acme/thief/mine, which is its own, so the window leaves it out; to provide its own Feature, name it in features",
      ],
    });
  });

  it("leaves out a Feature a plugin provides outside its name, whether its owner is off or sorts before it", () => {
    const later = plugin("zulu/thief", [chat]);
    const left = `zulu/thief provides ${chat}, which is outside zulu/thief/, so the window leaves it out; to replace another plugin's Feature, name it in replaces`;
    expect([chosen([later]), chosen([owner, later])]).toStrictEqual([
      { features: {}, notices: [left] },
      {
        features: { [chat]: "pico/chat features", [`${chat}/original`]: "pico/chat features" },
        notices: [left],
      },
    ]);
  });

  it("gives <name>/original the owner's implementation over those plugins replace it with, and says the window leaves them out, but applies one while the owner is off", () => {
    const shadow = plugin("acme/shadow", [], [`${chat}/original`]);
    const rival = plugin("acme/rival", [], [`${chat}/original`]);
    const kept = { [chat]: "pico/chat features", [`${chat}/original`]: "pico/chat features" };
    expect([
      chosen([owner, shadow]),
      chosen([owner, shadow, rival]),
      chosen([shadow]),
    ]).toStrictEqual([
      {
        features: kept,
        notices: [
          `acme/shadow replaces ${chat}/original, which holds the implementation of pico/chat while it is loaded, so the window leaves it out; to change ${chat}, replace it instead`,
        ],
      },
      {
        features: kept,
        notices: [
          `acme/rival and acme/shadow replace ${chat}/original, which holds the implementation of pico/chat while it is loaded, so the window leaves them out; to change ${chat}, replace it instead`,
        ],
      },
      {
        features: { [`${chat}/original`]: "acme/shadow replaces" },
        notices: [`acme/shadow replaces ${chat}/original`],
      },
    ]);
  });

  it("leaves out a Feature a plugin names <name>/original, gives that name the owner's implementation of <name>, and says the suffix is the window's", () => {
    const nested = plugin("acme/nested", ["acme/nested/foo", "acme/nested/foo/original"]);
    expect([
      chosen([nested]),
      chosen([plugin("acme/lone", ["acme/lone/bar/original"])]),
    ]).toStrictEqual([
      {
        features: {
          "acme/nested/foo": "acme/nested features",
          "acme/nested/foo/original": "acme/nested features",
        },
        notices: [
          "acme/nested provides acme/nested/foo/original, whose /original suffix the window keeps for UiPlugin.original, so the window leaves it out; to provide it, give it another name",
        ],
      },
      {
        features: {},
        notices: [
          "acme/lone provides acme/lone/bar/original, whose /original suffix the window keeps for UiPlugin.original, so the window leaves it out; to provide it, give it another name",
        ],
      },
    ]);
  });
});
