// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Icons } from "@usepico/ui/client";
import { type Plugin, Plugins } from "@usepico/ui-page/front-end";
import { icon, writeIcons } from "@usepico/ui-page/icons";
import { showIcons } from "@usepico/ui-page/show-icons";

type Drawings = typeof Icons.defaults;

const loaded = (plugin: string, icons: (icons: Drawings) => Drawings): Plugin => ({
  _tag: "Loaded",
  plugin,
  id: "a".repeat(64),
  context: Context.empty(),
  replaces: Context.empty(),
  tabs: [],
  openers: Stream.empty,
  sidebars: [],
  titles: [],
  marks: [],
  hooks: [Icons.on("filter", icons)],
  stylesheet: "",
  commands: [],
  bar: [],
  presets: [],
  hold: Effect.succeed(true),
});

const symbol = (name: string) => document.getElementById(`pico-icon-${name}`);

const pathsOf = (name: string) =>
  [...(symbol(name)?.querySelectorAll("path") ?? [])].map((path) => path.getAttribute("d"));

describe("the window's icons", () => {
  it("writes a symbol for each icon in one hidden sprite, a stroke drawing on a 24 canvas and a fill drawing on its own canvas painted with the text color, and changes a symbol in place", () => {
    document.body.replaceChildren();
    writeIcons({
      ...Icons.defaults,
      folder: { paint: "fill", viewBox: "0 0 256 256", paths: ["M16 40h80z"] },
    });
    const sprite = document.getElementById("pico-icons");
    expect(sprite?.getAttribute("aria-hidden")).toBe("true");
    expect(sprite?.style.display).toBe("none");
    expect(sprite?.children.length).toBe(Object.keys(Icons.defaults).length);
    expect(symbol("plus")?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(pathsOf("plus")).toStrictEqual(["M5 12h14", "M12 5v14"]);
    expect(symbol("plus")?.querySelector("path")?.getAttribute("stroke-width")).toBeNull();
    expect(symbol("plus")?.querySelector("path")?.getAttribute("fill")).toBeNull();
    expect(symbol("folder")?.getAttribute("viewBox")).toBe("0 0 256 256");
    const folderPath = symbol("folder")?.querySelector("path");
    expect([folderPath?.getAttribute("fill"), folderPath?.getAttribute("stroke")]).toStrictEqual([
      "currentColor",
      "none",
    ]);

    const before = symbol("plus");
    writeIcons({ ...Icons.defaults, plus: { paint: "stroke", paths: ["M12 3v18"] } });
    expect(symbol("plus")).toBe(before);
    expect(pathsOf("plus")).toStrictEqual(["M12 3v18"]);
    expect(symbol("folder")?.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(document.querySelectorAll("#pico-icons").length).toBe(1);

    const { plus: _plus, ...without } = Icons.defaults;
    writeIcons(without);
    expect(symbol("plus")).toBeNull();
  });

  it("draws an icon as a hidden svg that uses the symbol of its name", () => {
    const drawn = icon("folder");
    expect(drawn.getAttribute("aria-hidden")).toBe("true");
    expect(drawn.getAttribute("viewBox")).toBe("0 0 24 24");
    expect(drawn.classList.contains("pico-icon")).toBe(true);
    expect(drawn.querySelector("use")?.getAttribute("href")).toBe("#pico-icon-folder");
  });

  it.effect(
    "writes the icons hook's value with the loaded plugins' handlers over the defaults, again each time the plugins change",
    () =>
      Effect.gen(function* () {
        document.body.replaceChildren();
        writeIcons(Icons.defaults);
        const lists = yield* SubscriptionRef.make<ReadonlyArray<Plugin>>([
          loaded("acme/swap-ui", (icons) => ({
            ...icons,
            plus: { paint: "stroke", paths: ["M12 3v18"] },
          })),
        ]);
        const scope = yield* Scope.make();
        yield* showIcons.pipe(
          Effect.provideService(
            Plugins,
            Plugins.of({ plugins: SubscriptionRef.changes(lists), settled: Effect.void }),
          ),
          Scope.provide(scope),
        );
        const settled = (check: () => boolean) =>
          Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));
        yield* settled(() => pathsOf("plus")[0] === "M12 3v18");
        expect(pathsOf("plus")).toStrictEqual(["M12 3v18"]);
        expect(pathsOf("folder")).toStrictEqual(Icons.defaults["folder"]?.paths);

        yield* SubscriptionRef.set(lists, []);
        yield* settled(() => pathsOf("plus")[0] === "M5 12h14");
        expect(pathsOf("plus")).toStrictEqual(["M5 12h14", "M12 5v14"]);
        yield* Scope.close(scope, Exit.void);
      }),
  );
});
