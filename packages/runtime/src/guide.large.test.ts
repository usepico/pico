import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { seedSettings } from "@usepico/settings/testing";
import { authFile, fakeAnthropic, said, serve, systemIn } from "@usepico/pi-providers/testing";
import { built, homeWith } from "../test/lifecycle-process.ts";
import { sharedRelease } from "../test/release.ts";
import { clientOf, created, fileText, tempDir, writeFile } from "../test/runtime-process.ts";
import { manifest, written } from "../test/user-plugins.ts";

const shared = sharedRelease();

const session = "01KDVDNA006WS0A7AS7VS1T4TR";
const I1 = "01KDVDNAZ9GMVY4WD7SY5WWXHK";
const I2 = "01KDVDNAZ9GMVY4WD7SY5WWXHM";

const skillIn = (release: string) => `${release}/plugins/guide/skills/write-plugin`;

const block = (skill: string, language: string, at = 0) =>
  [...skill.matchAll(new RegExp(`^\`\`\`${language}\\n(.+?)^\`\`\`$`, "gmsu"))][at]?.[1] ?? "";

const shell = (command: string, cwd: string) => {
  const run = Bun.spawnSync(["sh", "-c", command], { cwd });
  return { code: run.exitCode, output: `${run.stdout.toString()}${run.stderr.toString()}` };
};

describe("the skill write-plugin in a release", () => {
  it.effect("names only files of pico that the release has, by paths from its own folder", () =>
    Effect.gen(function* () {
      const dir = skillIn(shared());
      const skill = yield* fileText(`${dir}/SKILL.md`);
      const paths = [...new Set(skill.match(/(?:\.\.\/)+[^\s`"')]+/gu))];
      expect(paths).toEqual(
        expect.arrayContaining([
          "../../../../packages/kernel-api/docs/hook-stages.md",
          "../../../../packages/host/docs/user-plugins.md",
          "../../../../packages/host/docs/pico-toml.md",
        ]),
      );
      expect(paths.filter((path) => shell(`ls -d ${path}`, dir).code !== 0)).toEqual([]);
    }),
  );

  it.live(
    "is listed in a default home's model request and not with pico/guide off; its commands run, and its two example plugins pass the check, start, answer a tool call and bring their skill",
    () =>
      Effect.gen(function* () {
        const { home, root, run, status } = yield* homeWith(built, "plain", shared());
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        const provider = fakeAnthropic(() => [said("ok")]);
        const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
        const release = `${home}/versions/${status().current}`;
        const skill = yield* fileText(`${skillIn(release)}/SKILL.md`);
        const skillsIn = (at: number, id: string) =>
          Effect.gen(function* () {
            const client = yield* clientOf(home);
            yield* client.call("pico/loop/send", { session, id, text: "hi" });
            const end = (yield* Clock.currentTimeMillis) + 60_000;
            while (provider.bodies.length <= at && (yield* Clock.currentTimeMillis) < end)
              yield* Effect.sleep("100 millis");
            return systemIn(provider.bodies[at])
              .flatMap((part) => String(part).split("\n"))
              .filter((line) => /^- (?:write-plugin|review): /u.test(line));
          }).pipe(Effect.scoped);

        yield* written(home, {
          commits: {
            "package.json": block(skill, "json"),
            "src/index.ts": block(skill, "ts"),
          },
          reviews: {
            "package.json": manifest("@me/reviews"),
            "src/index.ts": block(skill, "ts", 1),
            "skills/review/SKILL.md": "---\nname: review\ndescription: Reviews.\n---\n",
          },
        });
        expect((yield* run(["start"], env)).code).toBe(0);
        const commands = new Set(
          [...skill.matchAll(/<home>\/bin\/usepico --home <home> ([a-z]+(?: [a-z]+)?)/gu)].map(
            ([, command = ""]) => command,
          ),
        );
        expect([...commands].toSorted()).toEqual([
          "plugins check",
          "plugins install",
          "restart",
          "start",
        ]);
        for (const command of commands)
          expect({ command, ...(yield* run(command.split(" "), env)) }).toEqual({
            command,
            code: 0,
            stdout: expect.not.stringMatching(/ off:| be off:/u),
            stderr: "",
          });

        const overview = (/`(head [^`]+)`/u.exec(skill)?.[1] ?? "no head command")
          .replaceAll("<home>", home)
          .replaceAll("<version>", status().current ?? "");
        expect(shell(overview, yield* tempDir)).toEqual({
          code: 0,
          output: expect.stringMatching(/# @usepico\/guide\n\n\S.+# @usepico\/tools\n\n\S/su),
        });

        const repo = yield* tempDir;
        const plain = yield* tempDir;
        const commit = "git -c user.name=Ada -c user.email=ada@example.com commit";
        expect(shell(`git init -q && ${commit} -qm "Add lamps" --allow-empty`, repo)).toEqual({
          code: 0,
          output: "",
        });
        yield* created(home, session, root);
        const since = (cwd: string) =>
          Effect.flatMap(clientOf(home), (client) =>
            client.call("pico/tools/run", {
              session,
              cwd,
              name: "commits_since",
              input: { since: "2000-01-01" },
            }),
          ).pipe(Effect.scoped);
        expect(yield* since(repo)).toEqual({
          _tag: "Success",
          output: expect.stringMatching(/^[0-9a-f]+ Add lamps\n$/u),
        });
        expect(yield* since(plain)).toMatchObject({
          _tag: "Failure",
          message: expect.stringContaining("not a git repository"),
        });

        const review = `- review: Reviews. (${home}/user/plugins/reviews/skills/review/SKILL.md)`;
        expect(yield* skillsIn(0, I1)).toEqual([
          review,
          expect.stringMatching(
            new RegExp(
              `^- write-plugin: .+ \\(${RegExp.escape(`${skillIn(release)}/SKILL.md`)}\\)$`,
              "u",
            ),
          ),
        ]);

        yield* writeFile(`${home}/user/pico.toml`, `[plugins."@usepico/guide"]\nenabled = false\n`);
        expect((yield* run(["restart"], env)).code).toBe(0);
        expect(yield* skillsIn(1, I2)).toEqual([review]);
      }).pipe(Effect.scoped),
    300_000,
  );
});
