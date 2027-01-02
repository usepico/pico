import { deflateSync } from "node:zlib";
import { expect, it } from "vitest";
import { problemsIn, replacing, reportOf, verdictOf } from "../test/shots/compare.ts";
import { known } from "../test/shots/index.ts";
import { decode, encode as encodePicture, over, type Picture } from "../test/shots/png.ts";

const repo = `${import.meta.dirname}/../../../..`;
const card = await Bun.file(`${repo}/plugins/ask/docs/card.png`).bytes();

const crc = (() => {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  return (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = (table[(c ^ byte) & 0xff] ?? 0) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
})();

const chunk = (type: string, data: Uint8Array) => {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "latin1");
  out.set(data, 8);
  out.writeUInt32BE(crc(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
};

const paeth = (a: number, b: number, c: number) => {
  const p = a + b - c;
  const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
};

// Row y uses PNG filter (y + first) % 5 when filtered, and filter 0 otherwise.
const encode = ({ width, height, pixels }: Picture, level = 9, filtered = false) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 6, 0, 0, 0], 8);
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const filter = filtered ? y % 5 : 0;
    rows[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x += 1) {
      const byte = pixels[y * stride + x] ?? 0;
      const left = x >= 4 ? (pixels[y * stride + x - 4] ?? 0) : 0;
      const up = y > 0 ? (pixels[(y - 1) * stride + x] ?? 0) : 0;
      const upLeft = y > 0 && x >= 4 ? (pixels[(y - 1) * stride + x - 4] ?? 0) : 0;
      const predicted = [0, left, up, (left + up) >> 1, paeth(left, up, upLeft)][filter] ?? 0;
      rows[y * (stride + 1) + 1 + x] = (byte - predicted) & 0xff;
    }
  }
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(rows, { level })),
      chunk("IEND", new Uint8Array()),
    ]),
  );
};

const real = decode(card);

const edited = (change: (pixels: Uint8Array, at: (x: number, y: number) => number) => void) => {
  const pixels = real.pixels.slice();
  change(pixels, (x, y) => (y * real.width + x) * 4);
  return encode({ ...real, pixels });
};

// Where the 2x picture of the ask card draws its parts, read off docs/card.png: the label "Postgres" and
// the label "SQLite" below it, and the Send button.
const postgres = { x: 110, y: 225, width: 130, height: 30 };
const sqlite = { x: 110, y: 341, width: 130, height: 30 };
const send = { x: 964, y: 450, width: 122, height: 88 };

const copyBlock = (
  pixels: Uint8Array,
  at: (x: number, y: number) => number,
  from: { x: number; y: number },
  to: { x: number; y: number },
  size: { width: number; height: number },
) => {
  const source = pixels.slice();
  for (let y = 0; y < size.height; y += 1)
    for (let x = 0; x < size.width; x += 1)
      for (let c = 0; c < 4; c += 1)
        pixels[at(to.x + x, to.y + y) + c] = source[at(from.x + x, from.y + y) + c] ?? 0;
};

it("accepts the same pixels however the PNG is compressed", () => {
  const again = encode(real, 1);
  expect(again.length).not.toBe(card.length);
  expect(verdictOf(card, again)._tag).toBe("Same");
});

it("reads the pixels of a PNG whose rows use every filter", () => {
  expect(Buffer.from(decode(encode(real, 9, true)).pixels).equals(real.pixels)).toBe(true);
});

it("calls a picture stale when one pixel differs, by one level in one channel", () => {
  const one = edited((pixels, at) => {
    pixels[at(300, 300) + 1] = (pixels[at(300, 300) + 1] ?? 0) ^ 1;
  });
  expect(verdictOf(card, one)).toEqual({
    _tag: "Changed",
    pixels: 1,
    of: real.width * real.height,
    largest: 1,
  });
});

it("calls a picture stale when a label shows other text", () => {
  const changed = edited((pixels, at) => copyBlock(pixels, at, sqlite, postgres, postgres));
  const verdict = verdictOf(card, changed);
  expect(verdict._tag).toBe("Changed");
  expect(verdict._tag === "Changed" && verdict.pixels).toBeGreaterThan(300);
});

it("calls a picture stale when a button moved four points", () => {
  const moved = edited((pixels, at) =>
    copyBlock(pixels, at, send, { x: send.x - 8, y: send.y }, send),
  );
  expect(verdictOf(card, moved)._tag).toBe("Changed");
});

