import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { drawn, plain, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, readFile, writeFile } from "@usepico/ui-page/testing";
import { exists } from "../test/daemon.ts";
import { BuiltApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import { droppingProxy } from "../test/dropping-proxy.ts";
import { boxOf, click, openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

const jsonOf = (value: unknown) =>
  Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown))(value));

const project = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const dir = `${home.dir}/demo`;
  yield* makeDirectory(dir);
  const { id } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [dir],
  })) as { readonly id: string };
  yield* script("pico/loop/create", { id: s1, cwd: dir, model });
  yield* script("pico/workspaces/open", { workspace: id, session: s1 });
  return { home, daemon, script, dir };
});

const save = (path: string, data: Uint8Array) =>
  Effect.as(
    promise(() => Bun.write(path, data)),
    path,
  );

// The window, the size of each message it sends pico/server on each connection, and how many of its
// calls of pico/images/add were answered.
const launch = (home: string, userData: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    const sockets: Array<Array<number>> = [];
    const adds = { answered: 0 };
    window.page.on("websocket", (socket) => {
      const sizes: Array<number> = [];
      sockets.push(sizes);
      const adding = new Set<string>();
      socket.on("framesent", ({ payload }) => {
        sizes.push(payload.length);
        const [, id] =
          /"id":(\d+),"tag":"Call".*?"action":"pico\/images\/add"/u.exec(
            String(payload).slice(0, 1_000),
          ) ?? [];
        if (id !== undefined) adding.add(id);
      });
      socket.on("framereceived", ({ payload }) => {
        for (const [, id = ""] of String(payload).matchAll(/"_tag":"Exit","requestId":(\d+)/gu))
          if (adding.has(id)) adds.answered += 1;
      });
    });
    return { window, sockets, adds };
  });

const openSession = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
    const nav = window.page.locator('nav[aria-label="Sessions"]');
    yield* promise(() => nav.getByRole("button", { name: s1 }).click());
    yield* promise(() => fieldOf(window).waitFor());
  });

const fieldOf = ({ page }: Window) => page.getByRole("textbox", { name: "Message" });

const pick = ({ page }: Window, files: ReadonlyArray<string>) =>
  promise(async () => {
    const chosen = page.waitForEvent("filechooser");
    await page.getByLabel("Attach images", { exact: true }).press("Enter");
    await (await chosen).setFiles([...files]);
  });

// Drops the files through the browser's own drag events, as the system does.
const drop = (window: Window, files: ReadonlyArray<string>) =>
  Effect.flatMap(boxOf(fieldOf(window)), ({ x, y }) =>
    promise(async () => {
      const client = await window.page.context().newCDPSession(window.page);
      const data = { items: [], files: [...files], dragOperationsMask: 1 };
      for (const type of ["dragEnter", "dragOver", "drop"] as const)
        await client.send("Input.dispatchDragEvent", { type, x: x + 5, y: y + 5, data });
      await client.detach();
    }),
  );

// A paste the browser did not start, so that the test leaves the system's clipboard alone.
const paste = (window: Window, name: string, bytes: Uint8Array) =>
  promise(() =>
    fieldOf(window).evaluate(
      (field, { name, bytes }) => {
        const clipboardData = new DataTransfer();
        clipboardData.items.add(new File([new Uint8Array(bytes)], name, { type: "image/png" }));
        field.dispatchEvent(
          new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
        );
      },
      { name, bytes: [...bytes] },
    ),
  );

const namesIn = ({ page }: Window, label: string) =>
  promise(() =>
    page
      .getByLabel(label, { exact: true })
      .locator("img")
      .evaluateAll((images) => images.map((image) => image.getAttribute("alt"))),
  );
const attached = (window: Window) => namesIn(window, "Attached images");

const statusOf = ({ page }: Window) =>
  promise(() => page.locator("#root").getByRole("status").innerText());

const Request = Schema.Struct({
  messages: Schema.Array(
    Schema.Struct({
      role: Schema.String,
      content: Schema.Union([
        Schema.String,
        Schema.Array(
          Schema.Struct({
            type: Schema.String,
            text: Schema.optional(Schema.String),
            source: Schema.optional(Schema.Struct({ data: Schema.Uint8ArrayFromBase64 })),
          }),
        ),
      ]),
    }),
  ),
});

