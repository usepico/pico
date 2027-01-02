// A release with the least a page can be built from, and plugins to put in one. No plugin is known to end
// or hang Bun's build, so its shell does so for a page with @me/quits or @me/hangs.
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { buildPage, type PagePlugin } from "@usepico/page-build";
import { Page, PageContent } from "@usepico/page-build/page";

export const write = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path.slice(0, path.lastIndexOf("/")), { recursive: true });
    yield* fs.writeFileString(path, text);
  });

const effect = Bun.fileURLToPath(import.meta.resolve("effect/Effect")).replace(/Effect\.js$/u, "");

const files: Readonly<Record<string, string>> = {
  "bunfig.toml": "",
  "tsconfig.json": JSON.stringify({
    compilerOptions: { jsx: "react-jsx", paths: { "effect/*": [`${effect}*`] } },
  }),
  "plugins/ui/desktop/src/page.ts": `import * as Effect from "effect/Effect";
Reflect.set(globalThis, "windowSucceed", Effect.succeed);
`,
  "plugins/ui/desktop/src/worker.ts": 'postMessage("ready");\n',
  "plugins/ui/desktop/src/some.wasm": "wasm",
  "plugins/ui/desktop/src/shell.ts": `const here = import.meta.dirname;
const bunBuild = Bun.build;
Bun.build = async (options) => {
  const made = await bunBuild(options);
  const save = Bun.file(\`\${here}/save.json\`);
  if (await save.exists()) {
    const { path, text } = await save.json();
    await save.delete();
    await Bun.write(path, text);
  }
  return made;
};
export default {
  page: \`\${here}/page.ts\`,
  worker: \`\${here}/worker.ts\`,
  files: { "some.wasm": \`\${here}/some.wasm\`, "made.bin": new TextEncoder().encode("bytes of a shell") },
  code: { "program.bin": new TextEncoder().encode("bytes of a program") },
  html: async (content) => {
    const has = (name) => content.plugins.some((plugin) => plugin.package === name);
    if (has("@me/quits")) process.exit(7);
    if (has("@me/hangs")) {
      await Bun.write(\`\${here}/pid\`, String(process.pid));
      while (true) {}
    }
    return JSON.stringify(content);
  },
};
`,
  // The phone's shell is its own: its page is another file, and its html names its files relative to itself.
  "plugins/ui/mobile/src/page.ts": `import * as Effect from "effect/Effect";
Reflect.set(globalThis, "phoneSucceed", Effect.succeed);
`,
  "plugins/ui/mobile/src/shell.ts": `const here = import.meta.dirname;
export default {
  page: \`\${here}/page.ts\`,
  worker: \`\${here}/../../desktop/src/worker.ts\`,
  files: { "phone-only.bin": new TextEncoder().encode("bytes of the phone") },
  html: async (content) => {
    if (content.plugins.some((plugin) => plugin.package === "@me/phone-quits")) process.exit(7);
    return \`phone \${JSON.stringify(content)}\`;
  },
};
`,
  "plugins/clock-ui/package.json": '{ "name": "@usepico/clock-ui" }',
  "plugins/clock-ui/ui.ts": 'export default "clock";\n',
};

type Files = Readonly<Record<string, string>>;

export const setup = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* Effect.flatMap(fs.makeTempDirectoryScoped(), fs.realPath);
  const release = `${root}/release`;
  const home = `${root}/home`;
  for (const [path, text] of Object.entries(files)) yield* write(`${release}/${path}`, text);
  const own: PagePlugin = {
    package: "@usepico/clock-ui",
    from: "pico",
    dir: `${release}/plugins/clock-ui`,
    ui: `${release}/plugins/clock-ui/ui.ts`,
  };
  const dirOf = (folder: string) => `${home}/user/plugins/${folder}`;
  const edit = (folder: string, more: Files) =>
    Effect.forEach(Object.entries(more), ([path, text]) => write(`${dirOf(folder)}/${path}`, text));
  return {
    root,
    release,
    // An effect of a plugin's own, which a page must not take in place of the release's.
    ownEffectFiles: {
      "node_modules/effect/package.json":
        '{ "name": "effect", "type": "module", "exports": { "./*": "./dist/*.js" } }',
      "node_modules/effect/dist/Effect.js": "export const succeed = 1;\n",
    } as Files,
    home,
    edit,
    // Writes a user's plugin @me/<folder> whose page half is ui.ts, or ui.tsx when it has one.
    user: (folder: string, more: Files) =>
      Effect.as(edit(folder, { "package.json": `{ "name": "@me/${folder}" }`, ...more }), {
        package: `@me/${folder}`,
        from: "user",
        dir: dirOf(folder),
        ui: `${dirOf(folder)}/${"ui.tsx" in more ? "ui.tsx" : "ui.ts"}`,
      } satisfies PagePlugin),
    // Saves a file once, in the next build, after Bun has read it.
    saveDuringBuild: (path: string, text: string) =>
      write(`${release}/plugins/ui/desktop/src/save.json`, JSON.stringify({ path, text })),
    build: (users: ReadonlyArray<PagePlugin>, version = "v1") =>
      buildPage({ home, release, version, plugins: [own, ...users] }),
    page: (id: string) =>
      Effect.flatMap(fs.readFileString(`${home}/page/${id}/page.json`), Schema.decodeEffect(Page)),
    content: (id: string) =>
      Effect.flatMap(
        fs.readFileString(`${home}/page/${id}/desktop/index.html`),
        Schema.decodeEffect(PageContent),
      ),
    // The phone's index.html is its shell's text, "phone " and the content.
    phoneContent: (id: string) =>
      Effect.flatMap(
        Effect.map(fs.readFileString(`${home}/page/${id}/phone/index.html`), (text) =>
          text.slice("phone ".length),
        ),
        Schema.decodeEffect(PageContent),
      ),
    // Runs the page in this process and answers the default export of each plugin in it, by package.
    run: (id: string) =>
      Effect.gen(function* () {
        const dir = `${home}/page/${id}/desktop`;
        yield* Effect.promise(() => import(`${dir}/page.js`));
        const { plugins } = yield* Effect.flatMap(
          fs.readFileString(`${dir}/index.html`),
          Schema.decodeEffect(PageContent),
        );
        const modules = yield* Effect.forEach(plugins, ({ package: pkg, entry }) =>
          Effect.promise(
            async (): Promise<readonly [string, Readonly<Record<string, unknown>>]> => [
              pkg,
              await import(`${dir}/${entry}`),
            ],
          ),
        );
        return Object.fromEntries(modules);
      }),
  };
});

export const services = BunServices.layer;
