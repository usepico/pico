import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { SessionId } from "@usepico/transcript/api";
import { SkillsApi } from "./api.ts";
import { makeDir, skill, tempDir, withKernel } from "../test/skills.ts";

const mine = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const draft = SessionId.make("01KDVDNA9EZ6ER7MNE4ZRHWRK1");

const bringing = (name: string, folder: string) =>
  Plugin.define(Plugin.api(name as "acme/x", {}), {
    requires: [SkillsApi],
    setup: () =>
      Hooks.on(SkillsApi.hooks.roots, (roots) => Effect.succeed([...roots, folder]), {
        stage: "extend",
      }),
  });

const without = (name: string) =>
  Plugin.define(Plugin.api("acme/profile", {}), {
    requires: [LoopApi],
    setup: () =>
      Hooks.on(
        LoopApi.hooks.plugins,
        (value) =>
          Effect.succeed({ ...value, plugins: value.plugins.filter((plugin) => plugin !== name) }),
        { stage: "filter" },
      ),
  });

const pathsIn = (text: string) =>
  [...text.matchAll(/\((\/[^)]*SKILL\.md)\)/gu)].flatMap((m) => (m[1] === undefined ? [] : [m[1]]));

describe("pico/skills/list", () => {
  it.effect(
    "gives the paths that the system part of the session's request holds, with its project folder and without the skills of a plugin that is off for it",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = `${dir}/P/R/a`;
        yield* makeDir(`${dir}/P/R/.git`);
        yield* makeDir(cwd);
        yield* makeDir(`${dir}/F`);
        yield* skill(`${cwd}/.agents/skills`, "near", "name: near", "description: in the project");
        yield* skill(`${dir}/F/.agents/skills`, "home", "name: home", "description: in the home");
        yield* skill(`${dir}/on`, "brought", "name: brought", "description: from a plugin");
        yield* skill(
          `${dir}/off`,
          "hidden",
          "name: hidden",
          "description: from a plugin that is off",
        );
        const { result } = yield* withKernel(
          { data: `${dir}/data`, user: `${dir}/H/user`, homedir: `${dir}/F` },
          [
            bringing("acme/on", `${dir}/on`),
            bringing("acme/off", `${dir}/off`),
            without("acme/off"),
          ],
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: mine, cwd, model: fable });
            const listed = yield* Actions.call(SkillsApi.actions.list, { session: mine });
            const rendered = yield* Actions.call(LoopApi.actions.render, { session: mine });
            const asked = yield* Actions.call(SkillsApi.actions.list, { session: draft });
            return {
              listed: listed.map(({ path }) => path),
              described: listed.map(({ name, description }) => [name, description]),
              rendered: "system" in rendered ? rendered.system.flatMap(pathsIn) : [],
              asked: asked.map(({ name }) => name),
            };
          }),
        );
        expect(result.listed).toStrictEqual([
          `${dir}/on/brought/SKILL.md`,
          `${dir}/F/.agents/skills/home/SKILL.md`,
          `${cwd}/.agents/skills/near/SKILL.md`,
        ]);
        expect(result.described).toStrictEqual([
          ["brought", "from a plugin"],
          ["home", "in the home"],
          ["near", "in the project"],
        ]);
        expect(result.rendered).toStrictEqual(result.listed);
        expect(result.asked).toStrictEqual(["brought", "hidden", "home"]);
      }),
  );
});
