import { useSyncExternalStore } from "react";

/**
 * Which icons `Icon` draws: the kit's own set ("own"), or Phosphor's regular weight ("phosphor", `phosphor.ts`) for
 * the names it has a match for. On <html> as `data-icons` while Phosphor is on, so a page set before the first paint
 * (the web app's index.html) starts in it.
 */
export type IconSet = "own" | "phosphor";

const listeners = new Set<() => void>();
const read = (): IconSet =>
  typeof document !== "undefined" && document.documentElement.dataset.icons === "phosphor" ? "phosphor" : "own";
let current: IconSet = read();

export function setIconSet(set: IconSet) {
  if (typeof document !== "undefined") {
    if (set === "phosphor") document.documentElement.dataset.icons = "phosphor";
    else delete document.documentElement.dataset.icons;
  }
  if (set === current) return;
  current = set;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useIconSet = (): IconSet =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => "own",
  );
