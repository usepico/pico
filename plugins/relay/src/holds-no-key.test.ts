// @effect-diagnostics nodeBuiltinImport:off
import { expect, it } from "@effect/vitest";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

it("holds neither the host's secret key nor anything of the channel, which pico/devices owns", () => {
  const dir = fileURLToPath(new URL(".", import.meta.url));
  const files = readdirSync(dir).filter(
    (name) => name.endsWith(".ts") && !name.endsWith(".test.ts"),
  );
  expect(files.length).toBeGreaterThan(0);
  for (const name of files)
    expect(readFileSync(`${dir}${name}`, "utf8"), name).not.toMatch(
      /secretKey|device-channel|noise/iu,
    );
});
