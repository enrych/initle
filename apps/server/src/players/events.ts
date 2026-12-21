// What other features hear about players. The leaderboards (daily/boards.ts) listen, so this feature never imports them.
type Listener = () => void;
const shownChangeListeners = new Set<Listener>();

/** Call `listener` whenever what the boards show of a player changes here: name, avatar, hidden, or deleted. */
export function onShownPlayerChange(listener: Listener): void {
  shownChangeListeners.add(listener);
}

export function publishShownPlayerChange(): void {
  for (const listener of shownChangeListeners) listener();
}
