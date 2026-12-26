// What other features hear about players. The leaderboards (daily/boards.ts) listen, so this feature never imports
// them. Published by whatever changes how a player is shown: their profile and their deletion (players.ts), and the
// photo of their sign-in (auth/identity-profile.ts).
type Listener = () => void;
const shownChangeListeners = new Set<Listener>();

/**
 * Call `listener` whenever what the boards show of a player changes: their name, their avatar (the emoji, the photo, or
 * which of the two they show), hidden, or deleted.
 */
export function onShownPlayerChange(listener: Listener): void {
  shownChangeListeners.add(listener);
}

export function publishShownPlayerChange(): void {
  for (const listener of shownChangeListeners) listener();
}
