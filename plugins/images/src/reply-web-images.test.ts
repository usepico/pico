import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { drawn, plainSite, plain, quarters, secureSite } from "@usepico/images/testing";
import { InputId, LoopApi } from "@usepico/loop/api";
import { runEnds, until } from "@usepico/loop/testing";
import { answer as scripted, fable, text } from "@usepico/models/testing";
import { read, kept, replied, S1, tempDir, withReplies, writeBytes } from "../test/images.ts";

const pathsOf = ({ embeds }: { readonly embeds?: ReadonlyArray<{ readonly path: string }> }) =>
  embeds?.map(({ path }) => path);

const answer = (type: string, body: ConstructorParameters<typeof Response>[0]) => () =>
  new Response(body, { headers: { "content-type": type } });

const redirect = (location: string) => () =>
  new Response(null, { status: 302, headers: { location } });

const lamp = Effect.map(drawn(quarters(40, 20), "jpeg"), (bytes) =>
  answer("image/jpeg", Uint8Array.from(bytes)),
);

// The reply of a model that says text, in a session whose cwd is dir.
const saying = (text: string) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    return yield* withReplies(dir, (models) => replied(models, dir, text));
  });

describe("the web pictures of a reply", () => {
  it.effect(
    "are downloaded once as the reply is written and kept like a local picture, with the address as the embed's path",
    () =>
      Effect.gen(function* () {
        const { at, seen } = yield* secureSite({ "/lamp.jpg": yield* lamp });
        const url = `${at}/lamp.jpg`;
        const result = yield* saying(`Here: ![lamp](${url}) done`);
        expect(result.content).toStrictEqual([
          { type: "text", text: `Here: ![lamp](${url}) done` },
        ]);
        expect(result.embeds).toStrictEqual([
          {
            path: url,
            type: "pico/images-ui/image",
            data: {
              session: S1,
              hash: ((result.embeds ?? [])[0]?.data as { hash?: string } | undefined)?.hash,
              mime: "image/jpeg",
              width: 40,
              height: 20,
            },
          },
        ]);
        expect(seen.map(({ path }) => path)).toStrictEqual(["/lamp.jpg"]);
      }).pipe(Effect.scoped),
  );

  it.effect("are asked for with the headers of a picture request and nothing of the user's", () =>
    Effect.gen(function* () {
      const { at, seen } = yield* secureSite({ "/lamp.jpg": yield* lamp });
      yield* saying(`![lamp](${at}/lamp.jpg)`);
      const [request] = seen;
      expect(Object.keys(request?.headers ?? {}).toSorted()).toStrictEqual([
        "accept",
        "accept-encoding",
        "connection",
        "host",
        "user-agent",
      ]);
      expect(request?.headers["user-agent"]).toBe("pico");
      expect(request?.headers["accept"]).toContain("image/webp");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "show when the server calls the picture octet-stream, or its address has no extension or a query, or redirects",
    () =>
      Effect.gen(function* () {
        const picture = yield* drawn(plain(4, 4));
        const bytes = answer("application/octet-stream", Uint8Array.from(picture));
        const { at, seen } = yield* secureSite({
          "/bytes.png": bytes,
          "/photo": answer("", Uint8Array.from(picture)),
          "/q": bytes,
          "/r2": redirect("/q?size=1"),
        });
        const addresses = [`${at}/bytes.png`, `${at}/photo`, `${at}/q?size=1`, `${at}/r2`];
        const result = yield* saying(addresses.map((address) => `![x](${address})`).join(" "));
        expect(pathsOf(result)).toStrictEqual(addresses);
        expect(seen.map(({ path }) => path).toSorted()).toStrictEqual(
          ["/bytes.png", "/photo", "/q?size=1", "/q?size=1", "/r2"].toSorted(),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stay links, with the rest of the reply and the pictures beside them intact, when the answer is no picture",
    () =>
      Effect.gen(function* () {
        const good = yield* lamp;
        const picture = Uint8Array.from(yield* drawn(quarters(40, 20), "jpeg"));
        const aborted = yield* Deferred.make<void>();
        const stopped = yield* Deferred.make<void>();
        const html = { sent: 0 };
        const sent = { megabytes: 0 };
        const { at, seen } = yield* secureSite({
          "/good.jpg": good,
          "/page.png": answer("text/html", "<html><body>no picture</body></html>"),
          "/vector.png": answer("image/svg+xml", '<svg xmlns="http://www.w3.org/2000/svg"/>'),
          "/error.png": () => new Response(picture, { status: 503 }),
          "/huge.png": ({ signal }) => {
            signal.addEventListener("abort", () => void Deferred.doneUnsafe(aborted, Effect.void));
            const head = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
            return new Response(
              new ReadableStream({
                pull: (controller) => {
                  controller.enqueue(sent.megabytes === 0 ? head : new Uint8Array(1024 * 1024));
                  sent.megabytes++;
                },
              }),
              { headers: { "content-type": "image/png" } },
            );
          },
          "/endless.png": ({ signal }) => {
            signal.addEventListener("abort", () => void Deferred.doneUnsafe(stopped, Effect.void));
            return new Response(
              new ReadableStream({
                pull: (controller) => {
                  html.sent++;
                  controller.enqueue(new TextEncoder().encode("<html>".repeat(1000)));
                },
              }),
              { headers: { "content-type": "image/png" } },
            );
          },
          "/loop": redirect("/loop"),
        });
        const names = [
          "missing.png",
          "page.png",
          "vector.png",
          "error.png",
          "huge.png",
          "endless.png",
          "loop",
        ];
        const said = [
          ...names.map((name) => `![${name}](${at}/${name})`),
          `![gone](https://pico-test.invalid/x.png)`,
          `![good](${at}/good.jpg)`,
        ].join(" ");
        const result = yield* saying(said);
        expect(pathsOf(result)).toStrictEqual([`${at}/good.jpg`]);
        expect(result.content).toStrictEqual([{ type: "text", text: said }]);
        yield* Deferred.await(aborted);
        yield* Deferred.await(stopped);
        expect(html.sent).toBeLessThan(1000);
        expect(sent.megabytes).toBeLessThan(40);
        expect(seen.filter(({ path }) => path === "/loop")).toHaveLength(6);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are downloaded from an http address too, and through a redirect from http to https and from https to http",
    () =>
      Effect.gen(function* () {
        const https = yield* secureSite({ "/lamp.jpg": yield* lamp });
        const http = yield* plainSite({ "/lamp.jpg": yield* lamp });
        const secureRedirect = yield* secureSite({ "/to-plain": redirect(`${http.at}/lamp.jpg`) });
        const plainRedirect = yield* plainSite({ "/to-secure": redirect(`${https.at}/lamp.jpg`) });
        const addresses = [
          `${http.at}/lamp.jpg`,
          `${https.at}/lamp.jpg`,
          `${secureRedirect.at}/to-plain`,
          `${plainRedirect.at}/to-secure`,
        ];
        const result = yield* saying(addresses.map((address) => `![x](${address})`).join(" "));
        expect(pathsOf(result)).toStrictEqual(addresses);
        expect(http.seen.map(({ path }) => path)).toStrictEqual(["/lamp.jpg", "/lamp.jpg"]);
        expect(https.seen.map(({ path }) => path)).toStrictEqual(["/lamp.jpg", "/lamp.jpg"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are not requested when the address has a user name or a password, or a scheme that is not http or https, also after a redirect",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const file = `${dir}/real.png`;
        yield* writeBytes(file, yield* drawn(plain(4, 4)));
        const target = yield* plainSite({ "/a.png": yield* lamp });
        const withUser = (at: string) => `${at.replace("//", "//user:pw@")}/a.png`;
        const { at, seen } = yield* secureSite({
          "/to-user": redirect(withUser(target.at)),
          "/to-file": redirect(`file://${file}`),
          "/to-ftp": redirect("ftp://127.0.0.1/a.png"),
        });
        const logged: Array<string> = [];
        const capture = Logger.layer([
          Logger.make<unknown, void>(({ message, cause }) => {
            logged.push(JSON.stringify([message, cause]));
          }),
        ]);
        const result = yield* saying(
          [
            `![x](${withUser(target.at)})`,
            `![x](${withUser(at)})`,
            `![x](file://${file})`,
            `![x](${at}/to-user)`,
            `![x](${at}/to-file)`,
            `![x](${at}/to-ftp)`,
          ].join(" "),
        ).pipe(Effect.provide(capture));
        expect(result).not.toHaveProperty("embeds");
        expect(logged.join("\n")).not.toContain("pw");
        expect(target.seen).toStrictEqual([]);
        expect(seen.map(({ path }) => path).toSorted()).toStrictEqual([
          "/to-file",
          "/to-ftp",
          "/to-user",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are not requested for a link, in code, in a message of the user, or twice for one address",
    () =>
      Effect.gen(function* () {
        const { at, seen } = yield* secureSite({ "/lamp.jpg": yield* lamp });
        const url = `${at}/lamp.jpg`;
        const code = `[lamp](${url}) and \`![lamp](${url})\`\n\n\`\`\`\n![lamp](${url})\n\`\`\``;
        expect(yield* saying(code)).not.toHaveProperty("embeds");
        const dir = yield* tempDir;
        const sent = yield* withReplies(dir, (models) =>
          replied(models, dir, "Nice lamp.", `Look at this: ![lamp](${url})`),
        );
        expect(sent).not.toHaveProperty("embeds");
        expect(seen).toStrictEqual([]);
        const twice = yield* saying(`![a](${url}) and ![b](${url})`);
        expect(pathsOf(twice)).toStrictEqual([url]);
        expect(seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that never answer leave a local picture of the same reply shown, and the reply is written after 5 seconds",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const aborted = yield* Deferred.make<void>();
        const { at, seen } = yield* secureSite({
          "/never.png": ({ signal }) => {
            signal.addEventListener("abort", () => void Deferred.doneUnsafe(aborted, Effect.void));
            return new Promise<Response>(() => undefined);
          },
        });
        yield* writeBytes(`${dir}/small.png`, yield* drawn(plain(4, 4)));
        const result = yield* withReplies(dir, (models) =>
          Effect.gen(function* () {
            const replying = yield* Effect.forkChild(
              replied(models, dir, `![](${at}/never.png) ![](small.png)`),
            );
            yield* Effect.repeat(
              Effect.map(kept(dir), (names) => ({
                kept: names.some((name) => /\/[0-9a-f]{64}$/u.test(name)),
                asked: seen.length === 1,
              })),
              { until: ({ kept: done, asked }) => done && asked },
            );
            yield* TestClock.adjust("4999 millis");
            expect(replying.pollUnsafe()).toBeUndefined();
            yield* TestClock.adjust("1 millis");
            return yield* Fiber.join(replying);
          }),
        );
        expect(pathsOf(result)).toStrictEqual(["small.png"]);
        yield* Deferred.await(aborted);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are kept without the source of a picture that was made smaller",
    () =>
      Effect.gen(function* () {
        const big = Uint8Array.from(yield* drawn(plain(1600, 800)));
        const { at } = yield* secureSite({ "/big.png": answer("image/png", big) });
        const result = yield* saying(`![big](${at}/big.png)`);
        const [embed] = result.embeds ?? [];
        expect(Object.keys(embed?.data as object).toSorted()).toStrictEqual([
          "hash",
          "height",
          "mime",
          "session",
          "width",
        ]);
        expect(embed?.data).toMatchObject({ width: 1568, height: 784 });
      }).pipe(Effect.scoped),
    15_000,
  );

  it.effect(
    "that never answer are given up when the session is interrupted, and the reply is written",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const asked = yield* Deferred.make<void>();
        const aborted = yield* Deferred.make<void>();
        const { at } = yield* secureSite({
          "/never.png": ({ signal }) => {
            Deferred.doneUnsafe(asked, Effect.void);
            signal.addEventListener("abort", () => void Deferred.doneUnsafe(aborted, Effect.void));
            return new Promise<Response>(() => undefined);
          },
        });
        const result = yield* withReplies(dir, (models) =>
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: dir, model: fable });
            yield* Actions.call(LoopApi.actions.send, {
              session: S1,
              id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
              text: "show me",
            });
            yield* scripted(models, text(`See ![](${at}/never.png)`));
            yield* Deferred.await(asked);
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            const entries = yield* until(S1, runEnds(1));
            return entries.find(({ kind }) => kind === "model-result")?.data;
          }),
        );
        expect(result).toMatchObject({
          content: [{ type: "text", text: `See ![](${at}/never.png)` }],
        });
        expect(result).not.toHaveProperty("embeds");
        yield* Deferred.await(aborted);
      }).pipe(Effect.scoped),
  );

  it.effect("are read by the reference of their embed", () =>
    Effect.gen(function* () {
      const { at } = yield* secureSite({ "/lamp.jpg": yield* lamp });
      const dir = yield* tempDir;
      const result = yield* withReplies(dir, (models) =>
        Effect.gen(function* () {
          const reply = yield* replied(models, dir, `![](${at}/lamp.jpg)`);
          const hash = String(
            ((reply.embeds ?? [])[0]?.data as { hash?: string } | undefined)?.hash,
          );
          const { mime } = yield* read({ session: S1, hash } as Parameters<typeof read>[0]);
          return mime;
        }),
      );
      expect(result).toBe("image/jpeg");
    }).pipe(Effect.scoped),
  );
});
