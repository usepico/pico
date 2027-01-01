import { readFile } from "node:fs/promises";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { Current, Page } from "@usepico/page-build/page";
import { type Home, launchOf } from "@usepico/ui-page/home";
import { currentRoute, serverJsonRoute, type Waiting } from "../launch.ts";
import { mainFile, preloadFile } from "../window-files.ts";
import { codeName } from "./code.ts";
import { neverStarted, unreadable, waitingPage } from "./waiting.ts";

const html = "text/html; charset=utf-8";

const errorCode = (error: unknown): string =>
  Predicate.hasProperty(error, "code") && Predicate.isString(error.code) ? error.code : "EUNKNOWN";

const notFound = () => new Response(null, { status: 404 });

// server.json is read on every request, since pico/server rewrites it each time it starts and
// removes it when it stops. Its bytes pass through unread: the window decodes them.
const serverJson = async (home: Home): Promise<Response> => {
  const launch = launchOf(home);
  if (launch._tag === "NoHome") return notFound();
  try {
    const bytes = await readFile(`${launch.serverDir}/server.json`);
    return new Response(bytes, { headers: { "content-type": "application/json" } });
  } catch (error) {
    const code = errorCode(error);
    return code === "ENOENT"
      ? notFound()
      : new Response(code, {
          status: 500,
          headers: { "content-type": "text/plain; charset=utf-8" },
        });
  }
};

const desktopOf = (dir: string, id: string) => `${dir}/page/${id}/desktop`;

const pageOf = async (dir: string, id: string) =>
  Schema.decodeOption(Page)(await readFile(`${dir}/page/${id}/page.json`, "utf8"));

type Open =
  | {
      readonly _tag: "Page";
      readonly current: typeof Current.Type;
      readonly html: Uint8Array<ArrayBuffer>;
    }
  | { readonly _tag: "None"; readonly waiting: Waiting };

// The page of the home's last start that became ready, read on every request, as each start may
// build another.
const openPage = async (home: Home): Promise<Open> => {
  if (home._tag === "NoHome")
    return { _tag: "None", waiting: { why: `${home.problem}.`, command: null } };
  const file = "page/current.json";
  const problem = (at: string, reason: string): Open => ({
    _tag: "None",
    waiting: unreadable(home, at, reason),
  });
  let text: string;
  try {
    text = await readFile(`${home.dir}/${file}`, "utf8");
  } catch (error) {
    const code = errorCode(error);
    return code === "ENOENT" ? { _tag: "None", waiting: neverStarted(home) } : problem(file, code);
  }
  const current = Schema.decodeOption(Current)(text);
  if (Option.isNone(current)) return problem(file, "the file is damaged");
  const list = `page/${current.value.page}/page.json`;
  try {
    if (Option.isNone(await pageOf(home.dir, current.value.page)))
      return problem(list, "the file is damaged");
  } catch (error) {
    return problem(list, errorCode(error));
  }
  try {
    const bytes = await readFile(`${desktopOf(home.dir, current.value.page)}/index.html`);
    return { _tag: "Page", current: current.value, html: bytes };
  } catch (error) {
    return problem(`page/${current.value.page}/desktop/index.html`, errorCode(error));
  }
};

// The files of a page never change, so they are under its id: a window goes on with those of the page it
// has while later starts build others.
const pageFile = async (home: Home, pathname: string): Promise<Response> => {
  const [, id, path] = /^\/([0-9a-f]{12})\/([^/]+)$/u.exec(pathname) ?? [];
  if (home._tag === "NoHome" || id === undefined || path === undefined) return notFound();
  try {
    const page = await pageOf(home.dir, id);
    const file = [mainFile, preloadFile].includes(path)
      ? undefined
      : Option.getOrUndefined(page)?.shells.desktop.find((each) => each.path === path);
    return file === undefined
      ? notFound()
      : new Response(await readFile(`${desktopOf(home.dir, id)}/${file.path}`), {
          headers: { "content-type": file.type },
        });
  } catch {
    return notFound();
  }
};

// The window code the home's current page brings: the page's id and the name of its code, or none when the
// home has no page or the page brings none.
export const pageCode = async (home: Home) => {
  if (home._tag === "NoHome") return undefined;
  try {
    const current = Schema.decodeOption(Current)(
      await readFile(`${home.dir}/page/current.json`, "utf8"),
    );
    if (Option.isNone(current)) return undefined;
    const page = Option.getOrUndefined(await pageOf(home.dir, current.value.page));
    const hashes = Object.fromEntries(
      (page?.shells.desktop ?? []).map((file) => [file.path, file.sha256]),
    );
    return hashes[mainFile] === undefined || hashes[preloadFile] === undefined
      ? undefined
      : { page: current.value.page, name: codeName(hashes) };
  } catch {
    return undefined;
  }
};

export const respond = async (request: Request, home: Home): Promise<Response> => {
  const { pathname } = new URL(request.url);
  switch (pathname) {
    case serverJsonRoute:
      return serverJson(home);
    case currentRoute: {
      const open = await openPage(home);
      return open._tag === "Page"
        ? Response.json({ page: open.current.page, plugins: open.current.plugins })
        : Response.json(open.waiting, { status: 404 });
    }
    case "/":
    case "/index.html": {
      const open = await openPage(home);
      return new Response(open._tag === "Page" ? open.html : waitingPage, {
        headers: { "content-type": html },
      });
    }
    default:
      return pageFile(home, pathname);
  }
};
