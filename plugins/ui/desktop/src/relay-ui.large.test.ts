import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { seedSettings } from "@usepico/settings/testing";
import { readFile, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

const phones = "Phones";

// Nothing listens there: pico/relay makes a link without its relay.
const relayOn = `
[plugins."@usepico/relay"]
enabled = true
`;
const relayAddress = "ws://127.0.0.1:9";

// The links pico/relay answered the window and how often the window asked for one.
const offersOf = ({ page }: Window) =>
  Effect.sync(() => {
    const offers = { asked: 0, links: new Array<string>() };
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        if (String(payload).includes('"pico/devices/offer"')) offers.asked += 1;
      });
      socket.on("framereceived", ({ payload }) => {
        offers.links.push(...(String(payload).match(/usepico:\/\/pair\?offer=[\w-]+/gu) ?? []));
      });
    });
    return offers;
  });

// Off CI the clipboard is that of the person at this computer, so the window writes to a stand-in.
const usesClipboard = process.env["CI"] !== undefined;

const standIn = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      navigator.clipboard.writeText = (text) => {
        Object.assign(globalThis, { copied: text });
        return Promise.resolve();
      };
    }),
  );

const copiedIn = ({ app, page }: Window) =>
  promise(() =>
    usesClipboard
      ? app.evaluate(({ clipboard }) => clipboard.readText())
      : page.evaluate(() => (globalThis as unknown as { readonly copied: string }).copied),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the page of pico/relay-ui in the desktop window", (it) => {
  it.effect(
    "is offered in the + menu while pico/relay is off, offers a code without a reload once pico restarts with a relay, copies its link, drops it when pico restarts again, and asks for none when the window reloads",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const first = yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        const offers = yield* offersOf(window);
        yield* promise(() => page.reload());
        if (!usesClipboard) yield* standIn(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, phones);
        yield* promise(() => page.locator("pre", { hasText: "@usepico/relay" }).waitFor());

        yield* first.stop;
        const toml = `${home.home}/user/pico.toml`;
        yield* writeFile(toml, `${yield* readFile(toml)}${relayOn}`);
        yield* seedSettings(`${home.home}/data/@usepico/settings`, {
          "pico/relay/url": relayAddress,
        });
        const second = yield* startDaemon(home);
        const newCode = page.getByRole("button", { name: "New code" });
        const code = page.getByRole("img", { name: "Pairing QR code" });
        yield* promise(() => newCode.waitFor());
        expect(offers.asked).toBe(0);
        yield* promise(() => newCode.click());
        yield* promise(() => code.waitFor());
        yield* promise(() => page.getByRole("button", { name: "Copy link" }).click());
        yield* promise(() => page.getByText("Copied", { exact: true }).waitFor());
        expect(offers).toStrictEqual({ asked: 1, links: [yield* copiedIn(window)] });

        yield* second.stop;
        yield* startDaemon(home);
        yield* promise(() => page.getByText("pico may have restarted").waitFor());
        expect(yield* promise(() => code.count())).toBe(0);

        yield* promise(() => page.reload());
        yield* promise(() => newCode.waitFor());
        expect(offers.asked).toBe(1);
      }).pipe(Effect.scoped),
    120_000,
  );
});
