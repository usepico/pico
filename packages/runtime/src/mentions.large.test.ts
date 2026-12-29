import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { authFile, fakeAnthropic, said, serve } from "@usepico/pi-providers/testing";
import { seedSettings } from "@usepico/settings/testing";
import { homeWith, built } from "../test/lifecycle-process.ts";
import { sharedRelease } from "../test/release.ts";
import { clientOf, created, tempDir, writeFile, removed } from "../test/runtime-process.ts";
import { type Folder, manifest, written } from "../test/user-plugins.ts";

const shared = sharedRelease();

const tickets: Folder = {
  "package.json": manifest("@acme/tickets"),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { MentionsApi } from "@usepico/mentions/api";

export const ticketMention = "acme/tickets/ticket";

export default Plugin.define(Plugin.api("acme/tickets", {}), {
  setup: () =>
    Hooks.on(
      MentionsApi.hooks.expand,
      (items) =>
        Effect.succeed(
          items.map((item) =>
            item.type === ticketMention
              ? { ...item, text: \`https://tickets.example.com/\${item.id}\` }
              : item,
          ),
        ),
      { stage: "extend" },
    ),
});
`,
};

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const session = "01KDVDNA006WS0A7AS7VS1T4TR";

const waitFor = (what: string, read: () => boolean) =>
  Effect.gen(function* () {
    const end = (yield* Clock.currentTimeMillis) + 60_000;
    while ((yield* Clock.currentTimeMillis) < end) {
      if (read()) return;
      yield* Effect.sleep("100 millis");
    }
    return yield* Effect.die(`timed out waiting for ${what}`);
  });

const userTexts = (body: unknown) =>
  ((body as { messages: ReadonlyArray<{ role: string; content: unknown }> }).messages ?? [])
    .filter(({ role }) => role === "user")
    .map(({ content }) =>
      typeof content === "string"
        ? content
        : (content as ReadonlyArray<{ text?: string }>).map(({ text }) => text ?? "").join(""),
    );

describe("a daemon with a user plugin that adds a mention type", () => {
  it.live(
    "stores a message with markers as written, shows the model @name and a block for a file and the user's type, and shows it the same after a restart and after the file is gone",
    () =>
      Effect.gen(function* () {
        const { home, run } = yield* homeWith(built, "plain", shared());
        const root = yield* tempDir;
        const auth = yield* authFile(`${root}/auth/agent.db`, "sk-ant-test-0123456789");
        const provider = fakeAnthropic(() => [said("ok")]);
        const env = { ANTHROPIC_BASE_URL: yield* serve(provider) };
        yield* seedSettings(`${home}/data/@usepico/settings`, {
          "pico/pi-providers/authFile": auth,
        });
        yield* written(home, { tickets });
        yield* writeFile(`${root}/harbor/src/login.ts`, "export const login = 1;\n");
        expect((yield* run(["start"], env)).code).toBe(0);
        const file = `${root}/harbor/src/login.ts`;
        const text = `Fix [@login.ts](mention:pico/files-tools/file?id=${encodeURIComponent(file)}), skip @types/node, see [@TCK-7](mention:acme/tickets/ticket?id=TCK-7)`;
        const wanted = [
          "Fix @login.ts, skip @types/node, see @TCK-7",
          `<mention name="@login.ts" type="pico/files-tools/file">\n${file}\n</mention>`,
          `<mention name="@TCK-7" type="acme/tickets/ticket">\nhttps://tickets.example.com/TCK-7\n</mention>`,
        ].join("\n\n");

        expect((yield* created(home, session, root))._tag).toBe("Success");
        const client = yield* clientOf(home);
        yield* client.call("pico/loop/send", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWXHK",
          text,
        });
        yield* waitFor("the first request", () => provider.requests.length === 1);
        expect(userTexts(provider.bodies[0])).toStrictEqual([wanted]);

        yield* removed(file);
        expect((yield* run(["restart"], env)).code).toBe(0);
        const again = yield* clientOf(home);
        yield* again.call("pico/loop/send", {
          session,
          id: "01KDVDNAZ9GMVY4WD7SY5WWXHM",
          text: "and now?",
        });
        yield* waitFor("the second request", () => provider.requests.length === 2);
        expect(userTexts(provider.bodies[1])).toStrictEqual([wanted, "and now?"]);
        const read = yield* again.call("pico/transcript/read", { session });
        expect(json(read)).toContain(json(text).slice(1, -1));
      }).pipe(Effect.scoped),
    300_000,
  );
});