// The parts of the last user message of the nth request, each image as its size in pixels.
const askedIn = (requests: ReadonlyArray<{ readonly body: unknown }>, nth: number) =>
  promise(async () => {
    const { messages } = Schema.decodeUnknownSync(Request)(requests[nth]?.body);
    const content = messages.findLast(({ role }) => role === "user")?.content ?? [];
    if (typeof content === "string") return [content];
    return Promise.all(
      content.map(async ({ text, source }) => {
        if (source === undefined) return text;
        const { width, height } = await new Bun.Image(source.data).metadata();
        return `${width}x${height}`;
      }),
    );
  });

const requested = (requests: ReadonlyArray<unknown>, count: number) =>
  settled(
    Effect.sync(() => requests.length),
    (made) => made === count,
  );

// As requested, for as long as the test may take, since the window first scales large pictures down.
const scaled = (requests: ReadonlyArray<unknown>, count: number) =>
  promise(async () => {
    while (requests.length < count) await Bun.sleep(50);
  });

// Where the sent message's images and its text are drawn, once every image is.
const sentMessage = ({ page }: Window) =>
  promise(async () => {
    const row = page.getByLabel("User", { exact: true });
    await row.locator("img").last().waitFor();
    return row.evaluate((row) => {
      const boxOf = (element: Element | null) => {
        const { left, right, top, bottom } = element?.getBoundingClientRect() ?? new DOMRect();
        return { left, right, top, bottom, width: right - left, height: bottom - top };
      };
      const scroller = row.closest('[aria-label="Conversation"]');
      return {
        row: boxOf(row),
        images: [...row.querySelectorAll("img")].map(boxOf),
        text: boxOf(row.querySelector("p")),
        fits: scroller !== null && scroller.scrollWidth <= scroller.clientWidth,
      };
    });
  });

// The PNG with bytes after its end, which no decoder reads.
const padded = (png: Uint8Array, size: number) => {
  const bytes = new Uint8Array(size);
  bytes.set(png);
  return bytes;
};

