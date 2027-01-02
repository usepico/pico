import {
  chmod,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { property, withRerunHint } from "@usepico/kernel/testing";
import { apply, commands } from "../../../test/host-commands.ts";
import { emptyList, type HostList, withHome } from "@usepico/ui-desktop/host-list";
import { readHosts, writeHosts } from "@usepico/ui-desktop/host-store";

const dirs: Array<string> = [];
const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), "desktop-hosts-"));
  dirs.push(dir);
  return dir;
};
afterEach(async () => {
  for (const dir of dirs.splice(0)) {
    await chmod(dir, 0o755).catch(() => {});
    await rm(dir, { recursive: true, force: true });
  }
});

const list: HostList = {
  current: "persist:home-a",
  hosts: [
    {
      key: "persist:home-a",
      hostId: null,
      name: "Harbor",
      routes: [{ _tag: "Local", home: "/Users/ada/.pico-next" }],
    },
  ],
};

describe("the file of hosts", () => {
  it("is missing before the first save, and reads back what was saved as readable JSON", async () => {
    const path = join(await tempDir(), "hosts.json");
    expect(await readHosts(path)).toEqual({ _tag: "Missing" });
    expect(await writeHosts(path, list)).toEqual({ _tag: "Saved" });
    expect(await readHosts(path)).toEqual({ _tag: "Read", list });
    expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
      current: "persist:home-a",
      hosts: [
        {
          key: "persist:home-a",
          hostId: null,
          name: "Harbor",
          routes: [{ _tag: "Local", home: "/Users/ada/.pico-next" }],
        },
      ],
    });
    expect(await readdir(join(path, ".."))).toEqual(["hosts.json"]);
  });

  it.each([
    ["is not JSON", "{"],
    ["is not a list", "[]"],
    ["names a key twice", JSON.stringify({ current: null, hosts: [...list.hosts, ...list.hosts] })],
    ["has a current host that is not in it", JSON.stringify({ current: "x", hosts: list.hosts })],
    [
      "has a host with no route",
      JSON.stringify({ current: null, hosts: [{ ...list.hosts[0], routes: [] }] }),
    ],
    [
      "has an id that is not 64 hex digits",
      JSON.stringify({ current: null, hosts: [{ ...list.hosts[0], hostId: "abc" }] }),
    ],
  ])("is damaged when it %s", async (_title, text) => {
    const path = join(await tempDir(), "hosts.json");
    await writeFile(path, text);
    expect(await readHosts(path)).toEqual({ _tag: "Damaged", reason: "the file is damaged" });
  });

  it("is damaged, with the reason, when it cannot be read", async () => {
    const dir = await tempDir();
    const path = join(dir, "hosts.json");
    await writeFile(path, JSON.stringify(list));
    await chmod(path, 0o000);
    expect(await readHosts(path)).toEqual({ _tag: "Damaged", reason: "permission denied" });
  });

  it("is not written when the file is read-only, and its bytes stay", async () => {
    const path = join(await tempDir(), "hosts.json");
    await writeFile(path, JSON.stringify(list));
    await chmod(path, 0o444);
    expect(await writeHosts(path, emptyList)).toEqual({
      _tag: "Failed",
      reason: "permission denied",
    });
    expect(await readFile(path, "utf8")).toBe(JSON.stringify(list));
    expect(await readdir(join(path, ".."))).toEqual(["hosts.json"]);
  });

  it("fails with the reason when its folder cannot be written", async () => {
    const dir = await tempDir();
    await chmod(dir, 0o555);
    expect(await writeHosts(join(dir, "hosts.json"), list)).toEqual({
      _tag: "Failed",
      reason: "permission denied",
    });
  });

  it("is written through a symlink to its target, and the link stays", async () => {
    const dir = await tempDir();
    const target = join(dir, "elsewhere.json");
    const path = join(dir, "hosts.json");
    await writeFile(target, JSON.stringify(emptyList));
    await symlink(target, path);
    expect(await writeHosts(path, list)).toEqual({ _tag: "Saved" });
    expect(await readlink(path)).toBe(target);
    expect(await readHosts(target)).toEqual({ _tag: "Read", list });
  });

  it("is written beside a dangling symlink's target, and the link stays", async () => {
    const dir = await tempDir();
    const target = join(dir, "later.json");
    const path = join(dir, "hosts.json");
    await symlink(target, path);
    expect(await writeHosts(path, list)).toEqual({ _tag: "Saved" });
    expect(await readlink(path)).toBe(target);
    expect(await readHosts(path)).toEqual({ _tag: "Read", list });
  });

  it("makes its folder when it is not there", async () => {
    const path = join(await tempDir(), "userData", "hosts.json");
    expect(
      await writeHosts(path, withHome(emptyList, { key: "k", home: "/h", name: "Harbor" })),
    ).toEqual({ _tag: "Saved" });
  });
});

describe("the file of hosts, written and read back", () => {
  it.effect.prop(
    "holds the list after each operation of any sequence, with no file left beside it",
    [commands],
    withRerunHint(([played]) =>
      Effect.promise(async () => {
        const dir = await tempDir();
        const path = join(dir, "hosts.json");
        let now = emptyList;
        for (const command of played) {
          now = apply(now, command);
          expect(await writeHosts(path, now)).toEqual({ _tag: "Saved" });
          expect(await readHosts(path)).toEqual({ _tag: "Read", list: now });
        }
        expect(await readdir(dir)).toEqual(played.length === 0 ? [] : ["hosts.json"]);
        return true;
      }),
    ),
    property({ runs: 40, dailyRuns: 500, size: 30 }),
  );
});
