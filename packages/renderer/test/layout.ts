import { vi } from "vitest";

interface Place {
  readonly x: number;
  readonly width: number;
}

// happy-dom lays nothing out, so the tests place each element: they set the offsets
// react-native-web measures an element by, and fire the onLayout react-native-web fires, which
// carries the element as its target.
export const move = (element: Element, { x, width }: Place) => {
  const offsets = { offsetLeft: x, offsetTop: 0, offsetWidth: width, offsetHeight: 20 };
  for (const [name, value] of Object.entries(offsets))
    Object.defineProperty(element, name, { value, configurable: true });
};

export const handlerOf = (element: Element): ((event: unknown) => void) | undefined => {
  const handler: unknown = Reflect.get(element, "__reactLayoutHandler");
  return typeof handler === "function" ? (event) => handler(event) : undefined;
};

export const layOut = (element: Element, place: Place) => {
  move(element, place);
  const handler = handlerOf(element);
  if (handler === undefined) throw new Error("the element takes no layout");
  handler({ nativeEvent: { layout: { ...place, y: 0, height: 20 }, target: element } });
};

// Lays a row out as a browser would, now and whenever its children change, and reports it as
// react-native-web does: onLayout fires for an element that is new or changed size, never for one
// that only moved.
const sizes = new WeakMap<Element, number>();
export const arrange = (content: Element, width: (child: Element) => number = () => 100) => {
  const report = (element: Element, place: Place) => {
    move(element, place);
    if (sizes.get(element) === place.width || handlerOf(element) === undefined) return;
    sizes.set(element, place.width);
    layOut(element, place);
  };
  const lay = () => {
    let x = 0;
    for (const child of content.children) {
      report(child, { x, width: width(child) });
      x += width(child);
    }
    report(content, { x: 0, width: x });
  };
  lay();
  const observer = new MutationObserver(lay);
  observer.observe(content, { childList: true });
  return { lay, stop: () => observer.disconnect() };
};

export const textOf = (container: HTMLElement, text: string) =>
  vi.waitFor(() => {
    const found = [...container.querySelectorAll("*")].find(
      (element) => element.children.length === 0 && element.textContent === text,
    );
    if (found === undefined) throw new Error(`no ${text}`);
    return found;
  });