// Random pixels, whose PNG is about as large as the pixels are.
const noise = (width: number, height: number) => {
  const bytes = new Uint8Array(width * height * 3);
  for (let at = 0; at < bytes.length; at += 65_536)
    crypto.getRandomValues(bytes.subarray(at, at + 65_536));
  const byte = (x: number, y: number, channel: number) => bytes[(y * width + x) * 3 + channel] ?? 0;
  return {
    width,
    height,
    pixel: (x: number, y: number) => [byte(x, y, 0), byte(x, y, 1), byte(x, y, 2)] as const,
  };
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the images of a sent message in the desktop window", (it) => {
  it.effect(
    "sends a pasted, a dropped and a picked image with the text in one user message, shows them above it within 320 px and the row, also after pico and the window restart, and deletes them with the session",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, dir } = yield* project;
        const userData = yield* tempDir;
        const { window } = yield* launch(home.home, userData);
        yield* openSession(window);
        yield* paste(window, "shelf.png", yield* drawn(quarters(640, 400)));
        yield* settled(attached(window), (names) => names.length === 1);
        yield* drop(window, [yield* save(`${dir}/tall.png`, yield* drawn(quarters(300, 900)))]);
        yield* settled(attached(window), (names) => names.length === 2);
        yield* pick(window, [yield* save(`${dir}/dot.png`, yield* drawn(quarters(40, 40)))]);
        yield* settled(attached(window), (names) => names.length === 3);
        expect(yield* attached(window)).toStrictEqual(["shelf.png", "tall.png", "dot.png"]);
        yield* promise(() => fieldOf(window).fill("why is it crooked?"));
        yield* click(window.page.locator("form"), "Send");
        yield* requested(home.requests, 1);
        const parts = ["why is it crooked?", "640x400", "300x900", "40x40"];
        expect(yield* askedIn(home.requests, 0)).toStrictEqual(parts);
        expect(yield* attached(window)).toStrictEqual([]);

        const check = (shown: Effect.Success<ReturnType<typeof sentMessage>>) => {
          const { row, images, text, fits } = shown;
          expect([images.length, fits]).toStrictEqual([3, true]);
          const [shelf, tall, dot] = images;
          expect(shelf?.width).toBeLessThanOrEqual(row.width * 0.8 + 1);
          expect((shelf?.width ?? 0) / (shelf?.height ?? 1)).toBeCloseTo(1.6, 1);
          expect(tall?.height).toBeGreaterThan(310);
          expect(tall?.height).toBeLessThanOrEqual(320);
          expect([dot?.width, dot?.height]).toStrictEqual([40, 40]);
          for (const image of images) expect(image.bottom).toBeLessThanOrEqual(text.top);
          expect(dot?.right).toBeCloseTo(row.right, 0);
          expect(text.right).toBeCloseTo(row.right, 0);
        };
        check(yield* sentMessage(window));

        const { entries } = (yield* script("pico/transcript/read", {
          session: s1,
          limit: 100,
        })) as { readonly entries: ReadonlyArray<{ readonly kind: string }> };
        const input = entries.find(({ kind }) => kind === "input");
        expect((yield* jsonOf(input)).length).toBeLessThan(1_500);

        yield* quit(window);
        yield* daemon.stop;
        yield* startDaemon(home);
        const again = (yield* launch(home.home, userData)).window;
        yield* promise(() => fieldOf(again).waitFor());
        check(yield* sentMessage(again));

        const files = `${home.home}/data/@usepico/images/${s1}`;
        expect(yield* exists(files)).toBe(true);
        const after = yield* scriptOn(home.home);
        yield* after("pico/loop/archive", { session: s1, archived: true });
        yield* after("pico/loop/delete", { session: s1 });
        expect(yield* exists(files)).toBe(false);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "sends a file as it is up to what one message to pico holds and a larger one scaled down, on the connection it has, also when its tab closes meanwhile, and refuses a large file that is no picture",
    () =>
      Effect.gen(function* () {
        const { home, dir } = yield* project;
        const { window, sockets } = yield* launch(home.home, yield* tempDir);
        yield* openSession(window);
        const png = yield* drawn(plain(2000, 1000));
        const message = 16 * 1024 * 1024;
        const largest = 12_579_840;
        const sizes = () => sockets.flat().filter((size) => size > 5_000);
        yield* pick(window, [yield* save(`${dir}/fits.png`, padded(png, largest))]);
        yield* settled(Effect.sync(sizes), (sent) => sent.length === 1);
        expect(sizes()[0]).toBeGreaterThan(message * 0.99);
        expect(sizes()[0]).toBeLessThanOrEqual(message);

        const shot = yield* save(`${dir}/shot.png`, padded(png, largest + 1));
        const grain = yield* save(`${dir}/grain.png`, yield* drawn(noise(2700, 1800)));
        const torn = yield* save(`${dir}/torn.png`, padded(png.subarray(0, 40), largest + 1));
        yield* pick(window, [shot, torn, grain]);
        const refusal = window.page.getByText(
          "torn.png could not be attached: the image could not be decoded",
          { exact: true },
        );
        yield* promise(() => refusal.waitFor({ timeout: 20_000 }));
        const names = ["fits.png", "shot.png", "grain.png"];
        yield* settled(attached(window), (shown) => shown.join() === names.join());
        yield* click(window.page.locator("form"), "Send");
        yield* scaled(home.requests, 1);
        expect((yield* askedIn(home.requests, 0)).slice(1)).toStrictEqual([
          "1568x784",
          "1568x784",
          "1568x1045",
        ]);
        expect(sizes().filter((size) => size > message * 0.9)).toHaveLength(1);
        expect([sockets.length, yield* statusOf(window)]).toStrictEqual([1, "Connected"]);

        yield* promise(() => fieldOf(window).fill("and this?"));
        yield* pick(window, [grain]);
        yield* settled(attached(window), (shown) => shown.length === 1);
        yield* click(window.page.locator("form"), "Send");
        yield* click(window.page.locator("body"), "Close pico/conversation-ui/conversation");
        yield* promise(() => fieldOf(window).waitFor({ state: "detached" }));
        yield* scaled(home.requests, 2);
        expect(yield* askedIn(home.requests, 1)).toStrictEqual(["and this?", "1568x1045"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps an image whose connection drops while pico adds it, and a message with it whose connection drops after pico recorded it, which Retry clears without a second entry",
    () =>
      Effect.gen(function* () {
        const { home, script, dir } = yield* project;
        const proxy = yield* droppingProxy(home.home);
        const { window, adds } = yield* launch(proxy.home, yield* tempDir);
        yield* openSession(window);
        const added = exists(`${home.home}/data/@usepico/images/${s1}`);
        yield* proxy.holdAnswers;
        yield* pick(window, [yield* save(`${dir}/dot.png`, yield* drawn(quarters(40, 40)))]);
        yield* settled(added, (kept) => kept);
        yield* proxy.drop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* settled(statusOf(window), (status) => status === "Connected");
        expect(yield* attached(window)).toStrictEqual(["dot.png"]);
        expect(yield* promise(() => window.page.getByText("could not be attached").count())).toBe(
          0,
        );

        const inputs = Effect.map(
          script("pico/transcript/read", { session: s1, limit: 100 }),
          (read) =>
            (read as { readonly entries: ReadonlyArray<{ readonly kind: string }> }).entries.filter(
              ({ kind }) => kind === "input",
            ).length,
        );
        yield* promise(() => fieldOf(window).fill("look"));
        yield* pick(window, [yield* save(`${dir}/tall.png`, yield* drawn(quarters(30, 90)))]);
        yield* settled(attached(window), (names) => names.length === 2);
        yield* promise(() =>
          window.page.getByRole("button", { name: "Remove dot.png" }).press("Enter"),
        );
        // The send then waits for no answer to an add, so the one held back is its own.
        yield* settled(
          Effect.sync(() => adds.answered),
          (answered) => answered === 1,
        );
        yield* proxy.holdAnswers;
        yield* click(window.page.locator("form"), "Send");
        yield* settled(inputs, (count) => count === 1);
        yield* proxy.drop;
        const unsent = namesIn(window, "Unsent message");
        yield* settled(unsent, (names) => names.length === 1);
        expect(yield* unsent).toStrictEqual(["tall.png"]);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* click(window.page.getByLabel("Unsent message"), "Retry");
        yield* settled(unsent, (names) => names.length === 0);
        expect(yield* inputs).toBe(1);
        expect(yield* askedIn(home.requests, 0)).toStrictEqual(["look", "30x90"]);
        expect((yield* sentMessage(window)).images).toHaveLength(1);
        expect(home.requests).toHaveLength(1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps a message with an image that was attached and sent while pico is away, and sends it once by Retry when pico is back; an image whose file is gone shows and goes to the model as a line that says so, and shows as a line of its own once pico/images-ui is off",
    () =>
      Effect.gen(function* () {
        const { home, daemon, dir } = yield* project;
        const { window } = yield* launch(home.home, yield* tempDir);
        yield* openSession(window);
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* pick(window, [yield* save(`${dir}/dot.png`, yield* drawn(quarters(40, 40)))]);
        yield* settled(attached(window), (names) => names.length === 1);
        yield* promise(() => fieldOf(window).press("Enter"));
        const unsent = namesIn(window, "Unsent message");
        yield* settled(unsent, (names) => names.length === 1);
        expect([yield* unsent, yield* attached(window)]).toStrictEqual([["dot.png"], []]);

        const again = yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* click(window.page.getByLabel("Unsent message"), "Retry");
        yield* requested(home.requests, 1);
        // pico/pi's Anthropic adapter puts this text before images that come without one.
        const parts = ["(see attached image)", "40x40"];
        expect(yield* askedIn(home.requests, 0)).toStrictEqual(parts);
        expect((yield* sentMessage(window)).images).toHaveLength(1);
        expect(yield* promise(() => window.page.getByLabel("User", { exact: true }).count())).toBe(
          1,
        );
        expect(yield* unsent).toStrictEqual([]);

        const folder = `${home.home}/data/@usepico/images/${s1}`;
        yield* promise(() => Bun.$`rm ${folder}/${{ raw: "*" }}`.quiet());
        yield* promise(() => window.page.reload());
        const line = "The image could not be loaded: the image file is missing or damaged";
        const shown = window.page.getByLabel("User", { exact: true }).getByText(line);
        yield* promise(() => shown.waitFor({ timeout: 10_000 }));
        expect((yield* boxOf(shown)).width).toBeGreaterThan(200);
        yield* promise(() => fieldOf(window).fill("and now?"));
        yield* promise(() => fieldOf(window).press("Enter"));
        yield* requested(home.requests, 2);
        expect(yield* jsonOf(home.requests[1]?.body)).toContain(
          "[Image not sent: the image file is missing or damaged.]",
        );

        yield* again.stop;
        const file = `${home.home}/user/pico.toml`;
        const off = '[plugins."@usepico/images-ui"]\nenabled = false\n';
        yield* writeFile(file, `${yield* readFile(file)}${off}`);
        yield* startDaemon(home);
        const unavailable = window.page.getByText("The image is not available", { exact: true });
        yield* promise(() => unavailable.waitFor({ timeout: 10_000 }));
        expect((yield* boxOf(unavailable)).width).toBeGreaterThan(100);
      }).pipe(Effect.scoped),
    180_000,
  );
});
