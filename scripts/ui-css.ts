import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import { type Declaration, type Rule, type SupportsCondition, transform } from "lightningcss";
import {
  colorFunctionProblem,
  colorFunctions,
  colorRule,
  colorText,
  foreignMixArgument,
  isNamedColor,
  themeSafe,
  unresolvedColors,
} from "./ui-css-colors.ts";
import { protoClass, reachesHost, selectorText, subjectOf } from "./ui-css-selectors.ts";

export interface ModuleCss {
  readonly classes: Readonly<Record<string, string>>;
  readonly code: string;
}

export const cssFile = /\.css$/iu;

export const moduleCssFile = /\.module\.css$/iu;

export const plainCssProblem = (file: string, importedAt: string) =>
  `${importedAt} imports ${file}, which is plain CSS and would style all of pico; a UI may import only CSS Modules, so name it *.module.css`;

export const importLine = (source: string, specifier: string): number => {
  const index = ['"', "'", "`"]
    .map((quote) => source.indexOf(`${quote}${specifier}${quote}`))
    .filter((i) => i >= 0)
    .reduce((min, i) => Math.min(min, i), Number.POSITIVE_INFINITY);
  return Number.isFinite(index) ? source.slice(0, index).split("\n").length : 1;
};

const allowedAtRules = "@media, @container, @supports, @keyframes and @starting-style";

const atRuleNames: Readonly<Record<string, string>> = {
  "layer-block": "@layer",
  "layer-statement": "@layer",
  "moz-document": "@-moz-document",
  nesting: "@nest",
};

const allowedRules = new Set<Rule["type"]>([
  "style",
  "nested-declarations",
  "media",
  "container",
  "supports",
  "keyframes",
  "starting-style",
]);

const namesProperties = new Set(["transition", "transition-property", "will-change"]);

const propertyName = (declaration: Declaration): string => {
  switch (declaration.property) {
    case "custom":
      return declaration.value.name;
    case "unparsed":
      return declaration.value.propertyId.property;
    default:
      return declaration.property;
  }
};

const assetRule = "a UI bundle ships no assets, so plugin CSS cannot load files";

const isPosition = (value: unknown): value is { readonly line: number; readonly column: number } =>
  Predicate.hasProperty(value, "line") &&
  Predicate.isNumber(value.line) &&
  Predicate.hasProperty(value, "column") &&
  Predicate.isNumber(value.column);

const locOf = (rule: Rule) => {
  const value: unknown = "value" in rule ? rule.value : undefined;
  return Predicate.hasProperty(value, "loc") && isPosition(value.loc) ? value.loc : undefined;
};

const atRuleName = (rule: Rule) =>
  rule.type === "unknown" ? `@${rule.value.name}` : (atRuleNames[rule.type] ?? `@${rule.type}`);

const classPattern = (plugin: string, file: string) =>
  `${plugin.replace(/^@/u, "").replaceAll(/[^\w-]/gu, "_")}__${new Bun.CryptoHasher("sha256").update(`${plugin}\0${file}`).digest("hex").slice(0, 16)}_[local]`;

const protoRule = "the name __proto__ cannot be a property of the styles object; rename it";

const supportsDeclarations = (
  condition: SupportsCondition,
): ReadonlyArray<{ readonly property: string; readonly value: string }> => {
  switch (condition.type) {
    case "not":
      return supportsDeclarations(condition.value);
    case "and":
    case "or":
      return condition.value.flatMap(supportsDeclarations);
    case "declaration":
      return [{ property: condition.propertyId.property, value: condition.value }];
    case "selector":
    case "unknown":
      return [];
  }
};

