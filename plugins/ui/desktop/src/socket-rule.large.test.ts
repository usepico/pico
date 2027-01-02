// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalTimers:off
import { expect, layer } from "@effect/vitest";
import { readFileSync, writeFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Frame, Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { occupy } from "../test/daemon.ts";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { promise, settled, statusOf } from "../test/layout-window.ts";
import { BarePage, daemonOf, putPage } from "../test/page.ts";

type Attempt = "open" | "error";

// Opens a WebSocket to url from a page or a frame, or from an empty iframe appended to it, whose own WebSocket
// is the one that connects.
const attempt = (where: Page | Frame, url: string, inEmptyFrame: boolean) =>
  where.evaluate(
    ([target, empty]) =>
      new Promise<Attempt>((resolve) => {
        let Socket = WebSocket;
        if (empty === true) {
          const frame = document.createElement("iframe");
          document.body.append(frame);
          Socket = (frame.contentWindow as Window & typeof globalThis).WebSocket;
        }
        const socket = new Socket(String(target));
        socket.onopen = () => {
          resolve("open");
          socket.close();
        };
        socket.onerror = () => resolve("error");
      }),
    [url, inEmptyFrame] as const,
  );

const workerSource = `onmessage = ({ data }) => {
  const socket = new WebSocket(data);
  socket.onopen = () => {
    postMessage("open");
    socket.close();
  };
  socket.onerror = () => postMessage("error");
};`;

// Adds a worker script to the page's files, since the page's CSP allows workers from its own origin only.
const addWorkerFile = (page: { readonly dir: string }) => {
  writeFileSync(`${page.dir}/desktop/probe-worker.js`, workerSource);
  const list = JSON.parse(readFileSync(`${page.dir}/page.json`, "utf8")) as {
    shells: { desktop: Array<unknown> };
  };
  list.shells.desktop.push({
    path: "probe-worker.js",
    sha256: "",
    size: workerSource.length,
    type: "text/javascript",
  });
  writeFileSync(`${page.dir}/page.json`, JSON.stringify(list));
};

// Opens a WebSocket from a worker of the page or frame: the page's own script file, or a blob worker, which
// only a frame with no CSP of the page may start.
const attemptInWorker = (where: Page | Frame, url: string, file: string | undefined) =>
  where.evaluate(
    ([target, script, source]) =>
      new Promise<Attempt>((resolve) => {
        const worker = new Worker(
          script === undefined ? URL.createObjectURL(new Blob([String(source)])) : script,
        );
        worker.onmessage = ({ data }) => {
          resolve(data as Attempt);
          worker.terminate();
        };
        worker.postMessage(String(target));
      }),
    [url, file, workerSource] as const,
  );

layer(Layer.merge(BuiltApp.layer, BarePage.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the WebSocket rule of the desktop window", (it) => {
  it.effect(
    "lets the page open a WebSocket to its own pico/server only, also once pico restarted on another port, refuses it to another program's port from the page, an empty frame of it and a worker of it, and leaves a sandboxed frame and its worker alone",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const page = yield* BarePage;
        yield* putPage(home, page, []);
        addWorkerFile(page);
        const bare = startServer(home, serverDir, [
          daemonOf(Effect.succeed({ page: page.id, plugins: [], restricted: null })),
        ]);
        const first = yield* bare;
        const other = Bun.serve({
          port: 0,
          fetch: (request, server) =>
            server.upgrade(request) ? undefined : new Response("no", { status: 426 }),
          websocket: { message: () => {} },
        });
        yield* Effect.addFinalizer(() => Effect.promise(() => other.stop(true)));
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* settled(statusOf(window), (status) => status === "Connected");
        const elsewhere = `ws://127.0.0.1:${other.port}/`;
        expect(yield* promise(() => attempt(window.page, elsewhere, false))).toBe("error");
        expect(yield* promise(() => attempt(window.page, elsewhere, true))).toBe("error");
        const script = `/${page.id}/probe-worker.js`;
        expect(yield* promise(() => attemptInWorker(window.page, elsewhere, script))).toBe("error");
        const { token } = JSON.parse(readFileSync(`${serverDir}/server.json`, "utf8")) as {
          token: string;
        };
        const pico = `ws://127.0.0.1:${first.port}/rpc?token=${token}`;
        expect(yield* promise(() => attemptInWorker(window.page, pico, script))).toBe("open");

        yield* promise(() =>
          window.page.evaluate((id) => {
            const frame = document.createElement("iframe");
            frame.setAttribute("sandbox", "allow-scripts allow-forms");
            frame.src = `/${id}/frame.html`;
            document.body.append(frame);
          }, page.id),
        );
        const sandboxed = yield* promise(async () => {
          for (;;) {
            const found = window.page.frames().find((each) => each.url().endsWith("/frame.html"));
            if (found !== undefined) return found;
            await window.page.waitForTimeout(100);
          }
        });
        expect(yield* promise(() => attempt(sandboxed, elsewhere, false))).toBe("open");
        expect(yield* promise(() => attemptInWorker(sandboxed, elsewhere, undefined))).toBe("open");
        yield* promise(() =>
          sandboxed.evaluate((id) => {
            const frame = document.createElement("iframe");
            frame.setAttribute("sandbox", "allow-scripts allow-forms");
            frame.src = `/${id}/frame.html`;
            document.body.append(frame);
          }, page.id),
        );
        const nested = yield* promise(async () => {
          for (;;) {
            const found = sandboxed
              .childFrames()
              .find((each) => each.url().endsWith("/frame.html"));
            if (found !== undefined) return found;
            await window.page.waitForTimeout(100);
          }
        });
        expect(yield* promise(() => attempt(nested, elsewhere, false))).toBe("open");

        yield* first.stop;
        yield* occupy(first.port);
        const second = yield* bare;
        expect(second.port).not.toBe(first.port);
        yield* settled(statusOf(window), (status) => status === "Connected");
        expect(yield* promise(() => attempt(window.page, elsewhere, false))).toBe("error");
      }).pipe(Effect.scoped),
    120_000,
  );
});
