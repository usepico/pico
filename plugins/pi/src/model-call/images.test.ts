import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { type ImageRef } from "@usepico/images/api";
import { drawn, plain, quarters } from "@usepico/images/testing";
import { type Message, type ModelRef, ToolCallId, ToolName } from "@usepico/models/api";
import { fakeModel, reply } from "../../test/fake-model.ts";
import {
  authFile,
  copilotKey,
  imagesIn,
  request,
  startModels,
  tempDir,
  user,
} from "../../test/models.ts";
import { sent } from "../../test/provider.ts";

const opus: ModelRef = { provider: "github-copilot", model: "claude-opus-5.5" };
const luna: ModelRef = { provider: "github-copilot", model: "gpt-6-luna" };
const textOnly: ModelRef = { provider: "github-copilot", model: "mai-code-1-flash-picker" };

const call = ToolCallId.make("call_1");

type ImagePart = ImageRef & { readonly type: "image" };

const conversation = (asked: ImagePart, read: ImagePart): ReadonlyArray<Message> => [
  { role: "user", parts: [{ type: "text", text: "Compare this with shot.png." }, asked] },
  {
    role: "assistant",
    model: opus,
    parts: [{ type: "call", id: call, name: ToolName.make("read"), input: { path: "shot.png" } }],
  },
  {
    role: "result",
    call,
    failed: false,
    parts: [{ type: "text", text: "PNG image, 40x30" }, read],
  },
];

const readBase64 = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFile(path)).pipe(
    Effect.map((bytes) => bytes.toBase64()),
    Effect.provide(BunFileSystem.layer),
  );

const textOf = (body: unknown) => JSON.stringify(sent(body));

const started = Effect.gen(function* () {
  const fake = yield* fakeModel;
  const dir = yield* tempDir;
  const file = yield* authFile(dir, { "github-copilot": copilotKey });
  const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url, dir: `${dir}/m` });
  const asked = yield* models.keep(yield* drawn(quarters(20, 10)));
  const shot = yield* models.keep(yield* drawn(plain(40, 30)));
  const messages = conversation(asked, shot);
  fake.answer(Array.from({ length: 2 }, () => reply([{ type: "text", text: "They differ." }])));
  const fileOf = ({ hash }: ImageRef) => `${imagesIn(`${dir}/m`)}/${hash}`;
  const kept = yield* Effect.forEach([asked, shot], (ref) => readBase64(fileOf(ref)));
  return { fake, models, messages, kept, askedFile: fileOf(asked) };
});

// The first test pays what pi-ai and Bun.Image load once per process, seconds on a busy machine.
describe("an image part", { timeout: 30_000 }, () => {
  it.effect("reaches the model as the image it refers to, beside the text of its message", () =>
    Effect.gen(function* () {
      const { fake, models, messages, kept } = yield* started;
      for (const model of [opus, luna])
        expect(yield* models.reply(request(model, messages))).toMatchObject({ _tag: "Reply" });
      const [asked, shot] = kept.map((data) => ({
        type: "image",
        source: { type: "base64", media_type: "image/png", data },
      }));
      expect(sent(fake.seen[0]?.body)).toMatchObject([
        {
          role: "user",
          content: [{ type: "text", text: "Compare this with shot.png." }, asked],
        },
        { role: "assistant" },
        {
          role: "user",
          content: [
            {
              type: "tool_result",
              content: [{ type: "text", text: "PNG image, 40x30" }, shot],
            },
          ],
        },
      ]);
      const responses = textOf(fake.seen[1]?.body);
      for (const data of kept) expect(responses).toContain(`data:image/png;base64,${data}`);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "whose file is gone reaches the model as the same line of text in each request, and the request goes on",
    () =>
      Effect.gen(function* () {
        const { fake, models, messages, askedFile } = yield* started;
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(askedFile)).pipe(
          Effect.provide(BunFileSystem.layer),
        );
        for (const more of [[], [user("And now?")]])
          expect(yield* models.reply(request(opus, [...messages, ...more]))).toMatchObject({
            _tag: "Reply",
          });
        for (const { body } of fake.seen)
          expect(sent(body)).toMatchObject([
            {
              content: [
                { type: "text", text: "Compare this with shot.png." },
                { type: "text", text: "[Image not sent: the image file is missing or damaged.]" },
              ],
            },
            {},
            { content: [{ content: [{ type: "text" }, { type: "image" }] }] },
            ...(body === fake.seen[1]?.body ? [{}] : []),
          ]);
      }).pipe(Effect.scoped),
  );

  it.effect("reaches a model that takes no images as pi-ai's note that it was left out", () =>
    Effect.gen(function* () {
      const { fake, models, messages, kept } = yield* started;
      expect(yield* models.reply(request(textOnly, messages))).toMatchObject({ _tag: "Reply" });
      const body = textOf(fake.seen[0]?.body);
      expect(body.split("[image omitted: model does not support vision]")).toHaveLength(3);
      for (const data of kept) expect(body).not.toContain(data);
    }).pipe(Effect.scoped),
  );
});