it("tells a picture of another size and a missing picture apart", () => {
  const cropped = encode({
    width: real.width,
    height: real.height - 2,
    pixels: real.pixels.subarray(0, real.width * (real.height - 2) * 4),
  });
  expect(verdictOf(card, cropped)).toEqual({
    _tag: "Resized",
    was: `${real.width}x${real.height}`,
    now: `${real.width}x${real.height - 2}`,
  });
  expect(verdictOf(undefined, card)).toEqual({ _tag: "Missing" });
});

it("accepts a picture however many bytes it has, when it equals the committed one", () => {
  const noise = real.pixels.slice();
  for (let at = 0; at < noise.length; at += 1)
    noise[at] = Math.imul(at ^ (at >>> 7), 2654435761) >>> 24;
  const large = encode({ ...real, pixels: noise });
  expect(large.length).toBeGreaterThan(150_000);
  expect(verdictOf(large, large)).toEqual({ _tag: "Same" });
});

it("lists every picture that is not the committed one, and the way to replace them", () => {
  const rows = [
    { path: "plugins/ask/docs/card.png", verdict: verdictOf(card, card) },
    { path: "plugins/a/docs/one.png", verdict: verdictOf(undefined, card) },
    {
      path: "plugins/b/docs/two.png",
      verdict: verdictOf(
        card,
        edited((pixels, at) => copyBlock(pixels, at, sqlite, postgres, postgres)),
      ),
    },
  ];
  const text = problemsIn(rows);
  expect(text.split("\n")).toHaveLength(2);
  expect(text).toContain("- plugins/a/docs/one.png: not committed yet");
  expect(text).toMatch(/- plugins\/b\/docs\/two\.png: \d+ of \d+ pixels differ/u);
  expect(text).not.toContain("card.png");
  expect(replacing).toContain("gh run download");
});

it("reports pictures that could not be taken apart from stale ones, and the way to replace only for stale ones", () => {
  const same = { path: "plugins/ask/docs/card.png", verdict: verdictOf(card, card) };
  const failed = {
    path: "plugins/a/docs/one.png",
    verdict: { _tag: "Failed", reason: "waiting for [data-x]: Timeout 20000ms exceeded" } as const,
  };
  const missing = { path: "plugins/b/docs/two.png", verdict: verdictOf(undefined, card) };
  expect(reportOf([same])).toBe("");

  const onlyFailed = reportOf([same, failed]);
  expect(onlyFailed).toContain(
    "- plugins/a/docs/one.png: waiting for [data-x]: Timeout 20000ms exceeded",
  );
  expect(onlyFailed).not.toContain("do not match the app");
  expect(onlyFailed).not.toContain("gh run download");

  const both = reportOf([same, failed, missing]);
  const [stale, notTaken] = both.split("These pictures could not be taken");
  expect(stale).toContain("- plugins/b/docs/two.png: not committed yet");
  expect(stale).toContain("gh run download");
  expect(stale).not.toContain("one.png");
  expect(notTaken).toContain("plugins/a/docs/one.png");
  expect(notTaken).not.toContain("two.png");
});

it("fails an unknown plugin name with the plugins that have pictures, before opening the app", () => {
  const run = Bun.spawnSync(["bun", "plugins/ui/desktop/test/shots/cli.ts", "nope", "ask"], {
    cwd: repo,
  });
  expect(run.exitCode).toBe(2);
  expect(run.stderr.toString()).toContain("No pictures are defined for nope.");
  const listed = /Plugins with pictures: (.+)\./u.exec(run.stderr.toString())?.[1]?.split(", ");
  expect(listed).toEqual(known.map(({ plugin }) => plugin));
  expect(listed).toEqual(expect.arrayContaining(["ask", "composer-ui", "ui/desktop", "ui/mobile"]));
});

// What the report job of the workflow does with a report file: its `text` step reads the file the pictures
// job uploaded, and report-failure puts that text into the issue.
const workflow = Bun.YAML.parse(
  await Bun.file(`${repo}/.github/workflows/readme-shots.yml`).text(),
) as {
  jobs: {
    report: {
      steps: ReadonlyArray<{ id?: string; run?: string; with?: { title: string; text: string } }>;
    };
  };
};
const action = Bun.YAML.parse(
  await Bun.file(`${repo}/.github/actions/report-failure/action.yml`).text(),
) as { runs: { steps: ReadonlyArray<{ run: string }> } };

