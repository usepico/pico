import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type ActionFailed, Actions, PluginId } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { homeWith, roots } from "../test/boot.ts";
import { bytesAt, interloper, textAt, writeAt, writeBytesAt } from "../test/files.ts";
import { hosted, probe } from "../test/hosted.ts";

const fine = PluginId.make("test/fine");
const texts = PluginId.make("test/texts");
const withTexts = { probe, texts: `${roots.settings}/texts` };

const get = (plugin: PluginId) => Actions.call(Host.Config.actions.get, { plugin });

const set = (plugin: PluginId, settings: Readonly<Record<string, unknown>>) =>
  Effect.flatMap(get(plugin), ({ revision }) =>
    Actions.call(Host.Config.actions.set, { plugin, settings: settings as never, revision }),
  );

const failure = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.match(effect, { onSuccess: () => "it succeeded", onFailure: (error) => error.message });

describe("config_set, plugins_enable and plugins_disable keep the text of pico.toml", () => {
  it.effect(
    "put a key config_set adds after the table's last key, above the blank line and comment that introduce the next table",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: `[plugins."test/fine"]
limit = 3

# quiet: a table with only a comment
[plugins."test/quiet"]
`,
          user: { probe },
        });
        const host = yield* hosted(home);
        const result = yield* host.call(set(fine, { limit: 3, greeting: "Hi" }));
        expect(result._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(`[plugins."test/fine"]
limit = 3
greeting = "Hi"

# quiet: a table with only a comment
[plugins."test/quiet"]
`);
      }),
  );

  it.effect(
    "put the enabled key a switch adds after the table's last line that is not blank or a comment, at the end of the file too",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: `# switches
[plugins."test/strict"]
limit = 2

# quiet: takes no settings
[plugins."test/quiet"]

# the end of my switches
`,
          user: { probe },
        });
        const host = yield* hosted(home);
        const file = `${home}/user/pico.toml`;
        yield* host.call(
          Actions.call(Host.Plugins.actions.enable, { plugin: PluginId.make("test/strict") }),
        );
        expect(yield* textAt(file)).toBe(`# switches
[plugins."test/strict"]
limit = 2
enabled = true

# quiet: takes no settings
[plugins."test/quiet"]

# the end of my switches
`);
        yield* host.call(
          Actions.call(Host.Plugins.actions.disable, { plugin: PluginId.make("test/quiet") }),
        );
        expect(yield* textAt(file)).toBe(`# switches
[plugins."test/strict"]
limit = 2
enabled = true

# quiet: takes no settings
[plugins."test/quiet"]
enabled = false

# the end of my switches
`);
      }),
  );

  it.effect(
    "put a key under the header of a table that holds only a comment, when toml-patch also drops blank lines below",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: `[plugins."test/fine"]
# nothing set yet
[plugins."test/quiet"]


[plugins."test/strict"]
limit = 2
`,
          user: { probe },
        });
        const host = yield* hosted(home);
        yield* host.call(set(fine, { limit: 3 }));
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(`[plugins."test/fine"]
limit = 3
# nothing set yet
[plugins."test/quiet"]


[plugins."test/strict"]
limit = 2
`);
      }),
  );

  it.effect("keep the blank lines toml-patch would drop after a table with no keys", () =>
    Effect.gen(function* () {
      const before = `[plugins."test/quiet"]


[plugins."test/fine"]
limit = 3
`;
      const home = yield* homeWith({ toml: before, user: { probe } });
      const host = yield* hosted(home);
      yield* host.call(set(fine, { limit: 4 }));
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
        before.replace("limit = 3", "limit = 4"),
      );
    }),
  );

  it.effect(
    "keep a changed multi-line string multi-line in its quote style, changing only its changed lines",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: String.raw`[plugins."test/texts"]
prompt = """
You are terse.

Be kind.
Answer in one line.
Tab here:\tdone.
"""
path = '''
C:\notes\today
second line
'''
quoted = '''
plain
'''
short = """no break"""
list = [
  """
first item
""", # the first
  'second',
]
`,
          user: withTexts,
        });
        const host = yield* hosted(home);
        const result = yield* host.call(
          set(texts, {
            prompt:
              "You are terse.\nBe kind.\nAnswer in two lines, see C:\\temp.\nTab here:\tdone.\n",
            path: "C:\\notes\\today\n2nd line\n",
            quoted: `plain\nsays ''' and """ here\n`,
            short: "\nstarts on a line of its own",
            list: ["first item, changed\n", "second"],
          }),
        );
        expect(result._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(String.raw`[plugins."test/texts"]
prompt = """
You are terse.
Be kind.
Answer in two lines, see C:\\temp.
Tab here:\tdone.
"""
path = '''
C:\notes\today
2nd line
'''
quoted = """
plain
says ''' and ""\" here
"""
short = """

starts on a line of its own"""
list = [
  """
first item, changed
""", # the first
  'second',
]
`);
        expect((yield* host.call(get(texts))).table).toStrictEqual({
          prompt:
            "You are terse.\nBe kind.\nAnswer in two lines, see C:\\temp.\nTab here:\tdone.\n",
          path: "C:\\notes\\today\n2nd line\n",
          quoted: `plain\nsays ''' and """ here\n`,
          short: "\nstarts on a line of its own",
          list: ["first item, changed\n", "second"],
        });
      }),
  );

  it.effect(
    "keep how each unchanged line of a changed multi-line string spells its escapes, the line the closing quotes end included",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: String.raw`[plugins."test/texts"]
prompt = """
\u0061
\U00000061
change me
Tab:\tend"""
`,
          user: withTexts,
        });
        const host = yield* hosted(home);
        const result = yield* host.call(set(texts, { prompt: "a\na\nchanged\nTab:\tend" }));
        expect(result._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(String.raw`[plugins."test/texts"]
prompt = """
\u0061
\U00000061
changed
Tab:\tend"""
`);
      }),
  );

  it.effect("keep the line endings of a pico.toml that ends its lines with CRLF", () =>
    Effect.gen(function* () {
      const before = '[plugins."test/texts"]\r\nprompt = """\r\none\r\ntwo\r\n"""\r\n';
      const home = yield* homeWith({ toml: before, user: withTexts });
      const host = yield* hosted(home);
      expect((yield* host.call(get(texts))).table).toStrictEqual({ prompt: "one\r\ntwo\r\n" });
      yield* host.call(set(texts, { prompt: "one\r\n2\r\n" }));
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(before.replace("two", "2"));
    }),
  );

  it.effect(
    "end every line a write adds with CRLF in a CRLF pico.toml that has no final newline",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: '[plugins."test/fine"]\r\nlimit = 3',
          user: { probe },
        });
        const host = yield* hosted(home);
        const file = `${home}/user/pico.toml`;
        yield* host.call(set(fine, { limit: 3, greeting: "Hi" }));
        expect(yield* textAt(file)).toBe('[plugins."test/fine"]\r\nlimit = 3\r\ngreeting = "Hi"');
        yield* writeAt(file, '[plugins."test/fine"]\r\nlimit = 3\r\n\r\n# the end of my settings');
        yield* host.call(set(fine, { limit: 3, greeting: "Hi" }));
        expect(yield* textAt(file)).toBe(
          '[plugins."test/fine"]\r\nlimit = 3\r\ngreeting = "Hi"\r\n\r\n# the end of my settings',
        );
      }),
  );

  it.effect("change one line of a 1001-line string by writing that line alone", () =>
    Effect.gen(function* () {
      const lines = Array.from({ length: 1001 }, (_, index) => `line ${index}`);
      const before = `[plugins."test/texts"]\nprompt = """\n${lines.join("\n")}\n"""\n`;
      const home = yield* homeWith({ toml: before, user: withTexts });
      const host = yield* hosted(home);
      const changed = lines.with(500, "line five hundred");
      const result = yield* host.call(set(texts, { prompt: `${changed.join("\n")}\n` }));
      expect(result._tag).toBe("Written");
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
        before.replace("\nline 500\n", "\nline five hundred\n"),
      );
    }),
  );

  it.effect("keep the file's final newline as it was, or its lack of one", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({
        toml: `[plugins."test/texts"]
prompt = "short"

# the table below goes
[plugins."test/texts".labels]
name = "first"
`,
        user: withTexts,
      });
      const host = yield* hosted(home);
      const file = `${home}/user/pico.toml`;
      yield* host.call(set(texts, { prompt: "short" }));
      expect(yield* textAt(file)).toBe(`[plugins."test/texts"]
prompt = "short"

# the table below goes
`);
      yield* writeBytesAt(file, new TextEncoder().encode('[plugins."test/quiet"]'));
      yield* host.call(set(texts, { prompt: "long" }));
      expect(yield* textAt(file)).toBe(
        '[plugins."test/quiet"]\n\n[plugins."test/texts"]\nprompt = "long"',
      );
    }),
  );

  it.effect("keep a byte order mark at the start of pico.toml", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ user: { probe } });
      const file = `${home}/user/pico.toml`;
      const body = '[plugins."test/fine"]\nlimit = 3\n';
      yield* writeBytesAt(file, new TextEncoder().encode(`\uFEFF${body}`));
      const host = yield* hosted(home);
      expect((yield* host.call(set(fine, { limit: 4 })))._tag).toBe("Written");
      expect([...(yield* bytesAt(file))]).toStrictEqual([
        ...new TextEncoder().encode(`\uFEFF${body.replace("3", "4")}`),
      ]);
    }),
  );

  it.effect("refuse to write a pico.toml that is not UTF-8, and leave its bytes", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ user: { probe } });
      const file = `${home}/user/pico.toml`;
      const latin1 = Uint8Array.from([
        ...new TextEncoder().encode('[plugins."test/fine"]\nlimit = 3 # caf'),
        0xe9,
        0x0a,
      ]);
      yield* writeBytesAt(file, latin1);
      const host = yield* hosted(home);
      expect(yield* host.call(failure(set(fine, { limit: 4 })))).toBe(
        `${file} is not UTF-8, so the host left it as it was`,
      );
      expect([...(yield* bytesAt(file))]).toStrictEqual([...latin1]);
    }),
  );

  it.effect(
    "return a conflict when another writer puts bytes that are not UTF-8 into pico.toml before the rename, and keep their bytes",
    () =>
      Effect.gen(function* () {
        const [head, tail] = ['[plugins."test/fine"]\nlimit = 3 # lost: ', "\n"];
        const home = yield* homeWith({ toml: `${head}\uFFFD${tail}`, user: { probe } });
        const file = `${home}/user/pico.toml`;
        const encoder = new TextEncoder();
        const theirs = Uint8Array.from([...encoder.encode(head), 0xff, ...encoder.encode(tail)]);
        const other = interloper();
        const host = yield* hosted(home, { fileSystem: other.layer });
        const { revision } = yield* host.call(get(fine));
        yield* other.afterNextRead(file, theirs);
        const result = yield* host.call(
          Actions.call(Host.Config.actions.set, { plugin: fine, settings: { limit: 4 }, revision }),
        );
        expect(result).toStrictEqual({ _tag: "Conflict", revision });
        expect([...(yield* bytesAt(file))]).toStrictEqual([...theirs]);
      }),
  );

  it.effect(
    "refuse a write that toml-patch lays out as other values, telling the user to edit pico.toml by hand, and leave its bytes",
    () =>
      Effect.gen(function* () {
        const before = '[plugins."test/texts"]\ntags = [ "a", "b",   # the first two\n  "c",\n]\n';
        const home = yield* homeWith({ toml: before, user: withTexts });
        const host = yield* hosted(home);
        const file = `${home}/user/pico.toml`;
        expect(yield* host.call(failure(set(texts, { tags: ["a", "b", "c", "d"] })))).toBe(
          `${file}: the host left it as it was, because it would not read back as this table with the rest of the file unchanged; edit the file by hand to make this change`,
        );
        expect(yield* textAt(file)).toBe(before);
      }),
  );

  it.effect(
    "count every line a write changes toward the 1000-line cap, a new table's lines and values respaced inside included",
    () =>
      Effect.gen(function* () {
        const cap = (home: string) =>
          `${home}/user/pico.toml: the host left it as it was, because it would remove and add more than 1000 lines in all; edit the file by hand to make this change`;
        const keys = (count: number, value: string) =>
          Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, value]));
        const lines = (count: number, value: string) =>
          Array.from({ length: count }, (_, index) => `k${index} = "${value}"\n`).join("");

        const noTable = "# texts has no table yet\n";
        const fresh = yield* homeWith({ toml: noTable, user: withTexts });
        const freshHost = yield* hosted(fresh);
        expect(yield* freshHost.call(failure(set(texts, keys(999, "v"))))).toBe(cap(fresh));
        expect(yield* textAt(`${fresh}/user/pico.toml`)).toBe(noTable);
        expect((yield* freshHost.call(set(texts, keys(998, "v"))))._tag).toBe("Written");

        const spaced = `[plugins."test/texts"]\n${lines(501, "a  b")}`;
        const respaced = yield* homeWith({ toml: spaced, user: withTexts });
        const respacedHost = yield* hosted(respaced);
        expect(yield* respacedHost.call(failure(set(texts, keys(501, "a b"))))).toBe(cap(respaced));
        expect(yield* textAt(`${respaced}/user/pico.toml`)).toBe(spaced);
        const most = { ...keys(501, "a b"), k500: "a  b" };
        expect((yield* respacedHost.call(set(texts, most)))._tag).toBe("Written");
      }),
  );
});
