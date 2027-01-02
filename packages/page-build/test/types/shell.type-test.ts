import type { Shell } from "../../src/shell.ts";

const base = {
  page: "/page.ts",
  worker: "/worker.ts",
  files: {} as Shell["files"],
  html: async () => "",
};

export const withCode: Shell = {
  ...base,
  code: { "main.js": new Uint8Array(), "from.js": "/from.js" },
};

// @ts-expect-error the code of a shell is paths or bytes
export const badCode: Shell = { ...base, code: { "main.js": 1 } };
