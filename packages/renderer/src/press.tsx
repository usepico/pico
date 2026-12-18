import { type ReactNode, useCallback, useRef, useState } from "react";
import { type LayoutChangeEvent, Platform, Pressable, View } from "react-native";
import type { Modifiers, ViewStyle } from "@usepico/ui-api";
import type { Bound } from "./gestures.ts";
import { resolveStyle, useTheme } from "./theme.tsx";

interface Held {
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly ctrlKey: boolean;
}

const modifiersOf = (event: Held): Modifiers => ({
  meta: event.metaKey,
  shift: event.shiftKey,
  alt: event.altKey,
  ctrl: event.ctrlKey,
});

const noModifiers: Modifiers = { meta: false, shift: false, alt: false, ctrl: false };

// The innermost Pressable claims a click, so the ones around it press nothing, and the click still
// bubbles on to React's root listener, which a Switch or TextInput inside needs.
const claimed = new WeakSet<Event>();
const claim = (event: Event) => {
  if (claimed.has(event)) return false;
  claimed.add(event);
  return true;
};
const inControl = ({ target }: Event) =>
  target instanceof Element && target.closest("input, textarea, select") !== null;

interface Props {
  readonly onPress: (modifiers: Modifiers) => void;
  readonly disabled: boolean;
  readonly label: string | undefined;
  readonly style: ViewStyle | undefined;
  readonly pressedStyle: ViewStyle | undefined;
  readonly hoverStyle: ViewStyle | undefined;
  readonly bound: Bound | undefined;
  readonly onLayout: ((event: LayoutChangeEvent) => void) | undefined;
  readonly children: ReactNode;
}

// react-native-web's Pressable never presses on an ⌥-click, and macOS sends a ⌃-click as a
// contextmenu event with no click. react-native-web draws role="button" as a <button>, which the
// browser clicks on Enter and Space.
const WebPress = ({
  onPress,
  disabled,
  label,
  style,
  pressedStyle,
  hoverStyle,
  bound,
  onLayout,
  children,
}: Props) => {
  const theme = useTheme();
  const [pressed, setPressed] = useState(false);
  const [hovered, setHovered] = useState(false);
  const release = () => setPressed(false);
  const latest = useRef({ onPress, disabled });
  latest.current = { onPress, disabled };
  // react-native's View types give onClick a touch event and omit onContextMenu, so the element
  // gets its mouse and key listeners directly.
  const listen = useCallback((element: unknown) => {
    if (!(element instanceof HTMLElement)) return;
    const click = (event: MouseEvent) => {
      if (!claim(event) || latest.current.disabled || inControl(event)) return;
      latest.current.onPress(modifiersOf(event));
    };
    const contextMenu = (event: MouseEvent) => {
      if (!event.ctrlKey || event.button !== 0 || !claim(event)) return;
      if (latest.current.disabled || inControl(event)) return;
      event.preventDefault();
      latest.current.onPress(modifiersOf(event));
    };
    const keyDown = (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") setPressed(!latest.current.disabled);
    };
    const keyUp = () => setPressed(false);
    element.addEventListener("click", click);
    element.addEventListener("contextmenu", contextMenu);
    element.addEventListener("keydown", keyDown);
    element.addEventListener("keyup", keyUp);
    element.addEventListener("blur", keyUp);
    return () => {
      element.removeEventListener("click", click);
      element.removeEventListener("contextmenu", contextMenu);
      element.removeEventListener("keydown", keyDown);
      element.removeEventListener("keyup", keyUp);
      element.removeEventListener("blur", keyUp);
    };
  }, []);
  const bind = bound?.ref;
  const ref = useCallback(
    (element: unknown) => {
      const stop = listen(element);
      bind?.(element);
      return () => {
        stop?.();
        bind?.(null);
      };
    },
    [bind],
  );
  const drawn = {
    ...style,
    ...(hovered ? hoverStyle : undefined),
    ...(pressed ? pressedStyle : undefined),
  };
  return (
    <View
      ref={ref}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      {...(label === undefined ? {} : { "aria-label": label })}
      onLayout={onLayout}
      style={resolveStyle(theme, drawn)}
      onPointerDown={(event) => {
        setPressed(!disabled && event.nativeEvent.button === 0);
        if (!disabled) bound?.onPointerDown?.(event);
      }}
      onPointerUp={release}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => {
        release();
        setHovered(false);
      }}
      onPointerCancel={release}
    >
      {children}
    </View>
  );
};

// A tap on iOS carries no modifiers.
const NativePress = ({
  onPress,
  disabled,
  label,
  style,
  pressedStyle,
  onLayout,
  children,
}: Props) => {
  const theme = useTheme();
  return (
    <Pressable
      role="button"
      disabled={disabled}
      {...(label === undefined ? {} : { "aria-label": label })}
      onLayout={onLayout}
      onPress={() => onPress(noModifiers)}
      style={({ pressed }) => resolveStyle(theme, pressed ? { ...style, ...pressedStyle } : style)}
    >
      {children}
    </Pressable>
  );
};

export const Press = (props: Props) =>
  Platform.OS === "web" ? <WebPress {...props} /> : <NativePress {...props} />;
