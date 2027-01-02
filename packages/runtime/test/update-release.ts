// @effect-diagnostics nodeBuiltinImport:off
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import * as Effect from "effect/Effect";
import { pack } from "@usepico/release-blob";

// A client that stops reading at once has received about the socket buffers, a few MB; only one that reads on gets near half of this.
export const faultBodyBytes = 64 * 1024 * 1024;

// A stage is the folder that scripts/release-blob.ts packs: bin/, release/ and app/ with the files a test names.
export const writeStage = (stage: string, files: Readonly<Record<string, string>>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(stage, path)), { recursive: true });
    writeFileSync(join(stage, path), text, {
      mode: path.startsWith("bin/") || path.endsWith("pico-runtime") ? 0o755 : 0o644,
    });
  }
  return stage;
};

export const platform = `${process.platform === "win32" ? "windows" : process.platform}-${process.arch}`;

// Publishes `stage` as `version` into `dir` the way the release does: the blob, the index and the pointer.
export const publish = (dir: string, version: string, stage: string, pointed = true) => {
  const out = join(dir, version);
  mkdirSync(out, { recursive: true });
  const blob = join(out, `pico-${version}-${platform}.blob`);
  const index = join(out, `pico-${version}-${platform}.index.json.gz`);
  const packed = pack({ stage, roots: ["bin", "release", "app"], blob, index });
  if (pointed) {
    mkdirSync(join(dir, "update"), { recursive: true });
    writeFileSync(join(dir, "update", "version.json"), JSON.stringify({ version }));
  }
  return { ...packed, indexBytes: readFileSync(index).length };
};

interface Served {
  readonly url: string;
  readonly requests: Array<{ readonly path: string; readonly range: string | null }>;
  // How to answer a path other than the file: "404", "ignore-range" (200 with a body of at least faultBodyBytes, counted as it is sent), "garbage" (200 with a page that is not the file), "stall" (headers and one byte, then
  // nothing), "cut" (half of the body, then the connection closes), "flip" (one changed byte), "wrong-range", "long" (206 for the range asked, with its content-range, and a body that goes on to faultBodyBytes, counted as it is sent).
  // It applies from request number `skip` + 1 on that path, and `once` ends it after that request.
  readonly faults: Map<
    string,
    {
      readonly kind:
        | "404"
        | "ignore-range"
        | "stall"
        | "cut"
        | "flip"
        | "wrong-range"
        | "garbage"
        | "long";
      readonly skip?: number;
      readonly once?: true;
    }
  >;
  readonly bodyBytes: () => number;
}

const rangeOf = (header: string | null, size: number) => {
  const match = /^bytes=(\d+)-(\d+)$/u.exec(header ?? "");
  return match === null
    ? undefined
    : { start: Number(match[1]), end: Math.min(Number(match[2]), size - 1) };
};

// A server for a folder published with `publish`, on a port of its own, that counts what it sends.
export const serving = (dir: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const requests: Served["requests"] = [];
      const faults: Served["faults"] = new Map();
      const counts = new Map<string, number>();
      let sent = 0;
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        idleTimeout: 0,
        async fetch(request) {
          const { pathname } = new URL(request.url);
          const range = request.headers.get("range");
          requests.push({ path: pathname, range });
          const seen = (counts.get(pathname) ?? 0) + 1;
          counts.set(pathname, seen);
          const planned = faults.get(pathname);
          const due = planned !== undefined && seen > (planned.skip ?? 0);
          if (due && planned.once === true) faults.delete(pathname);
          const fault = due ? planned.kind : undefined;
          const file = Bun.file(join(dir, pathname));
          if (fault === "404" || !(await file.exists()))
            return new Response("not found", { status: 404 });
          if (fault === "garbage") return new Response("<html>a proxy's page</html>");
          const all = new Uint8Array(await file.arrayBuffer());
          const wanted = rangeOf(range, all.length);
          if (fault === "stall")
            return new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array(1));
                },
              }),
              {
                status: wanted === undefined ? 200 : 206,
                headers: {
                  "content-length": String(all.length),
                  ...(wanted === undefined
                    ? {}
                    : { "content-range": `bytes ${wanted.start}-${wanted.end}/${all.length}` }),
                },
              },
            );
          if (fault === "ignore-range") {
            const chunk = new Uint8Array(64 * 1024);
            let left = Math.max(all.length, faultBodyBytes);
            return new Response(
              new ReadableStream(
                {
                  pull(controller) {
                    const next = chunk.subarray(0, Math.min(chunk.length, left));
                    left -= next.length;
                    sent += next.length;
                    controller.enqueue(next.slice());
                    if (left === 0) controller.close();
                  },
                },
                { highWaterMark: 0 },
              ),
              { status: 200 },
            );
          }
          if (wanted === undefined) {
            sent += all.length;
            return new Response(all);
          }
          let body = all.slice(wanted.start, wanted.end + 1);
          if (fault === "flip") {
            body = body.slice();
            body[Math.floor(body.length / 2)] = (body[Math.floor(body.length / 2)] ?? 0) ^ 0xff;
          }
          if (fault === "cut") {
            const half = body.slice(0, Math.floor(body.length / 2));
            let sentHalf = false;
            sent += half.length;
            return new Response(
              new ReadableStream({
                async pull(controller) {
                  if (!sentHalf) {
                    sentHalf = true;
                    controller.enqueue(half);
                    return;
                  }
                  await Bun.sleep(20);
                  controller.error(new Error("cut"));
                },
              }),
              {
                status: 206,
                headers: {
                  "content-range": `bytes ${wanted.start}-${wanted.end}/${all.length}`,
                  "content-length": String(body.length),
                },
              },
            );
          }
          if (fault === "long") {
            const chunk = new Uint8Array(64 * 1024);
            let left = Math.max(body.length, faultBodyBytes);
            let first = true;
            return new Response(
              new ReadableStream(
                {
                  pull(controller) {
                    const next = first ? body : chunk.subarray(0, Math.min(chunk.length, left));
                    left -= next.length;
                    first = false;
                    sent += next.length;
                    controller.enqueue(next.slice());
                    if (left <= 0) controller.close();
                  },
                },
                { highWaterMark: 0 },
              ),
              {
                status: 206,
                headers: { "content-range": `bytes ${wanted.start}-${wanted.end}/${all.length}` },
              },
            );
          }
          sent += body.length;
          const start = fault === "wrong-range" ? wanted.start + 1 : wanted.start;
          return new Response(body, {
            status: 206,
            headers: { "content-range": `bytes ${start}-${wanted.end}/${all.length}` },
          });
        },
      });
      const served: Served & { readonly server: typeof server } = {
        url: `http://127.0.0.1:${server.port}`,
        requests,
        faults,
        bodyBytes: () => sent,
        server,
      };
      return served;
    }),
    ({ server }) => Effect.promise(() => server.stop(true)),
  );
