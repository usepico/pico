// @effect-diagnostics nodeBuiltinImport:off
import { Database } from "bun:sqlite";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  type Allowed,
  type Hit,
  type Needle,
  describeHit,
  scanHome,
  unexplained,
  unreached,
  unseen,
} from "./home-scan.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4TR";
const needles: ReadonlyArray<Needle> = [
  { label: "the id of the session", text: session },
  { label: "its word", text: "xqquokka" },
];

const homes: string[] = [];
afterEach(() => {
  for (const home of homes.splice(0)) rmSync(home, { recursive: true, force: true });
});
const newHome = () => {
  const home = mkdtempSync(join(tmpdir(), "home-scan-"));
  homes.push(home);
  return home;
};

const places = (hits: ReadonlyArray<Hit>) =>
  hits.map(({ needle, where, table, column }) => [needle, where, table, column]);

describe("scanHome", () => {
  it("finds a name of a folder, a file and a link, and the content of a file, in any case", () => {
    const home = newHome();
    mkdirSync(join(home, "data", session), { recursive: true });
    writeFileSync(join(home, "data", session, "out.txt"), "nothing");
    writeFileSync(join(home, "note"), "said XQQuokka");
    symlinkSync(`/elsewhere/${session.toLowerCase()}`, join(home, "link"));
    expect(places(scanHome(home, needles))).toEqual([
      ["its word", "note", undefined, undefined],
      ["the id of the session", "link", undefined, undefined],
      ["the id of the session", `data/${session}`, undefined, undefined],
      ["the id of the session", `data/${session}/out.txt`, undefined, undefined],
    ]);
  });

  it("reads a database through SQL, by its header and not its name: text, JSON, BLOB and table names", () => {
    const home = newHome();
    const database = new Database(join(home, "store.bin"));
    database.run("CREATE TABLE notes (owner TEXT, body TEXT, raw BLOB, n INTEGER)");
    database.run(`CREATE TABLE "${session}" (x TEXT)`);
    database.run("INSERT INTO notes VALUES (?, ?, ?, 7)", [
      session,
      JSON.stringify({ said: "xqquokka" }),
      Buffer.from(`bytes of ${session}`),
    ]);
    database.close();
    const hits = scanHome(home, needles);
    expect(places(hits)).toEqual([
      ["its word", "store.bin", "notes", "body"],
      ["the id of the session", "store.bin", "notes", "owner"],
      ["the id of the session", "store.bin", "notes", "raw"],
      ["the id of the session", "store.bin", "sqlite_master", "name"],
    ]);
    expect(hits[1]?.value).toBe(
      `{"owner":"${session}","body":"{\\"said\\":\\"xqquokka\\"}","raw":"blob:bytes of ${session}","n":7}`,
    );
  });

  it("does not count a deleted row that stays in the file's free pages or in a write-ahead log", () => {
    const home = newHome();
    const journaled = new Database(join(home, "journaled.db"));
    journaled.run("PRAGMA secure_delete = OFF");
    journaled.run("CREATE TABLE notes (body TEXT)");
    journaled.run("INSERT INTO notes VALUES (?)", [`xqquokka ${"x".repeat(200)}`]);
    journaled.run("DELETE FROM notes");
    journaled.close();
    const logged = new Database(join(home, "logged.db"));
    logged.run("PRAGMA journal_mode = WAL");
    logged.run("PRAGMA wal_autocheckpoint = 0");
    logged.run("CREATE TABLE notes (body TEXT)");
    logged.run("INSERT INTO notes VALUES (?)", ["xqquokka"]);
    logged.run("DELETE FROM notes");
    try {
      expect(readFileSync(join(home, "journaled.db"), "latin1")).toContain("xqquokka");
      expect(readFileSync(join(home, "logged.db-wal"), "latin1")).toContain("xqquokka");
      expect(scanHome(home, needles)).toEqual([]);
    } finally {
      logged.close();
    }
  });

  it("finds a term in an fts5 index, also in a contentless one, and stops finding it once its row is deleted", () => {
    const home = newHome();
    const database = new Database(join(home, "index.db"));
    database.run(
      "CREATE VIRTUAL TABLE words USING fts5(text, content = '', contentless_delete = 1)",
    );
    database.run("INSERT INTO words (rowid, text) VALUES (1, 'said xqquokka today')");
    expect(places(scanHome(home, needles))).toEqual([["its word", "index.db", "words", "index"]]);
    database.run("DELETE FROM words WHERE rowid = 1");
    database.close();
    expect(scanHome(home, needles)).toEqual([]);
  });

  it("gives a different scan when a file under the folder of a session changes, and when it is emptied", () => {
    const home = newHome();
    mkdirSync(join(home, "data", session), { recursive: true });
    const file = join(home, "data", session, "pic.png");
    writeFileSync(file, "picture");
    const before = scanHome(home, needles);
    writeFileSync(file, "another picture");
    const changed = scanHome(home, needles);
    writeFileSync(file, "");
    const emptied = scanHome(home, needles);
    expect(changed).not.toEqual(before);
    expect(emptied).not.toEqual(changed);
    expect(scanHome(home, needles)).toEqual(emptied);
  });

  it("reads a file that only looks like a sidecar", () => {
    const home = newHome();
    writeFileSync(join(home, "notes"), "plain");
    writeFileSync(join(home, "notes-wal"), "said xqquokka");
    expect(places(scanHome(home, needles))).toEqual([
      ["its word", "notes-wal", undefined, undefined],
    ]);
  });

  it("finds a hit in a generated column", () => {
    const home = newHome();
    const database = new Database(join(home, "gen.db"));
    database.run("CREATE TABLE t (a TEXT, b TEXT GENERATED ALWAYS AS (upper(a)) VIRTUAL)");
    database.run("INSERT INTO t (a) VALUES ('xqquokka')");
    database.close();
    expect(places(scanHome(home, needles))).toEqual([
      ["its word", "gen.db", "t", "a"],
      ["its word", "gen.db", "t", "b"],
    ]);
  });

  it("throws for an fts5 index with a trigram tokenizer, which cuts words", () => {
    const home = newHome();
    const database = new Database(join(home, "tri.db"));
    database.run("CREATE VIRTUAL TABLE words USING fts5(text, tokenize = 'trigram')");
    database.close();
    expect(() => scanHome(home, needles)).toThrow(/^cannot read tri\.db: .*trigram/u);
  });

  it("throws, naming the file, for a database it cannot read", () => {
    const home = newHome();
    writeFileSync(
      join(home, "broken.db"),
      Buffer.concat([Buffer.from("SQLite format 3\0", "latin1"), Buffer.alloc(200, 0xff)]),
    );
    expect(() => scanHome(home, needles)).toThrow(/^cannot read broken\.db: /u);
  });
});

