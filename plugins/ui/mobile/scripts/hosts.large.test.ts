import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const mobile = join(import.meta.dirname, "..");

const ran = async (...command: ReadonlyArray<string>) => {
  const child = Bun.spawn([...command], { stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code: await child.exited, stdout, stderr };
};

// ios/App/App/HostList.swift keeps the hosts, and PageStore.swift and HostList.swift say what a host's page may do. Each call
// of the store program is one start of the app on the same directory.
describe.skipIf(process.platform !== "darwin")("the hosts the phone keeps", () => {
  let dir = "";
  let root = "";
  let nth = 0;
  const program = () => join(dir, "store");
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "hosts-store-"));
    const app = join(mobile, "ios/App/App");
    const { code, stderr } = await ran(
      "swiftc",
      join(app, "PageStore.swift"),
      join(app, "HostList.swift"),
      join(app, "HostAsks.swift"),
      join(app, "Swipe.swift"),
      join(mobile, "test/store/main.swift"),
      "-o",
      program(),
    );
    if (code !== 0) throw new Error(stderr);
  }, 120_000);
  afterAll(() => rm(dir, { recursive: true, force: true }));
  beforeEach(async () => {
    root = join(dir, `pages-${++nth}`);
    await mkdir(root);
  });

  const written = async (name: string, text: string) => {
    const file = join(dir, `file-${nth}-${name.replaceAll("/", "_")}`);
    await writeFile(file, text);
    return file;
  };

  describe("the status an older page reads", () => {
    it("still says that no pairing detour is open, since a page from before several hosts decodes no status without it", async () => {
      const { stdout } = await ran(program(), root, "status");
      expect((JSON.parse(stdout) as { status: { detour: boolean } }).status.detour).toBe(false);
    });
  });

  describe("the hosts the phone keeps", () => {
    interface Step {
      readonly op: string;
      readonly [key: string]: string | undefined;
    }
    interface HostsAnswer {
      readonly results: ReadonlyArray<{ readonly error?: string } | boolean | null>;
      readonly state: {
        readonly current: string | null;
        readonly hosts: ReadonlyArray<{
          hostId: string;
          hostName: string;
          name: string;
          pairing: string;
        }>;
        readonly unreadable?: string;
      };
      readonly kept: string | null;
    }
    const record = (id: string, hostName: string, token = "token") => ({
      _tag: "Paired",
      hostId: id,
      hostKey: "a".repeat(43),
      hostName,
      routes: [{ _tag: "Relay", relay: "wss://relay.example", serverId: "i".repeat(43) }],
      deviceId: "phone-1",
      token,
    });
    const paired = (id: string, hostName: string, token = "token") =>
      JSON.stringify(record(id, hostName, token));
    const add = (id: string, hostName: string, token?: string): Step => ({
      op: "add",
      pairing: paired(id, hostName, token),
    });
    const hosts = async (steps: ReadonlyArray<Step>, ...flags: ReadonlyArray<string>) => {
      const { stdout, stderr } = await ran(
        program(),
        "hosts",
        root,
        await written("script", JSON.stringify(steps)),
        ...flags,
      );
      if (stdout === "") throw new Error(stderr);
      return JSON.parse(stdout) as HostsAnswer;
    };
    const names = (answer: HostsAnswer) => answer.state.hosts.map(({ name }) => name);

    it("adds each pairing after the others and makes the new host current, and keeps the list across starts", async () => {
      await hosts([add("a", "Harbor")]);
      const second = await hosts([add("b", "gpu-box")]);
      expect(names(second)).toStrictEqual(["Harbor", "gpu-box"]);
      expect(second.state.current).toBe("b");
      expect(names(await hosts([]))).toStrictEqual(["Harbor", "gpu-box"]);
    });

    it("numbers the later of two hosts with one name, and keeps each name when the other goes", async () => {
      const three = await hosts([add("a", "gpu-box"), add("b", "gpu-box"), add("c", "GPU-box")]);
      expect(names(three)).toStrictEqual(["gpu-box", "gpu-box 2", "GPU-box 3"]);
      const without = await hosts([{ op: "remove", id: "a" }]);
      expect(names(without)).toStrictEqual(["gpu-box 2", "GPU-box 3"]);
      expect(without.state.hosts.map(({ hostName }) => hostName)).toStrictEqual([
        "gpu-box",
        "GPU-box",
      ]);
    });

    it("keeps the name and the place of a host that pairs again, and takes the new pairing", async () => {
      await hosts([add("a", "Harbor", "old"), add("b", "lab")]);
      await hosts([{ op: "rename", id: "a", name: "Mine" }]);
      const again = await hosts([add("a", "Harbor", "new")]);
      expect(names(again)).toStrictEqual(["Mine", "lab"]);
      expect(again.state.current).toBe("a");
      expect(again.state.hosts[0]?.pairing).toContain('"new"');
    });

    it("refuses a name another host has, however it is written, and an empty name brings back the host's own name", async () => {
      await hosts([add("a", "Harbor"), add("b", "gpu-box")]);
      const taken = await hosts([{ op: "rename", id: "b", name: "  harbor " }]);
      expect(taken.results).toStrictEqual([{ error: "You already have a host named harbor." }]);
      expect(names(taken)).toStrictEqual(["Harbor", "gpu-box"]);
      expect(names(await hosts([{ op: "rename", id: "b", name: "Trainer" }]))).toStrictEqual([
        "Harbor",
        "Trainer",
      ]);
      const again = await hosts([{ op: "rename", id: "b", name: "Trainer" }]);
      expect(again.results).toStrictEqual([null]);
      expect(names(again)).toStrictEqual(["Harbor", "Trainer"]);
      expect(names(await hosts([{ op: "rename", id: "b", name: " " }]))).toStrictEqual([
        "Harbor",
        "gpu-box",
      ]);
    });

    it("makes the first host current when the current one goes, and leaves none after the last", async () => {
      await hosts([add("a", "Harbor"), add("b", "gpu-box"), add("c", "lab")]);
      const gone = await hosts([{ op: "remove", id: "c" }]);
      expect(gone.state.current).toBe("a");
      const other = await hosts([
        { op: "show", id: "b" },
        { op: "remove", id: "a" },
      ]);
      expect(other.state.current).toBe("b");
      const none = await hosts([{ op: "remove", id: "b" }]);
      expect(none.state).toStrictEqual({ current: null, hosts: [] });
    });

    it("puts a removed host back in its place and as the current one again, as it was", async () => {
      await hosts([add("a", "Harbor"), add("b", "gpu-box"), add("c", "lab")]);
      const back = await hosts([{ op: "remove", id: "b" }, { op: "restore" }]);
      expect(names(back)).toStrictEqual(["Harbor", "gpu-box", "lab"]);
      expect(back.state.current).toBe("c");
      const current = await hosts([
        { op: "show", id: "a" },
        { op: "remove", id: "a" },
        { op: "restore" },
      ]);
      expect(names(current)).toStrictEqual(["Harbor", "gpu-box", "lab"]);
      expect(current.state.current).toBe("a");
    });

    it("does not put a host back over a pairing made since, and numbers its name when another host took it", async () => {
      await hosts([add("a", "Harbor"), add("b", "lab")]);
      const again = await hosts([
        { op: "remove", id: "b" },
        add("b", "lab", "newer"),
        { op: "restore" },
      ]);
      expect(again.results[2]).toBe(false);
      expect(again.state.hosts[1]?.pairing).toContain('"newer"');
      await rm(join(root, "list.json"));
      await hosts([add("a", "Harbor"), add("b", "lab")]);
      const taken = await hosts([{ op: "remove", id: "b" }, add("c", "lab"), { op: "restore" }]);
      expect(names(taken)).toStrictEqual(["Harbor", "lab 2", "lab"]);
    });

    it("says that pico no longer accepts a pairing only for the pairing the page started with", async () => {
      await hosts([add("a", "Harbor", "old"), add("b", "lab", "other")]);
      const unpaired = await hosts([{ op: "unpair", id: "a", token: "old" }]);
      expect(unpaired.state.hosts[0]?.pairing).toBe('{"_tag":"Unpaired","hostId":"a"}');
      expect(unpaired.state.hosts[1]?.pairing).toContain('"Paired"');
      expect(names(unpaired)).toStrictEqual(["Harbor", "lab"]);
      await hosts([add("b", "lab", "newer")]);
      const stale = await hosts([{ op: "unpair", id: "b", token: "other" }]);
      expect(stale.state.hosts[1]?.pairing).toContain('"newer"');
    });

    it("does not bring back a host that was removed when its page says it was unpaired", async () => {
      await hosts([add("a", "Harbor", "old")]);
      const removed = await hosts([
        { op: "remove", id: "a" },
        { op: "unpair", id: "a", token: "old" },
      ]);
      expect(removed.state).toStrictEqual({ current: null, hosts: [] });
    });

    it("refuses a pairing that is no pairing, and a host id that is more than one path component", async () => {
      const bad = await hosts([
        add("../escape", "Harbor"),
        add("a/b", "Harbor"),
        { op: "add", pairing: '{"_tag":"Unpaired","hostId":"a"}' },
        { op: "add", pairing: "{" },
        { op: "add", pairing: '{"_tag":"Paired","hostId":"a","hostName":"Harbor"}' },
      ]);
      expect(
        bad.results.every((result) => typeof result === "object" && result?.error !== undefined),
      ).toBe(true);
      expect(bad.state.hosts).toStrictEqual([]);
    });

    it("says so when the list cannot be read, changes nothing, and keeps what the keychain holds", async () => {
      const text = JSON.stringify({
        current: "a",
        hosts: [
          { hostId: "a", hostName: "Harbor", name: "Harbor", pairing: paired("a", "Harbor") },
        ],
      });
      await writeFile(join(root, "list.json"), text);
      const failed = await hosts(
        [add("b", "lab"), { op: "remove", id: "a" }],
        "--read-fails",
        "the keychain is locked",
      );
      expect(failed.state).toStrictEqual({ unreadable: "the keychain is locked" });
      expect(failed.results).toStrictEqual([
        { error: "the phone could not read its hosts: the keychain is locked" },
        { error: "the phone could not read its hosts: the keychain is locked" },
      ]);
      expect(failed.kept).toBe(text);
    });

    it("says that text that is no list, a list that names a host twice, a list whose current host is not in it, and a list with a host id that is a path are damaged, and starts over only when asked", async () => {
      const entry = (hostId: string, name: string) => ({
        hostId,
        hostName: name,
        name,
        pairing: "{}",
      });
      const damagedLists = [
        "{",
        JSON.stringify({ current: null, hosts: [entry("a", "x"), entry("a", "y")] }),
        JSON.stringify({ current: "z", hosts: [] }),
        JSON.stringify({ current: null, hosts: [entry("../x", "x")] }),
      ];
      for (const text of damagedLists) {
        await writeFile(join(root, "list.json"), text);
        const damaged = await hosts([add("b", "lab")]);
        expect(damaged.state).toStrictEqual({ unreadable: "it is damaged" });
        expect(damaged.kept).toBe(text);
        const over = await hosts([{ op: "startOver" }, add("b", "lab")]);
        expect(names(over)).toStrictEqual(["lab"]);
      }
    });

    // Each way a whole Paired record can be missing a field, have one of the wrong type, or have no route the app knows.
    const damagedPairings = (() => {
      const whole = record("a", "Harbor");
      const without = (field: keyof typeof whole) => {
        const { [field]: _, ...rest } = whole;
        return JSON.stringify(rest);
      };
      const wrong = (field: string, value: unknown) => JSON.stringify({ ...whole, [field]: value });
      return [
        ...(["hostKey", "hostName", "deviceId", "token", "routes"] as const).map(without),
        ...["hostKey", "hostName", "deviceId", "token"].map((field) => wrong(field, 7)),
        wrong("routes", []),
        wrong("routes", "wss://relay.example"),
        wrong("routes", [{ _tag: "Carrier", relay: "wss://relay.example", serverId: "i" }]),
        wrong("routes", [{ _tag: "Relay", serverId: "i" }]),
        wrong("hostKey", "a".repeat(42)),
        wrong("hostKey", "a".repeat(44)),
        wrong("hostKey", `${"a".repeat(42)}+`),
        ...[
          "http://relay.example",
          "ws://relay.example",
          "relay.example",
          "wss://",
          "wss://relay.example/path",
          "wss://relay.example?x=1",
          "wss://relay.example:99999",
        ].map((relay) => wrong("routes", [{ _tag: "Relay", relay, serverId: "i" }])),
        wrong("routes", [{ _tag: "Relay", relay: "wss://relay.example", serverId: "" }]),
        wrong("routes", [
          { _tag: "Relay", relay: "wss://relay.example", serverId: "i".repeat(65) },
        ]),
      ];
    })();

    it("says that a list is damaged when the pairing of one of its hosts is not a pairing or names another host", async () => {
      const listWith = (pairing: string) =>
        JSON.stringify({
          current: "a",
          hosts: [{ hostId: "a", hostName: "Harbor", name: "Harbor", pairing }],
        });
      for (const pairing of [
        "{",
        "{}",
        paired("b", "Harbor"),
        '{"_tag":"Unpaired","hostId":"b"}',
        '{"_tag":"Paired","hostId":"a"}',
        '{"_tag":"Mystery","hostId":"a"}',
        '{"_tag":"Unpaired","hostId":"a","token":"t"}',
        ...damagedPairings,
      ]) {
        const text = listWith(pairing);
        await writeFile(join(root, "list.json"), text);
        const damaged = await hosts([]);
        expect([pairing, damaged.state]).toStrictEqual([pairing, { unreadable: "it is damaged" }]);
        expect(damaged.kept).toBe(text);
      }
      await writeFile(join(root, "list.json"), listWith('{"_tag":"Unpaired","hostId":"a"}'));
      expect(names(await hosts([]))).toStrictEqual(["Harbor"]);
      for (const relay of [
        "ws://127.0.0.1:8787",
        "ws://localhost:8787",
        "wss://relay.example:443/",
      ]) {
        const routes = [{ _tag: "Relay", relay, serverId: "i" }];
        await writeFile(
          join(root, "list.json"),
          listWith(JSON.stringify({ ...record("a", "Harbor"), routes })),
        );
        expect([relay, names(await hosts([]))]).toStrictEqual([relay, ["Harbor"]]);
      }
    });

    it("keeps the list as it was when the keychain refuses the write", async () => {
      await hosts([add("a", "Harbor")]);
      const refused = await hosts([add("b", "lab")], "--write-fails", "the keychain is locked");
      expect(refused.results).toStrictEqual([{ error: "the keychain is locked" }]);
      expect(names(refused)).toStrictEqual(["Harbor"]);
      expect(names(await hosts([]))).toStrictEqual(["Harbor"]);
    });
  });

  describe("the events a host's page is asked to answer", () => {
    interface AsksAnswer {
      readonly results: ReadonlyArray<number | string | null>;
      readonly ran: ReadonlyArray<string>;
      readonly unanswered: number;
    }
    const asks = async (...words: ReadonlyArray<string>) => {
      const { stdout, stderr } = await ran(program(), "asks", ...words);
      if (stdout === "") throw new Error(stderr);
      return JSON.parse(stdout) as AsksAnswer;
    };

    it("takes the call that answers an event as the answer, and every other call as a press", async () => {
      const answer = await asks("listen", "answer", "ask:a", "answer", "answer");
      expect(answer.results.filter((result) => typeof result === "string")).toStrictEqual([
        "press",
        "answered",
        "press",
      ]);
      expect(answer.ran).toStrictEqual(["a"]);
    });

    it("still takes the answer of an event as an answer after the app stopped waiting for it", async () => {
      const answer = await asks("listen", "ask:a", "stop:1", "answer", "answer");
      expect(answer.ran).toStrictEqual(["a"]);
      expect(answer.results.slice(3)).toStrictEqual(["answered", "press"]);
    });

    it("takes the answers in the order of the events, and runs what waited for each as it is answered", async () => {
      const answer = await asks("listen", "ask:a", "ask:b", "answer", "answer");
      expect(answer.ran).toStrictEqual(["a", "b"]);
      const first = await asks("listen", "ask:a", "ask:b", "answer");
      expect(first.ran).toStrictEqual(["a"]);
      expect(first.unanswered).toBe(1);
    });

    it("waits for every event sent so far, and not at all when none is unanswered", async () => {
      const waiting = await asks("listen", "ask:a", "ask:b", "settled:w", "answer");
      expect(waiting.ran).toStrictEqual(["a"]);
      expect(
        (await asks("listen", "ask:a", "ask:b", "settled:w", "answer", "answer")).ran,
      ).toStrictEqual(["a", "b", "w"]);
      expect((await asks("listen", "settled:w")).ran).toStrictEqual(["w-now"]);
    });

    it("sends nothing to a page that does not listen, since it has nothing to write, and counts every call of it as a press", async () => {
      const answer = await asks("ask:a", "answer");
      expect(answer.ran).toStrictEqual(["a-now"]);
      expect(answer.results).toStrictEqual([null, "press"]);
    });

    it("opens at once for a press that a page of this version marks, whether the late answer to an event comes before it, after it or never", async () => {
      const pressFirst = await asks("listen", "ask:a", "press-marked", "answer-marked");
      expect(pressFirst.results.slice(2)).toStrictEqual(["press", "answered"]);
      expect(pressFirst.ran).toStrictEqual(["a"]);
      expect(pressFirst.unanswered).toBe(0);
      const answerFirst = await asks("listen", "ask:a", "answer-marked", "press-marked");
      expect(answerFirst.results.slice(2)).toStrictEqual(["answered", "press"]);
      const never = await asks("listen", "ask:a", "press-marked");
      expect(never.results.slice(2)).toStrictEqual(["press"]);
      expect(never.unanswered).toBe(1);
    });

    it("takes a marked answer as no press when no event is unanswered, and a press from a page with no mark as a press only then", async () => {
      expect((await asks("listen", "answer-marked")).results).toStrictEqual([null, "answered"]);
      const unmarked = await asks("listen", "ask:a", "press-marked", "answer");
      expect(unmarked.results.slice(2)).toStrictEqual(["press", "answered"]);
    });

    it("forgets the events of a page that was replaced, and runs what waited for them", async () => {
      const answer = await asks("listen", "ask:a", "change", "answer", "ask:b");
      expect(answer.ran).toStrictEqual(["a", "b-now"]);
      expect(answer.results.slice(2)).toStrictEqual([null, "press", null]);
    });
  });

  describe("what a host's page may do", () => {
    const answered = async (...args: ReadonlyArray<string>) => {
      const { stdout, stderr } = await ran(program(), "names", ...args);
      if (stdout === "") throw new Error(stderr);
      return (JSON.parse(stdout) as { answer: boolean }).answer;
    };

    it("loads the files of its own page from the app's origin, and none by /_capacitor_file_, by the HTTP proxy or by a path that climbs out of the folder", async () => {
      const cases: ReadonlyArray<readonly [string, boolean]> = [
        ["/", true],
        ["/index.html", true],
        ["/page.js", true],
        ["/wa-sqlite.wasm", true],
        ["/_capacitor_file_/Library/hosts/other/pages/state.json", false],
        ["//_capacitor_file_/Library/hosts/other/pages/state.json", false],
        ["/_capacitor_http_interceptor_", false],
        ["/../../hosts/other/pages/state.json", false],
        ["/a/../../b", false],
      ];
      for (const [path, allowed] of cases)
        expect([path, await answered("servable", path)]).toStrictEqual([path, allowed]);
    });

    it("passes a call of the one plugin a page may use, and nothing else a page can send the message handler", async () => {
      const message = (pluginId: string, type = "message") =>
        JSON.stringify({ type, pluginId, methodName: "pageStatus", callbackId: "1", options: {} });
      const allowed = (plugin: string, body: string) => answered("gate", plugin, body);
      expect(await allowed("Shell", message("Shell"))).toBe(true);
      expect(await allowed("Hosts", message("Hosts"))).toBe(true);
      for (const [plugin, body] of [
        ["Shell", message("CAPWebViewPlugin")],
        ["Shell", message("WebView")],
        ["Shell", message("HostsPlugin")],
        ["Shell", message("ShellPlugin")],
        ["Shell", message("Hosts")],
        ["Hosts", message("Shell")],
        ["Shell", message("Shell", "cordova")],
        ["Shell", message("Shell", "js.error")],
        ["Shell", JSON.stringify({ pluginId: "Shell" })],
        ["Shell", JSON.stringify("Shell")],
        ["Shell", JSON.stringify([{ type: "message", pluginId: "Shell" }])],
      ] as const)
        expect([plugin, body, await allowed(plugin, body)]).toStrictEqual([plugin, body, false]);
    });

    it("says that pico no longer accepts a pairing only for its own host, and for no pairing that is a Paired one", async () => {
      const unpaired = (id: string) => JSON.stringify({ _tag: "Unpaired", hostId: id });
      expect(await answered("unpairing", unpaired("a"), "a")).toBe(true);
      expect(await answered("unpairing", unpaired("b"), "a")).toBe(false);
      expect(
        await answered(
          "unpairing",
          JSON.stringify({ _tag: "Paired", hostId: "a", hostName: "x", token: "t" }),
          "a",
        ),
      ).toBe(false);
      expect(await answered("unpairing", "{", "a")).toBe(false);
    });
  });
  describe("a swipe along the bar", () => {
    const answer = async (...words: ReadonlyArray<string>) => {
      const { stdout, stderr } = await ran(program(), "swipe", ...words);
      if (stdout === "") throw new Error(stderr);
      return (JSON.parse(stdout) as { answer: number }).answer;
    };
    const lands = (dx: number, velocity: number, index: number, count = 3) =>
      answer("landing", String(dx), String(velocity), "400", String(index), String(count));

    it("switches past a fifth of the width, to the right in the list when the finger goes left", async () => {
      expect(await lands(-81, 0, 1)).toBe(2);
      expect(await lands(81, 0, 1)).toBe(0);
    });

    it("stays when it is let go early and slowly", async () => {
      expect(await lands(-79, 100, 1)).toBe(1);
      expect(await lands(-80, 0, 1)).toBe(1);
    });

    it("switches on a flick of more than 500 points a second in the direction of the finger, and not against it", async () => {
      expect(await lands(-30, -501, 1)).toBe(2);
      expect(await lands(-30, -500, 1)).toBe(1);
      expect(await lands(-30, 900, 1)).toBe(1);
    });

    it("ends where it began at the ends of the list", async () => {
      expect(await lands(300, 0, 0)).toBe(0);
      expect(await lands(-300, -900, 2)).toBe(2);
      expect(await lands(-300, 0, 0, 1)).toBe(0);
    });

    it("moves the pages a quarter of the finger past the ends, and all of it elsewhere", async () => {
      expect(await answer("offset", "100", "0", "3")).toBe(25);
      expect(await answer("offset", "-100", "2", "3")).toBe(-25);
      expect(await answer("offset", "100", "1", "3")).toBe(100);
      expect(await answer("offset", "-100", "0", "3")).toBe(-100);
    });
  });

  describe("the page a host's web view shows, as the bar sees it", () => {
    const bar = async (...words: ReadonlyArray<string>) => {
      const { stdout, stderr } = await ran(program(), "root", ...words);
      if (stdout === "") throw new Error(stderr);
      return (
        JSON.parse(stdout) as { results: ReadonlyArray<{ state: string; bar: boolean }> }
      ).results.map(({ bar }) => bar);
    };

    it("keeps the bar while a page loads, and while it has said nothing", async () => {
      expect(await bar("changed")).toStrictEqual([true]);
    });

    it("shows the bar on the root and not deeper in the stack", async () => {
      expect(await bar("said:root", "said:deep", "said:root")).toStrictEqual([true, false, true]);
    });

    it("takes a page that started without saying where it is for one from before, and takes its bar away", async () => {
      expect(await bar("started")).toStrictEqual([false]);
      expect(await bar("said:root", "started")).toStrictEqual([true, true]);
    });

    it("forgets what a page said when another page loads", async () => {
      expect(await bar("said:deep", "changed", "started", "changed")).toStrictEqual([
        false,
        true,
        false,
        true,
      ]);
    });
  });
});
