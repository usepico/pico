import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { expect, it } from "vitest";
import { decode } from "../test/shots/png.ts";

const repo = `${import.meta.dirname}/../../../..`;

it("takes only the named plugin's pictures from the real app, at twice the size", () => {
  const out = mkdtempSync(`${tmpdir()}/readme-shots-`);
  try {
    const run = spawnSync(
      "bun",
      ["plugins/ui/desktop/test/shots/cli.ts", "ask", "--check", "--out", out],
      { cwd: repo, encoding: "utf8", timeout: 170_000 },
    );
    expect(run.stdout.split("\n").filter((line) => line.includes("/docs/"))).toHaveLength(1);
    const taken = decode(new Uint8Array(readFileSync(`${out}/plugins/ask/docs/card.png`)));
    expect(taken.width).toBe(1128);
    expect(() => readFileSync(`${out}/plugins/composer-ui/docs/parts.png`)).toThrow();
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}, 180_000);