const allowed: ReadonlyArray<Allowed> = [
  {
    database: /\/marks\.db$/u,
    table: "deleted",
    column: "id",
    reason: "kept on purpose",
  },
  {
    path: /^data\/workspaces\/[^/]+\/[0-9A-Z]+$/u,
    reason: "folder of a session",
  },
];

const hit = (where: string, table?: string, column?: string): Hit => ({
  needle: "the id of the session",
  kind: table === undefined ? "name" : "cell",
  where,
  ...(table === undefined ? {} : { table, column: column ?? "" }),
  value: "v",
});

describe("unexplained", () => {
  it("names what no allowed entry explains and each entry that explains nothing", () => {
    const found = [
      hit("data/x/marks.db", "deleted", "id"),
      hit("data/x/marks.db", "deleted", "reason"),
      hit("data/x/pins.db", "deleted", "id"),
      hit(`data/workspaces/w1/${session}`),
      hit(`data/workspaces/w1/${session}/notes.txt`),
    ];
    const { leftovers, unused } = unexplained(found, allowed);
    expect(leftovers.map((h) => describeHit(h, needles))).toEqual([
      `data/x/marks.db, table deleted, column reason names the id of the session (${session})`,
      `data/x/pins.db, table deleted, column id names the id of the session (${session})`,
      `data/workspaces/w1/${session}/notes.txt (its name) names the id of the session (${session})`,
    ]);
    expect(unused).toEqual([]);
    expect(unexplained([], allowed).unused).toEqual(allowed);
  });
});

describe("unreached", () => {
  const storing = new Map([
    ["pins", "@usepico/pins"],
    ["made-up", "@usepico/made-up"],
  ]);

  it("names a plugin that stores session data and has no hit in its own folder of the home", () => {
    const found = [hit("data/@usepico/pins/pins.db", "pins", "session")];
    expect(unreached(storing, found)).toEqual([["made-up", "@usepico/made-up"]]);
    expect(unreached(storing, [...found, hit("data/@usepico/made-up/x", "t", "c")])).toEqual([]);
  });
});

describe("unseen", () => {
  it("names each needle that no hit carries, by label", () => {
    expect(unseen(needles, [hit("a", "t", "c")])).toEqual([needles[1]]);
  });
});
