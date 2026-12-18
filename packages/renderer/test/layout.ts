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

// Lays a row out as a browser would, now and whenever its children change, with a child's margin on
// both its sides, and reports it as react-native-web does: onLayout fires for an element that is
// new or changed size, never for one that only moved.
const sizes = new WeakMap<Element, number>();
export const arrange = (
  content: Element,
  width: (child: Element) => number = () => 100,
  margin: (child: Element) => number = () => 0,
) => {
  const report = (element: Element, place: Place) => {
    move(element, place);
    if (sizes.get(element) === place.width || handlerOf(element) === undefined) return;
    sizes.set(element, place.width);
    layOut(element, place);
  };
  const lay = () => {
    let x = 0;
    for (const child of content.children) {
      x += margin(child);
      report(child, { x, width: width(child) });
      x += width(child) + margin(child);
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

// Lays out every element under root as nested Views in rows, or in columns, would be: an element
// takes the length lengthOf gives it, else a leaf takes 80 and any other element the sum of its
// children's. It places each element in its parent and reports it as react-native-web does.
export const arrangeDeep = (
  root: Element,
  horizontal: boolean,
  lengthOf: (element: Element) => number | undefined,
) => {
  const lengths = new WeakMap<Element, number>();
  const place = (element: Element, at: number, length: number) => {
    const layout = horizontal
      ? { x: at, y: 0, width: length, height: 20 }
      : { x: 0, y: at, width: 100, height: length };
    const offsets = {
      offsetLeft: layout.x,
      offsetTop: layout.y,
      offsetWidth: layout.width,
      offsetHeight: layout.height,
      offsetParent: element.parentElement,
    };
    for (const [name, value] of Object.entries(offsets))
      Object.defineProperty(element, name, { value, configurable: true });
    const handler = handlerOf(element);
    if (lengths.get(element) === length || handler === undefined) return;
    lengths.set(element, length);
    handler({ nativeEvent: { layout, target: element } });
  };
  const lay = (element: Element, at: number): number => {
    let end = 0;
    for (const child of element.children) end += lay(child, end);
    const length = lengthOf(element) ?? (element.children.length === 0 ? 80 : end);
    place(element, at, length);
    return length;
  };
  const all = () => {
    lay(root, 0);
  };
  all();
  const observer = new MutationObserver(all);
  observer.observe(root, { childList: true, subtree: true });
  return { lay: all, stop: () => observer.disconnect() };
};

// react-native-web measures on a timer, which a test that checks nothing scrolled runs by hand.
export const timed = () => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
