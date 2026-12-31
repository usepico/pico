import { expect, it } from "vitest";
import { decode } from "../test/shots/png.ts";

const repo = `${import.meta.dirname}/../../../..`;

it("takes only the named plugin's pictures from the real app, at twice the size", async () => {
  const out = `${process.env["TMPDIR"] ?? "/tmp"}/readme-shots-${process.pid}`;
  try {
    const run = Bun.spawnSync(
      ["bun", "plugins/ui/desktop/test/shots/cli.ts", "ask", "--check", "--out", out],
      { cwd: repo },
    );
    const lines = run.stdout.toString().split("\n");
    expect(lines.filter((line) => line.includes("/docs/"))).toHaveLength(1);
    const taken = decode(await Bun.file(`${out}/plugins/ask/docs/card.png`).bytes());
    expect(taken.width).toBe(1128);
    expect(await Bun.file(`${out}/plugins/composer-ui/docs/parts.png`).exists()).toBe(false);
  } finally {
    Bun.spawnSync(["rm", "-rf", out]);
  }
}, 180_000);
