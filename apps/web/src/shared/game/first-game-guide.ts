import { useState } from "react";
import { store } from "../storage/storage";

/** Set once this device's player has been through (or closed) the guide before their first game. */
export const GUIDE_SEEN_KEY = "initle:guideSeen";

/** The guide before the first game: open until this device has seen it once, then never again on its own. */
export function useFirstGameGuide(): { isOpen: boolean; close: () => void } {
  const [isOpen, setIsOpen] = useState(() => !store.get(GUIDE_SEEN_KEY, false));
  const close = () => {
    store.set(GUIDE_SEEN_KEY, true);
    setIsOpen(false);
  };
  return { isOpen, close };
}
