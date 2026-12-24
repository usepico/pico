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

// Stands in for ovnfs: `new` copies the folder it runs in into the mount, and `rm` fails with
// ovnfs's not_found error for a checkout it does not have, or with $OVNFS_RM_ERROR when set.
const ovnfs = `#!/bin/sh
set -eu
case "$1" in
  new)
    cp -R . "$OVNFS_MOUNT/$3"
    printf '%s\\n' "warning: forked it" >&2
    printf '%s\\n' "$OVNFS_MOUNT/$3"
    ;;
  rm)
    if [ -n "\${OVNFS_RM_ERROR:-}" ]; then printf '%s\\n' "$OVNFS_RM_ERROR" >&2; exit 1; fi
    if [ ! -d "$OVNFS_MOUNT/$3" ]; then printf '%s\\n' "not_found: no checkout $3" >&2; exit 1; fi
    rm -rf "$OVNFS_MOUNT/$3"
    ;;
esac
`;

let root = "";
const repo = () => join(root, "repo");
const mount = () => join(root, "mount");
const targets = () => join(root, "tmp", `catchwire-targets-${process.getuid?.()}`);

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "catchwire-copy-")));
  for (const dir of ["bin", "mount", "tmp", "repo/target/debug", "repo/target/catchwire"]) {
    mkdirSync(join(root, dir), { recursive: true });
  }
  writeFileSync(join(root, "repo/target/debug/warm"), "");
  writeFileSync(join(root, "repo/target/catchwire/old"), "");
  writeFileSync(join(root, "bin/ovnfs"), ovnfs, { mode: 0o755 });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const run = (command: ReadonlyArray<string>, name: string, env: Record<string, string> = {}) => {
  const result = Bun.spawnSync(
    command.map((arg) => arg.replaceAll("{name}", name)),
    {
      cwd: repo(),
      env: {
        ...process.env,
        PATH: `${join(root, "bin")}:${process.env.PATH}`,
        TMPDIR: join(root, "tmp"),
        OVNFS_MOUNT: mount(),
        ...env,
      },
    },
  );
  return {
    code: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
};

describe("catchwire.toml [copy]", () => {
  it("opens an ovnfs checkout whose target/catchwire is an empty directory of its own outside the mount", () => {
    mkdirSync(join(targets(), "catchwire-7-2"), { recursive: true, mode: 0o700 });
    writeFileSync(join(targets(), "catchwire-7-2/stale"), "");

    const opened = run(copy.open, "catchwire-7-1");
    expect(opened).toMatchObject({ code: 0, stdout: `${join(mount(), "catchwire-7-1")}\n` });
    const checkout = join(mount(), "catchwire-7-1");
    expect(lstatSync(join(checkout, "target/catchwire")).isSymbolicLink()).toBe(true);
    expect(realpathSync(join(checkout, "target/catchwire"))).toBe(join(targets(), "catchwire-7-1"));
    expect(readdirSync(join(targets(), "catchwire-7-1"))).toEqual([]);
    expect(existsSync(join(checkout, "target/debug/warm"))).toBe(true);

    expect(run(copy.open, "catchwire-7-2").code).toBe(0);
    expect(realpathSync(join(mount(), "catchwire-7-2/target/catchwire"))).toBe(
      join(targets(), "catchwire-7-2"),
    );
    expect(readdirSync(join(targets(), "catchwire-7-2"))).toEqual([]);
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
    expect(realpathSync(join(mount(), "catchwire-7-1/target/catchwire"))).toBe(
      join(targets(), "catchwire-7-1"),
    );
  });

  it("closes the checkout and its target directory", () => {
    run(copy.open, "catchwire-7-1");
    run(copy.open, "catchwire-7-2");

    expect(run(copy.close, "catchwire-7-1")).toMatchObject({ code: 0, stderr: "" });
    expect(existsSync(join(mount(), "catchwire-7-1"))).toBe(false);
    expect(existsSync(join(targets(), "catchwire-7-1"))).toBe(false);
    expect(existsSync(join(targets(), "catchwire-7-2"))).toBe(true);
  });

  it("closes a copy whose checkout is already gone, and one that was never opened", () => {
    run(copy.open, "catchwire-7-1");
    rmSync(join(mount(), "catchwire-7-1"), { recursive: true });

    expect(run(copy.close, "catchwire-7-1")).toMatchObject({ code: 0, stderr: "" });
    expect(existsSync(join(targets(), "catchwire-7-1"))).toBe(false);
    expect(run(copy.close, "catchwire-8-1")).toMatchObject({ code: 0, stderr: "" });
  });

  it("fails a close that cannot remove the checkout, and still removes its target directory", () => {
    run(copy.open, "catchwire-7-1");

    expect(
      run(copy.close, "catchwire-7-1", {
        OVNFS_RM_ERROR: "busy: checkout catchwire-7-1 is in use",
      }),
    ).toMatchObject({ code: 1, stderr: "busy: checkout catchwire-7-1 is in use\n" });
    expect(existsSync(join(targets(), "catchwire-7-1"))).toBe(false);
  });

  it("fails a close that cannot remove its target directory, and keeps the checkout", () => {
    run(copy.open, "catchwire-7-1");
    writeFileSync(join(targets(), "catchwire-7-1/build"), "");
    chmodSync(join(targets(), "catchwire-7-1"), 0o500);

    try {
      const closed = run(copy.close, "catchwire-7-1");
      expect(closed.code).not.toBe(0);
      expect(closed.stderr).toContain("Permission denied");
      expect(existsSync(join(mount(), "catchwire-7-1"))).toBe(true);
    } finally {
      chmodSync(join(targets(), "catchwire-7-1"), 0o700);
    }
  });

  it("without ovnfs, opens a copy of the folder with cp in place of one an earlier run left, and closes it alone", () => {
    const noOvnfs = { PATH: "/usr/bin:/bin" };
    const copyOf = (name: string) => join(targets(), `${name}-repo`);
    writeFileSync(join(repo(), "a.ts"), "a");
    symlinkSync("a.ts", join(repo(), "link.ts"));
    mkdirSync(copyOf("catchwire-7-1"), { recursive: true });
    chmodSync(targets(), 0o700);
    writeFileSync(join(copyOf("catchwire-7-1"), "stale"), "");

    expect(run(copy.open, "catchwire-7-1", noOvnfs)).toEqual({
      code: 0,
      stdout: `${copyOf("catchwire-7-1")}\n`,
      stderr: "",
    });
    expect(run(copy.open, "catchwire-7-2", noOvnfs).code).toBe(0);
    expect(readdirSync(copyOf("catchwire-7-1")).toSorted()).toEqual(["a.ts", "link.ts", "target"]);
    expect(lstatSync(join(copyOf("catchwire-7-1"), "link.ts")).isSymbolicLink()).toBe(true);
    expect(realpathSync(join(copyOf("catchwire-7-1"), "target/catchwire"))).toBe(
      join(targets(), "catchwire-7-1"),
    );
    writeFileSync(join(copyOf("catchwire-7-1"), "a.ts"), "mutated");
    expect(readFileSync(join(repo(), "a.ts"), "utf8")).toBe("a");

    expect(run(copy.close, "catchwire-7-1", noOvnfs)).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(readdirSync(targets()).toSorted()).toEqual(["catchwire-7-2", "catchwire-7-2-repo"]);
    expect(run(copy.close, "catchwire-7-1", noOvnfs).code).toBe(0);
  });

  it("refuses to open a copy when other users can reach the target directories", () => {
    mkdirSync(targets());
    chmodSync(targets(), 0o755);

    expect(run(copy.open, "catchwire-7-1")).toMatchObject({
      code: 1,
      stdout: "",
      stderr: `bad ownership or modes for directory ${targets()}: it must be a directory only this user can use\n`,
    });
    expect(existsSync(join(mount(), "catchwire-7-1"))).toBe(false);
  });
});
