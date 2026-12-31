import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { automation } from "@usepico/automation";
import { automationUi } from "@usepico/automation-ui";
import { composerUi } from "@usepico/composer-ui";
import { conversationUi } from "@usepico/conversation-ui";
import { jobs } from "@usepico/jobs";
import jobsUi from "@usepico/jobs-ui";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import loop from "@usepico/loop";
import { models } from "@usepico/models";
import { settings } from "@usepico/settings";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { ui } from "@usepico/ui";

const others = {
  "pico/automation": automation,
  "pico/settings": settings,
  "pico/tools": tools,
  "pico/automation-ui": automationUi,
  "pico/composer-ui": composerUi,
  "pico/conversation-ui": conversationUi,
  "pico/jobs": jobs,
  "pico/loop": loop,
  "pico/models": models,
  "pico/transcript": transcript,
  "pico/ui": ui,
};

const statusWithout = (missing?: string) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const beside = Object.entries(others).flatMap(([name, definition]) =>
      name === missing ? [] : [definition],
    );
    const plugins = [jobsUi, ...beside].map((definition: Enabled["definition"]) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find(({ plugin }) => plugin.definition === jobsUi)?.status;
  }).pipe(Effect.scoped);

it.effect(
  "is on beside the plugins whose actions and features its tray needs, off without any of them, and on without the page of automations, which only a click on a row of an automation opens",
  () =>
    Effect.gen(function* () {
      expect(yield* statusWithout()).toStrictEqual({ _tag: "On" });
      expect(yield* statusWithout("pico/automation-ui")).toStrictEqual({ _tag: "On" });
      for (const name of ["pico/ui", "pico/composer-ui", "pico/conversation-ui", "pico/jobs"])
        expect(yield* statusWithout(name)).toMatchObject({
          _tag: "Off",
          reason: { _tag: "Requires", plugins: expect.arrayContaining([name]) },
        });
    }),
);
