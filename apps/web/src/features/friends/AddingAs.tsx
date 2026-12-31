import { useState } from "react";
import { getIdentity } from "../../shared/player/identity";
import { useCachedMe } from "../../shared/player/player";
import { AccountSheet, isSignedIn, useAccount } from "../account";

/**
 * Who a friend is added as, under Add friend, so the friendship lands on the right player: signed in, or a guest who
 * can sign in first (the sheet's sign-in comes back to this page).
 */
export function AddingAs() {
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const account = useAccount();
  const me = useCachedMe();
  const name = getIdentity().name || me?.name;
  if (isSignedIn(account)) return <p className="text-sm font-bold text-muted">Signed in as {name}</p>;
  return (
    <>
      <p className="text-sm font-bold text-muted">
        {name ? `Playing as ${name} (guest)` : "Playing as a guest"} ·{" "}
        <button type="button" onClick={() => setIsSheetOpen(true)} className="font-extrabold text-ink underline underline-offset-4">
          Sign in
        </button>
      </p>
      <AccountSheet open={isSheetOpen} onClose={() => setIsSheetOpen(false)} />
    </>
  );
}
