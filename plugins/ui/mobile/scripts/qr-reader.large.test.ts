import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as Schema from "effect/Schema";
import { OfferLink } from "@usepico/devices/api";
import { ServerId } from "@usepico/relay-channel";

const mobile = join(import.meta.dirname, "..");

const ran = async (...command: ReadonlyArray<string>) => {
  const child = Bun.spawn([...command], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout, stderr };
};

// QRReader.swift is what ScannerViewController.swift asks for the text of each camera frame.
describe.skipIf(process.platform !== "darwin")("the scanner's reader of QR codes", () => {
  let dir = "";
  const qr = () => join(dir, "qr");
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "qr-reader-"));
    const { code, stderr } = await ran(
      "swiftc",
      join(mobile, "ios/App/App/QRReader.swift"),
      join(mobile, "test/qr/main.swift"),
      "-o",
      qr(),
    );
    if (code !== 0) throw new Error(stderr);
  }, 120_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));

  const link = Schema.encodeSync(OfferLink)({
    hostKey: crypto.getRandomValues(new Uint8Array(32)),
    secret: "s".repeat(43),
    routes: [
      { _tag: "Relay", relay: "wss://relay.example", serverId: ServerId.make("i".repeat(43)) },
    ],
  });

  it("answers the text of the code in a picture, a pairing link or any other, and none for a picture without a code", async () => {
    const picture = join(dir, "code.png");
    for (const text of [link, "WIFI:S:cafe;P:secret;;"]) {
      expect((await ran(qr(), "draw", text, picture)).stderr).toBe("");
      expect((await ran(qr(), "read", picture)).stdout).toBe(`${text}\n`);
    }
    const icon = join(mobile, "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png");
    expect((await ran(qr(), "read", icon)).code).toBe(1);
  }, 60_000);
});
