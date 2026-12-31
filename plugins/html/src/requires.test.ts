import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import filesUi from "@usepico/files-ui";
import html from "@usepico/html";
import htmlUi from "@usepico/html-ui";
import markdownUi from "@usepico/markdown-ui";
import { transcript } from "@usepico/transcript";
import ui from "@usepico/ui";

const statusWith = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [html, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === html)?.status;
  }).pipe(Effect.scoped);

it.effect("is on beside the plugins it requires, and off without pico/html-ui", () =>
  Effect.gen(function* () {
    expect(yield* statusWith([transcript, markdownUi, ui, filesUi, htmlUi])).toStrictEqual({
      _tag: "On",
    });
    expect(yield* statusWith([transcript, markdownUi, ui, filesUi])).toStrictEqual({
      _tag: "Off",
      reason: { _tag: "Requires", plugins: ["pico/html-ui"] },
    });
  }),
);
