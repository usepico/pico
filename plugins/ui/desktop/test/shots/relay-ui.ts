import * as Effect from "effect/Effect";
import type { Page } from "playwright";
import type { PluginShots } from "./define.ts";
import { openTab } from "./open.ts";

const now = Date.UTC(2030, 0, 15, 12, 0, 0);
const link = "usepico://pair?offer=EXAMPLE-LINK-NOT-A-REAL-CODE";
const phones = [
  { id: "01JKX5Z8Q3M7N2P4R6T8V0W1A1", name: "Ana's phone", pairedAt: now - 2 * 86_400_000 },
  { id: "01JKX5Z8Q3M7N2P4R6T8V0W1B2", name: "Ben's tablet", pairedAt: now - 3_600_000 },
].map((phone) => ({ ...phone, lastSeenAt: phone.pairedAt }));

// The page asks the daemon for a link and for the paired phones over a web socket, in frames of JSON lines. The
// daemon's link is a real secret, so the request for it is answered here and never reaches the daemon, and the
// list of phones is made up.
const madeUp = async (page: Page) => {
  const served = { answered: 0 };
  await page.routeWebSocket(/.*/, (socket) => {
    const server = socket.connectToServer();
    const watching = new Set<number>();
    socket.onMessage((data) => {
      const forwarded: Array<string> = [];
      for (const line of String(data).split("\n")) {
        if (line === "") continue;
        const message = JSON.parse(line) as { id?: number; payload?: { action?: string } };
        const action = message.payload?.action;
        if (action === "pico/devices/offer") {
          served.answered += 1;
          socket.send(
            `${JSON.stringify({
              _tag: "Exit",
              requestId: message.id,
              exit: {
                _tag: "Success",
                value: {
                  _tag: "Success",
                  output: { link, expiresAt: now + 9 * 60_000, hostName: "Demo" },
                },
              },
            })}\n`,
          );
          continue;
        }
        if (action === "pico/devices/watch" && message.id !== undefined) watching.add(message.id);
        forwarded.push(line);
      }
      if (forwarded.length > 0) server.send(`${forwarded.join("\n")}\n`);
    });
    server.onMessage((data) => {
      const lines = String(data)
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => {
          const message = JSON.parse(line) as {
            requestId?: number;
            values?: Array<{ _tag: string; value?: unknown }>;
          };
          if (message.requestId !== undefined && watching.has(message.requestId))
            for (const value of message.values ?? [])
              if (value._tag === "Item") value.value = phones;
          return JSON.stringify(message);
        });
      socket.send(`${lines.join("\n")}\n`);
    });
  });
  return served;
};

export const relayUi: PluginShots = {
  plugin: "relay-ui",
  home: "own",
  size: { width: 900, height: 540 },
  toml: '[plugins."@usepico/relay"]\nenabled = true\n',
  prepare: (scene) =>
    Effect.andThen(
      scene.call("pico/settings/save", {
        set: { "pico/relay/url": "ws://127.0.0.1:9" },
        reset: [],
      }),
      scene.clock(now),
    ),
  shots: [
    {
      name: "phones",
      act: async (page) => {
        const served = await madeUp(page);
        await page.addInitScript(() => {
          navigator.clipboard.writeText = (text) => {
            Object.assign(globalThis, { copied: text });
            return Promise.resolve();
          };
        });
        await page.reload();
        await openTab(page, "Phones");
        await page.getByRole("button", { name: "New code" }).click();
        await page.getByRole("img", { name: "Pairing QR code" }).waitFor();
        await page.getByRole("button", { name: "Copy link" }).click();
        await page.getByText("Copied", { exact: true }).waitFor();
        const copied = await page.evaluate(() => (globalThis as { copied?: string }).copied);
        if (copied !== link || served.answered !== 1)
          throw new Error("the page shows a link that is not the made-up one");
      },
      wait: 'li:has-text("Ben\'s tablet")',
      withoutScrollbars: true,
      shoot: ["body"],
    },
  ],
};
