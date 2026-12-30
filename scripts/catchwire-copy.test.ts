import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Schema from "effect/Schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const Config = Schema.Struct({
  copy: Schema.Struct({ open: Schema.Array(Schema.String), close: Schema.Array(Schema.String) }),
});
const { copy } = Schema.decodeUnknownSync(Config)(
  Bun.TOML.parse(readFileSync(join(import.meta.dirname, "..", "catchwire.toml"), "utf8")),
);

let root = "";
const repo = () => join(root, "repo");
const targets = () => join(root, "tmp", `catchwire-targets-${process.getuid?.()}`);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "catchwire-copy-")));
  for (const dir of ["tmp", "repo/target/debug", "repo/target/catchwire"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  writeFileSync(join(root, "repo/target/debug/warm"), "");
  writeFileSync(join(root, "repo/target/catchwire/old"), "");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const run = (command: ReadonlyArray<string>, name: string) => {
  const result = Bun.spawnSync(
    command.map((arg) => arg.replaceAll("{name}", name)),
    {
      cwd: repo(),
      env: {
        ...process.env,
        TMPDIR: join(root, "tmp"),
      },
    },
  );
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

const copyOf = (name: string) => join(targets(), name);

describe("catchwire.toml [copy]", () => {
  it("opens a copy of the folder without the working tree's target/catchwire", () => {
    writeFileSync(join(repo(), "a.ts"), "a");
    symlinkSync("a.ts", join(repo(), "link.ts"));

    expect(run(copy.open, "catchwire-7-1")).toEqual({
      code: 0,
      stdout: `${copyOf("catchwire-7-1")}\n`,
      stderr: "",
    });
    expect(readdirSync(copyOf("catchwire-7-1")).toSorted()).toEqual(["a.ts", "link.ts", "target"]);
    expect(lstatSync(join(copyOf("catchwire-7-1"), "link.ts")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(copyOf("catchwire-7-1"), "target/debug/warm"))).toBe(true);
    expect(existsSync(join(copyOf("catchwire-7-1"), "target/catchwire"))).toBe(false);
    expect(existsSync(join(repo(), "target/catchwire/old"))).toBe(true);
  });

  it("opens a copy whose target is a symlink without writing through it", () => {
    const host = join(root, "host-target");
    mkdirSync(join(host, "catchwire"), { recursive: true });
    writeFileSync(join(host, "catchwire/user-data"), "");
    rmSync(join(repo(), "target"), { recursive: true });
    symlinkSync(host, join(repo(), "target"));

    expect(run(copy.open, "catchwire-7-1").code).toBe(0);
    expect(existsSync(join(host, "catchwire/user-data"))).toBe(true);
    expect(lstatSync(join(host, "catchwire")).isDirectory()).toBe(true);

    const built = join(copyOf("catchwire-7-1"), "target/catchwire/debug");
    mkdirSync(built, { recursive: true });
    writeFileSync(join(built, "build-output"), "");
    expect(existsSync(join(host, "catchwire/debug/build-output"))).toBe(false);
  });

  it("replaces a copy an earlier run left", () => {
    mkdirSync(targets(), { mode: 0o700 });
    mkdirSync(copyOf("catchwire-7-1"));
    writeFileSync(join(copyOf("catchwire-7-1"), "stale"), "");

    expect(run(copy.open, "catchwire-7-1").code).toBe(0);
    expect(existsSync(join(copyOf("catchwire-7-1"), "stale"))).toBe(false);
  });

  it("opens a copy that edits do not reach the working tree through", () => {
    writeFileSync(join(repo(), "a.ts"), "a");

    expect(run(copy.open, "catchwire-7-1").code).toBe(0);
    writeFileSync(join(copyOf("catchwire-7-1"), "a.ts"), "mutated");
    expect(readFileSync(join(repo(), "a.ts"), "utf8")).toBe("a");
  });

  it("closes one copy and leaves the others", () => {
    run(copy.open, "catchwire-7-1");
    run(copy.open, "catchwire-7-2");

    expect(run(copy.close, "catchwire-7-1")).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(readdirSync(targets())).toEqual(["catchwire-7-2"]);
  });

  it("closes a copy that is already gone, and one that was never opened", () => {
    run(copy.open, "catchwire-7-1");
    rmSync(copyOf("catchwire-7-1"), { recursive: true });

    expect(run(copy.close, "catchwire-7-1")).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(run(copy.close, "catchwire-8-1")).toEqual({ code: 0, stdout: "", stderr: "" });
  });

  it("fails a close that cannot remove the copy", () => {
    run(copy.open, "catchwire-7-1");
    writeFileSync(join(copyOf("catchwire-7-1"), "build"), "");
    chmodSync(copyOf("catchwire-7-1"), 0o500);

    try {
      const closed = run(copy.close, "catchwire-7-1");
      expect(closed.code).not.toBe(0);
      expect(closed.stderr).toContain("Permission denied");
    } finally {
      chmodSync(copyOf("catchwire-7-1"), 0o700);
    }
  });

  it("refuses to open a copy when other users can reach the target directories", () => {
    mkdirSync(targets());
    chmodSync(targets(), 0o755);

    expect(run(copy.open, "catchwire-7-1")).toMatchObject({
      code: 1,
      stdout: "",
      stderr: `bad ownership or modes for directory ${targets()}: it must be a directory only this user can use\n`,
    });
    expect(readdirSync(targets())).toEqual([]);
  });
});
