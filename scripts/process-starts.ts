import { bindings, escape, markerUse, type Source } from "./tier-source.ts";

const browserImports = [
  /^@pico\/plugin-browser(?:\/|$)/u,
  /^(?:@playwright\/test|playwright(?:-core)?|puppeteer(?:-core)?|electron)(?:\/|$)/u,
];
const spawnImports = new Set([
  "child_process",
  "node:child_process",
  "effect/process/ChildProcess",
]);
const bunSpawnNames = new Set(["$", "spawn", "spawnSync"]);
const spawnMarkers = ["__tiers_spawn__", "__tiers_spawnSync__", "__tiers_shell__"];
const bunValue = /__tiers_bun__(?!\s*\.\s*[\w$])/u;
const launchToken =
  /(?<![\w.-])(?:google chrome|chromium|chrome-headless-shell|firefox|safari)(?:-[\w-]*)?(?![\w/-]|\.(?!app\b))|electron\.app|--remote-debugging-(?:port|pipe)|--headless\b/iu;

export const spawnUse = (source: Source): string | undefined => {
  const imported = source.imports.find((specifier) => spawnImports.has(specifier));
  if (imported !== undefined) return `imports ${imported}`;
  const fromBun = bindings(source.code).find(
    ({ module, imported }) =>
      module === "bun" &&
      (bunSpawnNames.has(imported) || imported === "*" || imported === "default"),
  );
  if (fromBun !== undefined)
    return bunSpawnNames.has(fromBun.imported)
      ? `imports ${fromBun.imported} from bun`
      : "imports bun as a whole";
  const global = markerUse(source, spawnMarkers);
  if (global !== undefined) return global;
  return bunValue.test(source.code) ? "reads Bun as a value" : undefined;
};

const callText = (code: string, open: number): string => {
  if (code[open] === "`") {
    const close = code.slice(open + 1).search(/(?<!\\)`/u);
    return code.slice(open, close === -1 ? undefined : open + close + 2);
  }
  let depth = 0;
  let quote: string | undefined;
  for (let i = open; i < code.length; i++) {
    const char = code[i];
    if (quote !== undefined) {
      if (char === "\\") i++;
      else if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return code.slice(open, i + 1);
  }
  return code.slice(open);
};

const literal =
  /\b(?:const|let|var)\s+([\w$]+)\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`[^`]*`|\[[^[\]]*\])/gu;
const notMember = "(?![\\w$])(?!\\s*[.[])";

const withConstants = (text: string, constants: ReadonlyMap<string, string>): string => {
  let expanded = text;
  const used = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, value] of constants) {
      if (
        used.has(name) ||
        !new RegExp(`(?<![\\w$.])${escape(name)}(?![\\w$])`, "u").test(expanded)
      )
        continue;
      used.add(name);
      expanded += ` ${value}`;
      grew = true;
    }
  }
  return expanded;
};

const bunCallees = (code: string): readonly string[] => [
  ...spawnMarkers,
  "__tiers_bun__\\s*\\[[^\\]]*\\]",
  ...[...code.matchAll(new RegExp(`\\{([^}]*)\\}\\s*=\\s*__tiers_bun__${notMember}`, "gu"))]
    .flatMap(([, names = ""]) => names.split(","))
    .map((part) => part.trim().split(/\s*:\s*/u))
    .filter(([name = ""]) => bunSpawnNames.has(name))
    .map(([name = "", local = name]) => escape(local)),
  ...[
    ...code.matchAll(
      new RegExp(`\\b(?:const|let|var)\\s+([\\w$]+)\\s*=\\s*__tiers_bun__${notMember}`, "gu"),
    ),
  ].flatMap(([, local = ""]) => [
    `${escape(local)}\\.[\\w$]+`,
    `${escape(local)}\\s*\\[[^\\]]*\\]`,
  ]),
  ...[
    ...code.matchAll(
      /\b(?:const|let|var)\s+([\w$]+)\s*=\s*__tiers_(?:spawn|spawnSync|shell)__(?![\w$])/gu,
    ),
  ].map(([, local = ""]) => escape(local)),
];

const launchUse = (source: Source): string | undefined => {
  const callees = [
    ...bunCallees(source.code),
    ...bindings(source.code).flatMap(({ module, imported, local }) =>
      spawnImports.has(module) || module === "bun"
        ? imported === "*" || imported === "default"
          ? [`${escape(local)}\\.[\\w$]+`]
          : module === "bun" && !bunSpawnNames.has(imported)
            ? []
            : [escape(local)]
        : [],
    ),
  ];
  const constants = new Map(
    [...source.codeWithLiterals.matchAll(literal)].map(([, name = "", value = ""]) => [
      name,
      value,
    ]),
  );
  const call = new RegExp(`(?<![\\w$.])(?:${callees.join("|")})\\s*(?=[(\`])`, "gu");
  for (const match of source.code.matchAll(call)) {
    const open = match.index + match[0].length;
    const first = callText(source.codeWithLiterals, open);
    const args =
      source.codeWithLiterals[open + first.length] === "`"
        ? first + callText(source.codeWithLiterals, open + first.length)
        : first;
    const token = launchToken.exec(withConstants(args, constants))?.[0];
    if (token !== undefined) return `spawns ${token}`;
  }
  return undefined;
};

export const browserUse = (source: Source): string | undefined => {
  const hit = source.imports.find((specifier) => browserImports.some((re) => re.test(specifier)));
  return hit !== undefined ? `imports ${hit}` : launchUse(source);
};
