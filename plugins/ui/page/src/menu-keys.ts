// Moves the focus among the buttons of a menu with the arrow keys, wrapping at both ends, and to the first and the last
// with Home and End.
export const moveByKeys = (menu: HTMLElement) =>
  menu.addEventListener("keydown", (event) => {
    const items = [...menu.querySelectorAll("button")];
    const at = items.indexOf(document.activeElement as HTMLButtonElement);
    const target = (() => {
      switch (event.key) {
        case "ArrowDown":
          return items[(at + 1) % items.length];
        case "ArrowUp":
          return items[(at - 1 + items.length) % items.length];
        case "Home":
          return items[0];
        case "End":
          return items.at(-1);
        default:
          return undefined;
      }
    })();
    if (target === undefined) return;
    event.preventDefault();
    target.focus();
  });