export const compileModuleCss = (
  plugin: string,
  file: string,
  source: string,
): Result.Result<ModuleCss, ReadonlyArray<string>> => {
  const problems: Array<string> = [];
  const rules: Array<Rule> = [];
  const properties: Array<string> = [];
  const at = (line: number, column: number) => `${file}:${line}:${column}`;
  const here = () => {
    const loc = rules.findLast((rule) => locOf(rule) !== undefined);
    const found = loc === undefined ? undefined : locOf(loc);
    // lightningcss counts rule lines from 0, and url and error lines from 1.
    return found === undefined ? file : at(found.line + 1, found.column);
  };
  let result: ReturnType<typeof transform>;
  try {
    result = transform({
      filename: file,
      code: new TextEncoder().encode(source),
      minify: true,
      cssModules: { pattern: classPattern(plugin, file) },
      visitor: {
        Rule: (rule) => {
          rules.push(rule);
          if (rule.type === "keyframes" && rule.value.name.value === "__proto__") {
            problems.push(`${here()}: @keyframes __proto__: ${protoRule}`);
          }
          // lightningcss keeps the value of an @supports declaration as text, so it is checked as a
          // declaration of a rule of its own.
          if (rule.type === "supports") {
            for (const { property, value } of supportsDeclarations(rule.value.condition)) {
              const declared = compileModuleCss(plugin, "supports", `.a{${property}:${value}}`);
              if (Result.isFailure(declared))
                for (const problem of declared.failure)
                  problems.push(
                    `${here()}: in @supports (${property}: ${value}): ${problem.replace(/^supports(?::\d+:\d+)?: /u, "")}`,
                  );
            }
          }
          if (!allowedRules.has(rule.type)) {
            problems.push(
              `${here()}: ${atRuleName(rule)} is not allowed in plugin CSS; it may use only ${allowedAtRules}`,
            );
          }
        },
        RuleExit: () => {
          rules.pop();
        },
        Selector: (selector) => {
          const text = selectorText(selector);
          const host = reachesHost(selector);
          if (host !== undefined) {
            problems.push(
              `${here()}: the selector "${text}" uses ${host}, which reaches outside this plugin`,
            );
            return;
          }
          if (protoClass(selector)) {
            problems.push(
              `${here()}: the selector "${text}" uses the class .__proto__: ${protoRule}`,
            );
          }
          const nested = rules.filter((rule) => rule.type === "style").length > 1;
          const subject = subjectOf(selector, nested);
          if (subject._tag === "NoClass") {
            problems.push(
              `${here()}: the selector "${text}" has no class of its own outside :not(), :is(), :where() and :has(), so it could match pico's or another plugin's elements; add a class from this file`,
            );
          } else if (subject._tag === "Beside") {
            problems.push(
              `${here()}: the selector "${text}" ends after "${subject.combinator}" on an element with no class of its own, so it could match pico's elements beside this plugin's; give that element a class from this file`,
            );
          }
        },
        Color: (color) => {
          if (!themeSafe(color)) {
            problems.push(`${here()}: the color ${colorText(color)} is a literal; ${colorRule}`);
          }
        },
        Declaration: (declaration) => {
          properties.push(propertyName(declaration).toLowerCase());
          if (declaration.property === "composes" && declaration.value.from != null) {
            const { from, loc, names } = declaration.value;
            problems.push(
              `${at(loc.line, loc.column)}: composes ${names.join(" ")} from ${from.type === "file" ? from.value : from.type}; composes may name only classes in the same file`,
            );
          }
          for (const name of unresolvedColors(declaration)) {
            problems.push(`${here()}: ${colorFunctionProblem(name)}`);
          }
        },
        DeclarationExit: () => {
          properties.pop();
        },
        Token: {
          ident: (token) => {
            const property = properties.at(-1);
            if (property !== undefined && namesProperties.has(property)) return;
            if (isNamedColor(token.value.toLowerCase())) {
              problems.push(`${here()}: the color ${token.value} is a literal; ${colorRule}`);
            }
          },
        },
        Url: (url) => {
          problems.push(`${at(url.loc.line, url.loc.column)}: url(${url.url}): ${assetRule}`);
        },
        Image: (image) => {
          if (image.type === "image-set") problems.push(`${here()}: image-set(): ${assetRule}`);
        },
        Function: (fn) => {
          const name = fn.name.toLowerCase();
          if (/^(?:-webkit-)?image-set$|^src$|^url$/u.test(name)) {
            problems.push(`${here()}: ${name}(): ${assetRule}`);
          }
          if (colorFunctions.has(name)) problems.push(`${here()}: ${colorFunctionProblem(name)}`);
          if (
            name === "attr" &&
            fn.arguments.some(
              (argument) =>
                argument.type === "function" && argument.value.name.toLowerCase() === "type",
            )
          ) {
            problems.push(
              `${here()}: attr() with type() reads a value such as a color from the page; plugin CSS may use attr() only to read text, as in content: attr(data-label)`,
            );
          }
          if (name === "color-mix" && fn.arguments.some(foreignMixArgument)) {
            problems.push(
              `${here()}: color-mix() may mix only theme variables, transparent, currentColor and other color-mix() with percentages; ${colorRule}`,
            );
          }
        },
      },
    });
  } catch (error) {
    const loc = Predicate.hasProperty(error, "loc") ? error.loc : undefined;
    const where = isPosition(loc) ? at(loc.line, loc.column) : file;
    return Result.fail([`${where}: ${error instanceof Error ? error.message : String(error)}`]);
  }
  const classes: Record<string, string> = {};
  for (const [local, { name, composes }] of Object.entries(result.exports ?? {})) {
    classes[local] = [
      name,
      ...composes.flatMap((each) => (each.type === "local" ? [each.name] : [])),
    ].join(" ");
  }
  return problems.length > 0
    ? Result.fail([...new Set(problems)])
    : Result.succeed({ classes, code: new TextDecoder().decode(result.code) });
};
