// The module that replaces pico/settings' keychain.ts in a release, so that a daemon in a test home keeps
// its secrets in files of the directory named by FAKE_KEYCHAIN, never in the login keychain. A file named
// DOWN there makes every call fail, and one named REFUSE_SET makes a save fail with an error that echoes
// the value.
export const fakeKeychainSource = `import { mkdir, rm, stat } from "node:fs/promises";

export interface Keychain {
  readonly get: (service: string, name: string) => Promise<string | null>;
  readonly set: (service: string, name: string, value: string) => Promise<void>;
  readonly delete: (service: string, name: string) => Promise<void>;
}

const dir = process.env["FAKE_KEYCHAIN"] ?? "";
const present = (name: string) => stat(\`\${dir}/\${name}\`).then(() => true, () => false);
const fileOf = (service: string, name: string) =>
  \`\${dir}/entry-\${encodeURIComponent(\`\${service}\\n\${name}\`)}\`;

const ready = async () => {
  await mkdir(dir, { recursive: true });
  if (await present("DOWN")) throw new Error("no secret service");
};

export const keychainOver = (): Keychain => bunKeychain;

export const bunKeychain: Keychain = {
  get: async (service, name) => {
    await ready();
    const file = Bun.file(fileOf(service, name));
    return (await file.exists()) ? await file.text() : null;
  },
  set: async (service, name, value) => {
    await ready();
    if (await present("REFUSE_SET")) throw new Error(\`the vault refused \${value}\`);
    await Bun.write(fileOf(service, name), value);
  },
  delete: async (service, name) => {
    await ready();
    await rm(fileOf(service, name), { force: true });
  },
};
`;
