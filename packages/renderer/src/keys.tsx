import { type ReactNode, useContext, useLayoutEffect, useRef } from "react";
import { Platform } from "react-native";
import { tinykeys } from "tinykeys";
import type { DeviceTree, KeyPress } from "@usepico/ui-api";
import { DispatchContext } from "./context.ts";
import { type Measured, useBoxless } from "./scroll.tsx";

type Binding = Extract<DeviceTree, { readonly t: "Keys" }>["p"]["bindings"][number];

// The elements tinykeys' default ignore treats as text entry.
const editable = "[contenteditable],input,select,textarea";

const inInput = (event: KeyboardEvent) =>
  event.target instanceof Element && event.target.matches(editable);

const modifiers = ["Shift", "Meta", "Alt", "Control"] as const;

// tinykeys matches no press while a modifier the binding does not name is held, so releasing a bare
// modifier lists the others as optional.
const pattern = ({ keys, on }: Binding): string => {
  const released = on === "keyup" ? modifiers.find((each) => each === keys.trim()) : undefined;
  if (released === undefined) return keys;
  const others = modifiers.filter((each) => each !== released).map((each) => `[${each}]`);
  return [...others, released].join("+");
};

interface Group {
  readonly on: "keydown" | "keyup";
  readonly inInputs: boolean;
  readonly bindings: Array<Binding>;
}

// tinykeys takes one event type and one ignore per listener, so bindings share a listener when they
// share both.
const groupsOf = (bindings: ReadonlyArray<Binding>): ReadonlyArray<Group> => {
  const groups = new Map<string, Group>();
  for (const binding of bindings) {
    const on = binding.on ?? "keydown";
    const inInputs = binding.inInputs ?? false;
    const id = `${on} ${inInputs}`;
    const group = groups.get(id) ?? { on, inInputs, bindings: [] };
    group.bindings.push(binding);
    groups.set(id, group);
  }
  return [...groups.values()];
};

export const Keys = ({
  bindings,
  onLayout,
  children,
}: {
  readonly bindings: ReadonlyArray<Binding>;
  readonly onLayout: Measured | undefined;
  readonly children: ReactNode;
}) => {
  useBoxless(onLayout, true);
  const dispatch = useContext(DispatchContext);
  const send = useRef(dispatch);
  send.current = dispatch;
  const key = JSON.stringify(bindings);
  useLayoutEffect(() => {
    if (Platform.OS !== "web") return;
    const stops = groupsOf(bindings).map(({ on, inInputs, bindings: group }) => {
      const handlers: Record<string, (event: KeyboardEvent) => void> = {};
      for (const binding of group) {
        const keys = pattern(binding);
        handlers[keys] = (event) => {
          event.preventDefault();
          const press: KeyPress = { key: event.key, repeat: event.repeat };
          for (const each of group) if (pattern(each) === keys) send.current?.(each.event, press);
        };
      }
      return tinykeys(window, handlers, {
        event: on,
        ignore: (event) => event.isComposing || (!inInputs && inInput(event)),
      });
    });
    return () => {
      for (const stop of stops) stop();
    };
  }, [key]);
  return <>{children}</>;
};
