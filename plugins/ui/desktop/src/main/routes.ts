import { readFile } from "node:fs/promises";
import * as Predicate from "effect/Predicate";
import type { Launch } from "@usepico/ui-page/launch";
import { serverJsonRoute } from "../launch.ts";

// The files the window loads, by route, with the content type each needs: the sqlite worker
// compiles its wasm only from an application/wasm response.
const pageFiles: Readonly<Record<string, { readonly file: string; readonly type: string }>> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/page.js": { file: "page.js", type: "text/javascript; charset=utf-8" },
  "/worker.js": { file: "worker.js", type: "text/javascript; charset=utf-8" },
  "/wa-sqlite.wasm": { file: "wa-sqlite.wasm", type: "application/wasm" },
};

// The page's import map names the modules of effect under effect/, which import one another.
const effectModule = (pathname: string) =>
  /^\/effect\/(?:[\w-]+\/)*[\w-]+\.js$/u.test(pathname)
    ? { file: pathname.slice(1), type: "text/javascript; charset=utf-8" }
    : undefined;

const errorCode = (error: unknown): string =>
  Predicate.hasProperty(error, "code") && Predicate.isString(error.code) ? error.code : "EUNKNOWN";

// server.json is read on every request, since pico/server rewrites it each time it starts and
// removes it when it stops. Its bytes pass through unread: the window decodes them.
const serverJson = async (launch: Launch): Promise<Response> => {
  if (launch._tag === "NoHome") return new Response(null, { status: 404 });
  try {
    const bytes = await readFile(`${launch.serverDir}/server.json`);
    return new Response(bytes, { headers: { "content-type": "application/json" } });
  } catch (error) {
    const code = errorCode(error);
    return code === "ENOENT"
      ? new Response(null, { status: 404 })
      : new Response(code, {
          status: 500,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
  }
};

export const respond = async (
  request: Request,
  { pageDir, launch }: { readonly pageDir: string; readonly launch: Launch },
): Promise<Response> => {
  const { pathname } = new URL(request.url);
  if (pathname === serverJsonRoute) return serverJson(launch);
  const page = pageFiles[pathname] ?? effectModule(pathname);
  if (page === undefined) return new Response(null, { status: 404 });
  return new Response(await readFile(`${pageDir}/${page.file}`), {
    headers: { "content-type": page.type },
  });
};
