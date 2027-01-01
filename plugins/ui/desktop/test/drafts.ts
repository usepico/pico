// A pico with the sessions a and b, and what a person does and sees with their drafts in the desktop
// window.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Window } from "./electron.ts";
import type { Hooks } from "./layout-page.ts";
import { closeTab, openFromMenu, panels, promise, sessionRow, settled } from "./layout-window.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";

export const a = "01KDVDNA006WS0A7AS7VS1T4S1";
export const b = "01KDVDNA006WS0A7AS7VS1T4S2";

const Read = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});
const Input = Schema.Struct({
  text: Schema.String,
  images: Schema.optional(Schema.Array(Schema.Unknown)),
});

export const project = (
  extraToml = "",
  projectsOf: (dir: string) => ReadonlyArray<string> = (dir) => [dir],
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: projectsOf(home.dir),
    })) as { readonly id: string };
    for (const id of [a, b]) {
      yield* script("pico/loop/create", {
        id,
        cwd: home.dir,
        model: { provider: "anthropic", model: "claude-fable-5" },
      });
      yield* script("pico/workspaces/open", { workspace, session: id });
    }
    return { home, daemon, script };
  });

// Each message the session holds, as its text and its number of images.
export const inputsOf = (home: string, session: string) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home);
    const { entries } = yield* Effect.flatMap(
      script("pico/transcript/read", { session, limit: 100 }),
      Schema.decodeUnknownEffect(Read),
    );
    return yield* Effect.forEach(
      entries.filter(({ kind }) => kind === "input"),
      ({ data }) =>
        Effect.map(
          Schema.decodeUnknownEffect(Input)(data),
          ({ text, images = [] }) => `${text} +${images.length}`,
        ),
    );
  }).pipe(Effect.orDie, Effect.scoped);

export const showTree = (window: Window) =>
  Effect.andThen(
    settled(panels(window), (shown) => shown.length === 1),
    openFromMenu(window, 0, "Sessions"),
  );

export const conversation = ({ page }: Window, session: string) => {
  const section = page.locator(`section[aria-label="Session ${session}"]`);
  return {
    section,
    field: section.getByRole("textbox", { name: "Message" }),
    images: section.getByLabel("Attached images").getByTestId("composer-ui/attached-image"),
    unsent: section.getByLabel("Unsent message"),
  };
};

export const open = (window: Window, session: string) =>
  promise(async () => {
    await sessionRow(window, session).click();
    await conversation(window, session).field.waitFor();
  });

export const close = (window: Window, session: string) =>
  Effect.andThen(
    closeTab(window, conversation(window, session).section),
    promise(() => conversation(window, session).section.waitFor({ state: "detached" })),
  );

export const attach = (window: Window, name: string, png: Uint8Array) =>
  promise(async () => {
    const images = window.page
      .getByLabel("Attached images")
      .getByTestId("composer-ui/attached-image")
      .filter({ visible: true });
    const before = await images.count();
    await window.page
      .getByLabel("Attach images", { exact: true })
      .setInputFiles({ name, mimeType: "image/png", buffer: Buffer.from(png) });
    await expect.poll(() => images.count(), { timeout: 30_000 }).toBe(before + 1);
  });

type Page = typeof globalThis & { readonly hooks: Hooks };

// The page sets its hooks once the device database is open.
const query = ({ page }: Window, sql: string) =>
  promise(async () => {
    await page.waitForFunction(() => "hooks" in globalThis);
    return page.evaluate((text) => (globalThis as Page).hooks.query(text), sql);
  });

// Leaves the page's connection in a transaction that ran the SQL, for as long as the page is there.
export const leaveOpen = ({ page }: Window, sql: string) =>
  promise(() => page.evaluate((text) => (globalThis as Page).hooks.leaveOpen(text), sql));

// The seqs of the entries the device database holds, of any session.
export const seqsIn = (window: Window) =>
  Effect.map(query(window, "SELECT seq FROM device_entries ORDER BY seq"), (rows) =>
    rows.map(({ seq }) => seq),
  );

// The sessions with a draft in the device database, and the size of each image kept there, of any home.
export const kept = (window: Window) =>
  Effect.gen(function* () {
    const drafts = yield* query(
      window,
      "SELECT draft ->> 'session' AS session FROM device_drafts ORDER BY session",
    );
    const images = yield* query(
      window,
      "SELECT length(bytes) AS size FROM device_draft_images ORDER BY size",
    );
    return { drafts: drafts.map(({ session }) => session), images: images.map(({ size }) => size) };
  });

export const run = (window: Window, sql: string) => Effect.asVoid(query(window, sql));
