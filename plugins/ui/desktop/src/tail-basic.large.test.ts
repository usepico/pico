// @effect-diagnostics nodeBuiltinImport:off
// Item 1 of files-tail on the real window. Not part of the PR.
import { layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp } from "../test/electron.ts";
import { promise } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { line, log, logOf, only, press, sleep, snapshot, until, world } from "./tail-lib.ts";

const mib = 1024 * 1024;
const shots = process.env["TAIL_SHOTS"] ?? "/tmp";

const variant = (name: string, eol: string, finalBreak: boolean) =>
  Effect.gen(function* () {
    const count = Math.ceil((5 * mib) / 120);
    let body = logOf(1, count, 120, eol);
    if (!finalBreak) body = body.slice(0, body.length - eol.length);
    const file = `${name}.log`;
    const w = yield* world({ [file]: body });
    yield* w.open(file);
    const start = yield* until("start shown", () => snapshot(w, file), (s) => s?.first?.n === "1");
    log(`basic-${name}-start`, { snap: start });
    yield* promise(() => w.page.screenshot({ path: `${shots}/${side()}-${name}-start.png` }));
    yield* press(w, "Go to end");
    const end = yield* until("end shown", () => snapshot(w, file), (s) => s !== null && s.distance < 2 && s.last.n !== "" && s.last.n !== "1" );
    yield* sleep(1500);
    const end2 = yield* snapshot(w, file);
    const total = body.split(eol).length - (finalBreak ? 1 : 0);
    log(`basic-${name}-end`, { expectedLastNumber: total, expectedLastText: `L${String(total).padStart(7, "0")}`.slice(0, 12), end: end2, firstAfterEnd: end });
    yield* promise(() => w.page.screenshot({ path: `${shots}/${side()}-${name}-end.png` }));
    yield* promise(() => w.page.emulateMedia({ colorScheme: "dark" }));
    yield* sleep(600);
    yield* promise(() => w.page.screenshot({ path: `${shots}/${side()}-${name}-end-dark.png` }));
    yield* press(w, "Go to start");
    const back = yield* until("start again", () => snapshot(w, file), (s) => s?.first?.n === "1" && s.scrollTop === 0);
    log(`basic-${name}-back`, { snap: back });
  }).pipe(Effect.scoped);
const side = () => process.env["TAIL_SIDE"] ?? "head";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), { excludeTestServices: true, timeout: "30 minutes" })("tail basic", (it) => {
  if (only("lf")) it.effect("lf", () => variant("lf", "\n", true), 1_200_000);
  if (only("crlf")) it.effect("crlf", () => variant("crlf", "\r\n", true), 1_200_000);
  if (only("nobreak")) it.effect("nobreak", () => variant("nobreak", "\n", false), 1_200_000);
});
void line;