const reportJob = async (reportFile: string | undefined) => {
  const root = (await Bun.$`mktemp -d`.text()).trim();
  try {
    await Bun.$`mkdir -p ${root}/bin ${root}/temp/report`;
    if (reportFile !== undefined) await Bun.write(`${root}/temp/report/report.md`, reportFile);
    await Bun.write(
      `${root}/bin/gh`,
      `#!/bin/bash
printf '%s\\0' "$*" >> "${root}/calls"
case "$1 $2" in
  "run view") echo "- [readme pictures](https://example.test/job/1): failure" ;;
esac
`,
    );
    await Bun.$`chmod +x ${root}/bin/gh`;
    await Bun.write(`${root}/output`, "");
    const steps = workflow.jobs.report.steps;
    const textStep = steps.find(({ id }) => id === "text");
    const reporting = steps.find(({ with: inputs }) => inputs?.text !== undefined);
    expect(reporting?.with?.text).toBe("${{ steps.text.outputs.text }}");
    const read = Bun.spawnSync(["bash", "-c", textStep?.run ?? ""], {
      env: {
        PATH: process.env["PATH"] ?? "",
        RUNNER_TEMP: `${root}/temp`,
        GITHUB_OUTPUT: `${root}/output`,
      },
    });
    expect(read.exitCode, read.stderr.toString()).toBe(0);
    const written = await Bun.file(`${root}/output`).text();
    const text = /^text<<(\w+)\n([\s\S]*)\n\1\n$/u.exec(written)?.[2];
    expect(text, written).toBeDefined();
    const run = Bun.spawnSync(["bash", "-c", action.runs.steps[0]?.run ?? ""], {
      env: {
        PATH: `${root}/bin:${process.env["PATH"]}`,
        HOME: root,
        GITHUB_RUN_ID: "42",
        GITHUB_RUN_NUMBER: "7",
        GITHUB_WORKFLOW: "readme shots",
        GITHUB_REF_NAME: "main",
        GITHUB_SHA: "abc123",
        GH_REPO: "acme/widgets",
        GH_TOKEN: "unused",
        LABEL: "stale-readme-pictures",
        TITLE: reporting?.with?.title ?? "",
        TEXT: text ?? "",
        RUN_URL: "https://example.test/run/42",
      },
    });
    expect(run.exitCode, run.stderr.toString()).toBe(0);
    const calls = (await Bun.file(`${root}/calls`).text()).split("\0");
    return calls.find((call) => call.startsWith("issue create")) ?? "";
  } finally {
    await Bun.$`rm -rf ${root}`;
  }
};

it("puts the picture report file into the issue through the workflow's text step", async () => {
  const text = reportOf([
    { path: "plugins/ask/docs/card.png", verdict: { _tag: "Missing" } },
    { path: "plugins/b/docs/two.png", verdict: { _tag: "Failed", reason: "no element matches x" } },
  ]);
  const create = await reportJob(`${text}\n`);
  expect(create).toContain("--title README pictures check failed");
  expect(create).toContain("- plugins/ask/docs/card.png: not committed yet");
  expect(create).toContain("gh run download <run id> --name readme-shots");
  expect(create).toContain("- plugins/b/docs/two.png: no element matches x");
});

it("says the job ended without a report when the pictures job left none", async () => {
  const create = await reportJob(undefined);
  expect(create).toContain("--title README pictures check failed");
  expect(create).toContain("The job ended without a report.");
  expect(create).toContain("- [readme pictures](https://example.test/job/1): failure");
});

it("writes a picture that reads back the same, and lays the app's page over the page by its alpha", () => {
  const base: Picture = { width: 3, height: 2, pixels: new Uint8Array(24).fill(200) };
  expect(decode(encodePicture(base))).toStrictEqual(base);
  const top: Picture = {
    width: 2,
    height: 1,
    pixels: new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]),
  };
  const laid = over(base, top, 1, 1);
  const at = (picture: Picture, x: number, y: number) =>
    Array.from(picture.pixels.slice((y * picture.width + x) * 4, (y * picture.width + x) * 4 + 4));
  expect(at(laid, 1, 1)).toStrictEqual([0, 0, 0, 200]);
  expect(at(laid, 2, 1)).toStrictEqual([200, 200, 200, 200]);
  expect(at(laid, 0, 0)).toStrictEqual([200, 200, 200, 200]);
  // A corner that lies outside the picture is cut.
  expect(over(base, top, 2, 1).pixels).toHaveLength(24);
});
