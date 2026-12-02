export default [
  {
    id: "SessionId and InputId go back to any non-empty string",
    file: "packages/plugin-api/src/ids.ts",
    find: "export const SessionId = Schema.String.check(isUlid)",
    replace: "export const SessionId = Schema.NonEmptyString",
    also: [
      {
        find: "export const InputId = Schema.String.check(isUlid)",
        replace: "export const InputId = Schema.NonEmptyString",
      },
    ],
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "rejects 25 characters" },
  },
  {
    id: "the ids use Effect's Schema.isULID, which accepts lowercase",
    file: "packages/plugin-api/src/ids.ts",
    find: "export const SessionId = Schema.String.check(isUlid)",
    replace: "export const SessionId = Schema.String.check(Schema.isULID())",
    also: [
      {
        find: "export const InputId = Schema.String.check(isUlid)",
        replace: "export const InputId = Schema.String.check(Schema.isULID())",
      },
    ],
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "rejects lowercase" },
  },
  {
    id: "the ULID pattern ignores case",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/iu",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "rejects lowercase" },
  },
  {
    id: "the ULID pattern accepts an empty id",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^(?:[0-7][0-9A-HJKMNP-TV-Z]{25})?$/u",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "rejects empty" },
  },
  {
    id: "the ULID pattern accepts 25 characters",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-7][0-9A-HJKMNP-TV-Z]{24,25}$/u",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "rejects 25 characters" },
  },
  {
    id: "the ULID pattern accepts 27 characters",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-7][0-9A-HJKMNP-TV-Z]{25,26}$/u",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "rejects 27 characters" },
  },
  {
    id: "the ULID pattern accepts I, L, O and U",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-7][0-9A-Z]{25}$/u",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "outside Crockford base32" },
  },
  {
    id: "the ULID pattern accepts 8 as the first character",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-8][0-9A-HJKMNP-TV-Z]{25}$/u",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "rejects first character 8" },
  },
  {
    id: "the ULID pattern accepts a surrogate",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-7][0-9A-HJKMNP-TV-Z\\ud800-\\udfff]{25}$/u",
    catcher: {
      test: "packages/plugin-api/src/ids.test.ts",
      title: "rejects an unpaired surrogate",
    },
  },
  {
    id: "the ULID pattern rejects 7 as the first character",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-6][0-9A-HJKMNP-TV-Z]{25}$/u",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "decodes the ULID 7Z" },
  },
  {
    id: "the ULID pattern rejects R",
    file: "packages/plugin-api/src/ids.ts",
    find: "/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u",
    replace: "/^[0-7][0-9A-HJKMNPQS-TV-Z]{25}$/u",
    catcher: { test: "packages/plugin-api/src/ids.test.ts", title: "decodes the ULID 01K" },
  },
];
