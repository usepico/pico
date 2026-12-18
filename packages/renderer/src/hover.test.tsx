// @vitest-environment happy-dom
import { Platform } from "react-native";
import { afterEach, expect, it, vi } from "vitest";
import { rgba } from "../test/daemon.tsx";
import { button, forgetHeard, recording } from "../test/recording.tsx";

afterEach(forgetHeard);

const hover = (element: HTMLElement, entering: boolean) =>
  element.dispatchEvent(
    new PointerEvent(entering ? "pointerover" : "pointerout", {
      bubbles: true,
      relatedTarget: document.body,
    }),
  );

it("draws a View's and a Pressable's hoverStyle while the pointer is over it, and the cursor its style names", async () => {
  const { screen } = await recording({
    t: "View",
    p: { style: { cursor: "grab" } },
    c: [
      {
        t: "View",
        p: {
          style: { backgroundColor: "#0000ff", cursor: "pointer" },
          hoverStyle: { backgroundColor: "#00ff00" },
        },
        c: ["row"],
      },
      {
        t: "Pressable",
        p: {
          onPress: { event: "hit" },
          label: "hit",
          style: { backgroundColor: "#0000ff" },
          hoverStyle: { backgroundColor: "#00ff00", cursor: "pointer" },
        },
      },
    ],
  });
  const hit = await button(screen.container, "hit");
  const row = [...screen.container.querySelectorAll<HTMLElement>("div")].find(
    (each) => each.style.cursor === "pointer" && each.textContent === "row",
  );
  if (row === undefined) throw new Error("no row");
  expect(row.parentElement?.style.cursor).toBe("grab");
  for (const element of [row, hit]) {
    expect(element.style.backgroundColor).toBe(rgba("#0000ff"));
    hover(element, true);
    await vi.waitFor(() => expect(element.style.backgroundColor).toBe(rgba("#00ff00")));
    hover(element, false);
    await vi.waitFor(() => expect(element.style.backgroundColor).toBe(rgba("#0000ff")));
  }
  hover(hit, true);
  await vi.waitFor(() => expect(hit.style.cursor).toBe("pointer"));
  screen.unmount();
});

it("draws a tree's cursor and hoverStyle on the web and neither on iOS", async () => {
  const row = (text: string) => ({
    t: "View",
    p: {
      style: { backgroundColor: "#0000ff", cursor: "pointer" },
      hoverStyle: { backgroundColor: "#00ff00" },
    },
    c: [text],
  });
  const hovered = async () => {
    const { screen, redraw } = await recording(row("row"));
    const drawn = await vi.waitFor(() => {
      const found = [...screen.container.querySelectorAll<HTMLElement>("div")].find(
        (each) => each.textContent === "row" && each.style.backgroundColor !== "",
      );
      if (found === undefined) throw new Error("no row");
      return found;
    });
    hover(drawn, true);
    // The redraw commits after any state the hover set, so its text shows the hover was handled.
    redraw(row("row again"));
    await vi.waitFor(() => expect(drawn.textContent).toBe("row again"));
    const drawnStyle = [drawn.style.cursor, drawn.style.backgroundColor];
    screen.unmount();
    return drawnStyle;
  };
  expect(await hovered()).toEqual(["pointer", rgba("#00ff00")]);
  const os = Platform.OS;
  Reflect.set(Platform, "OS", "ios");
  try {
    expect(await hovered()).toEqual(["", rgba("#0000ff")]);
  } finally {
    Reflect.set(Platform, "OS", os);
  }
});

it("draws no hoverStyle for a pointer that left while the View had none", async () => {
  const row = (text: string, hovers: boolean) => ({
    t: "View",
    p: {
      style: { backgroundColor: "#0000ff" },
      ...(hovers ? { hoverStyle: { backgroundColor: "#00ff00" } } : {}),
    },
    c: [text],
  });
  const { screen, redraw } = await recording(row("row", true));
  const drawn = await vi.waitFor(() => {
    const found = [...screen.container.querySelectorAll<HTMLElement>("div")].find(
      (each) => each.textContent === "row" && each.style.backgroundColor !== "",
    );
    if (found === undefined) throw new Error("no row");
    return found;
  });
  hover(drawn, true);
  await vi.waitFor(() => expect(drawn.style.backgroundColor).toBe(rgba("#00ff00")));
  redraw(row("row plain", false));
  await vi.waitFor(() => expect(drawn.textContent).toBe("row plain"));
  hover(drawn, false);
  redraw(row("row again", true));
  await vi.waitFor(() => expect(drawn.textContent).toBe("row again"));
  expect(drawn.style.backgroundColor).toBe(rgba("#0000ff"));
  screen.unmount();
});
