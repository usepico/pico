import type { Selector, SelectorComponent } from "lightningcss";

const combinators: Readonly<Record<string, string>> = {
  descendant: " ",
  child: " > ",
  "next-sibling": " + ",
  "later-sibling": " ~ ",
};

const componentText = (component: SelectorComponent): string => {
  switch (component.type) {
    case "combinator":
      return combinators[component.value] ?? ` ${component.value} `;
    case "universal":
      return "*";
    case "type":
      return component.name;
    case "id":
      return `#${component.name}`;
    case "class":
      return `.${component.name}`;
    case "nesting":
      return "&";
    case "attribute":
      return `[${component.name}]`;
    case "pseudo-class": {
      const nested = nestedSelectors(component);
      return nested.length === 0
        ? `:${component.kind}`
        : `:${component.kind}(${nested.map(selectorText).join(", ")})`;
    }
    case "pseudo-element":
      return `::${component.kind}`;
    default:
      return "";
  }
};

export const selectorText = (selector: Selector): string => selector.map(componentText).join("");

function nestedSelectors(component: SelectorComponent): ReadonlyArray<Selector> {
  if (component.type === "pseudo-element") {
    return "selector" in component ? [component.selector] : [];
  }
  if (component.type !== "pseudo-class") return [];
  switch (component.kind) {
    case "not":
    case "where":
    case "is":
    case "any":
    case "has":
      return component.selectors;
    case "host":
      return component.selectors === null || component.selectors === undefined
        ? []
        : [component.selectors];
    case "nth-child":
    case "nth-last-child":
      return component.of ?? [];
    case "local":
    case "global":
      return [component.selector];
    default:
      return [];
  }
}

export const reachesHost = (selector: Selector): string | undefined => {
  for (const component of selector) {
    if (component.type === "type" && ["html", "body"].includes(component.name.toLowerCase())) {
      return component.name.toLowerCase();
    }
    if (component.type === "pseudo-class" && component.kind === "root") return ":root";
    if (component.type === "pseudo-class" && component.kind === "global") return ":global()";
    for (const inner of nestedSelectors(component)) {
      const found = reachesHost(inner);
      if (found !== undefined) return found;
    }
  }
  return undefined;
};

const staysInside = new Set(["descendant", "child"]);

type Subject =
  | { readonly _tag: "Local" }
  | { readonly _tag: "NoClass" }
  | { readonly _tag: "Beside"; readonly combinator: string };

export const subjectOf = (selector: Selector, nested: boolean): Subject => {
  let subject: Subject = { _tag: "NoClass" };
  for (const component of selector) {
    if (component.type === "class" || (nested && component.type === "nesting")) {
      subject = { _tag: "Local" };
    } else if (
      component.type === "combinator" &&
      subject._tag === "Local" &&
      !staysInside.has(component.value)
    ) {
      subject = { _tag: "Beside", combinator: componentText(component).trim() };
    }
  }
  return subject;
};

export const protoClass = (selector: Selector): boolean =>
  selector.some(
    (component) =>
      (component.type === "class" && component.name === "__proto__") ||
      nestedSelectors(component).some(protoClass),
  );
