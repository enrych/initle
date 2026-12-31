import { Link } from "react-router";
import { ROUTES } from "../../shared/routing/routes";
import { Logo } from "../../shared/ui/ui";
import { AccountButton } from "../account";

const FRIENDS_LABEL = "Friends & leaderboards";

/** The logo, then you: friends and leaderboards, and your avatar (your name, signing in and out). */
export function TopBar() {
  return (
    <header className="flex items-center justify-between gap-3">
      <Logo size="sm" />
      <nav aria-label="You" className="flex items-center gap-2">
        <Link
          to={ROUTES.friends}
          aria-label={FRIENDS_LABEL}
          title={FRIENDS_LABEL}
          className="flex size-11 items-center justify-center rounded-2xl border-[3px] border-outline bg-surface-2 text-xl transition hover:-translate-y-0.5"
        >
          <span aria-hidden>🏆</span>
        </Link>
        <AccountButton />
      </nav>
    </header>
  );
}
