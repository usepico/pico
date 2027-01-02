import { describe, expect, it } from "vitest";
import { type FakeRelease, published, setup as setupFakeGh } from "../test/release-fake-gh.ts";

const setup = (releases: Record<string, FakeRelease>) => {
  const { state, calls, run } = setupFakeGh("pointer.ts", releases);
  return { state, calls, pointer: run };
};

const notes =
  "An installed pico reads version.json from this release to learn which version to update to: `https://github.com/usepico/pico/releases/download/update/version.json`. The release holds nothing else.";

const pointing = (version: string, overrides: Partial<FakeRelease> = {}): FakeRelease => ({
  isDraft: false,
  name: "Update pointer",
  body: notes,
  assets: { "version.json": JSON.stringify({ version }) },
  ...overrides,
});

describe("pointer.ts", () => {
  it("creates the release update with version.json naming the newest version, and nothing else in it", () => {
    const { state, pointer } = setup({
      "2026.1230.9": published("2026.1230.9"),
      "2026.1230.10": published("2026.1230.10"),
    });
    const run = pointer(["2026.1230.9", "2026.1230.10", "nightly", "update"]);
    expect(run.code).toBe(0);
    expect(state().update).toEqual(pointing("2026.1230.10"));
  });

  it("never touches nightly, whose installers stay where they are", () => {
    const nightly: FakeRelease = {
      isDraft: false,
      name: "Nightly",
      body: "",
      assets: { "install.sh": "old" },
    };
    const { state, calls, pointer } = setup({ "2026.1230.1": published("2026.1230.1"), nightly });
    expect(pointer(["2026.1230.1", "nightly"]).code).toBe(0);
    expect(state().nightly).toEqual(nightly);
    expect(calls().every((call) => call.includes(" update "))).toBe(true);
  });

  it("moves the pointer to a newer version, and a second run changes nothing", () => {
    const { state, calls, pointer } = setup({
      "2026.1230.0": published("2026.1230.0"),
      "2026.1230.1": published("2026.1230.1"),
      update: pointing("2026.1230.0"),
    });
    const tags = ["2026.1230.0", "2026.1230.1", "update"];
    expect(pointer(tags).code).toBe(0);
    expect(state().update?.assets).toEqual({ "version.json": '{"version":"2026.1230.1"}' });
    const before = JSON.stringify(state());
    const writes = calls().length;
    expect(pointer(tags).code).toBe(0);
    expect(JSON.stringify(state())).toBe(before);
    expect(calls().length).toBe(writes);
  });

  it("puts the pointer back when a run stopped after it deleted the old one", () => {
    const { state, pointer } = setup({
      "2026.1230.0": published("2026.1230.0"),
      "2026.1230.1": published("2026.1230.1"),
      update: pointing("2026.1230.0"),
    });
    const tags = ["2026.1230.0", "2026.1230.1"];
    expect(pointer(tags, { STOP_AFTER_DELETE: "1" }).code).toBe(1);
    expect(state().update?.assets).toEqual({});
    expect(pointer(tags).code).toBe(0);
    expect(state().update?.assets).toEqual({ "version.json": '{"version":"2026.1230.1"}' });
  });

  it("repairs a pointer that holds no version", () => {
    const { state, pointer } = setup({
      "2026.1230.1": published("2026.1230.1"),
      update: pointing("2026.1230.1", { assets: { "version.json": "not json" } }),
    });
    expect(pointer(["2026.1230.1"]).code).toBe(0);
    expect(state().update?.assets).toEqual({ "version.json": '{"version":"2026.1230.1"}' });
  });

  it("never moves the pointer to an older version than the one it names", () => {
    const { state, calls, pointer } = setup({
      "2026.1230.1": published("2026.1230.1"),
      update: pointing("2026.1231.0"),
    });
    const run = pointer(["2026.1230.1"]);
    expect(run.code).toBe(0);
    expect(state().update?.assets).toEqual({ "version.json": '{"version":"2026.1231.0"}' });
    expect(calls()).toEqual([]);
  });

  it("compares versions by their numbers, so that .10 is newer than .9", () => {
    const { state, pointer } = setup({
      "2026.1230.10": published("2026.1230.10"),
      update: pointing("2026.1230.9"),
    });
    expect(pointer(["2026.1230.10"]).code).toBe(0);
    expect(state().update?.assets).toEqual({ "version.json": '{"version":"2026.1230.10"}' });
  });

  it("completes and publishes an update release that an earlier run left as a draft", () => {
    const { state, pointer } = setup({
      "2026.1230.1": published("2026.1230.1"),
      update: pointing("2026.1230.1", { isDraft: true, body: "" }),
    });
    expect(pointer(["2026.1230.1"]).code).toBe(0);
    expect(state().update).toEqual(pointing("2026.1230.1"));
  });

  it("leaves the pointer where it is when the newest version lacks a file of one platform", () => {
    for (const missing of [
      "pico-2026.1230.1-windows-x64.blob",
      "pico-2026.1230.1-darwin-arm64.index.json.gz",
      "install.ps1",
    ]) {
      const newest = published("2026.1230.1");
      delete newest.assets[missing];
      const { state, calls, pointer } = setup({
        "2026.1230.0": published("2026.1230.0"),
        "2026.1230.1": newest,
        update: pointing("2026.1230.0"),
      });
      const run = pointer(["2026.1230.0", "2026.1230.1", "update"]);
      expect(run.code).toBe(1);
      expect(run.err).toContain("2026.1230.1 is not fully published");
      expect(state().update).toEqual(pointing("2026.1230.0"));
      expect(calls()).toEqual([]);
    }
  });
});
