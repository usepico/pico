// Control on a Mac turns a click into a right click, so there Command counts only without it.
export const isMod = ({ ctrl, meta }: { readonly ctrl: boolean; readonly meta: boolean }) =>
  navigator.platform.startsWith("Mac") ? meta && !ctrl : ctrl;
