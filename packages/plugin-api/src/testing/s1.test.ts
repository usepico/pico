import { expect, it } from "vitest";
import { S1 } from "@pico/plugin-api/testing";

const designBlock = async (): Promise<string> => {
  const design = await Bun.file(new URL("../../../../docs/design.md", import.meta.url)).text();
  const section = design.slice(design.indexOf("## 6. pico.db"), design.indexOf("## 7."));
  const start = section.indexOf("```text\n") + "```text\n".length;
  return section.slice(start, section.indexOf("```", start));
};

const designS1 = (block: string) => {
  const header = /^\s+(\S+)\s+parent_id=(\S+)\s+cwd=(\S+)\s+created_at=(\d+)$/mu.exec(block);
  const rows: { seq: number; kind: string; data: string }[] = [];
  for (const line of block.split("\n")) {
    const row = /^(\d+)\s+(\S+)\s+(\{.*)$/u.exec(line);
    const last = rows.at(-1);
    if (row !== null) rows.push({ seq: Number(row[1]), kind: row[2] ?? "", data: row[3] ?? "" });
    else if (last !== undefined && /^\s+"/u.test(line)) last.data += line.trim();
  }
  // The design elides what row 1003 shows in full: the model, and the stop with the usage.
  const full = rows.find(({ seq }) => seq === 1003)?.data ?? "";
  const model = /"model":\{[^}]*\}/u.exec(full)?.[0] ?? "";
  const ending = /"stop":.*(?=\}$)/u.exec(full)?.[0] ?? "";
  return {
    session: {
      id: header?.[1],
      parent_id: header?.[2] === "NULL" ? null : header?.[2],
      cwd: header?.[3],
      created_at: Number(header?.[4]),
    },
    entries: rows.map(({ seq, kind, data }) => ({
      seq,
      kind,
      data: data
        .replace('"_tag":"Reply",…,', `"_tag":"Reply",${model},`)
        .replace(/,…\}$/u, `,${ending}}`)
        .replace('"model":{…}', model),
    })),
  };
};

it("is the session and the 17 rows that design section 6 shows, with the elided members filled in", async () => {
  const expected = designS1(await designBlock());
  expect(expected.entries.map(({ seq }) => seq)).toEqual(
    Array.from({ length: 17 }, (_, i) => 1001 + i),
  );
  expect(S1).toStrictEqual(expected);
});
