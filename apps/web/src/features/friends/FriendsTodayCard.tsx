import type { FriendRow } from "@initle/core/client";
import { useEffect, useState } from "react";
import { Link } from "react-router";
import { ensureProfile } from "../../shared/player/player";
import { ROUTES } from "../../shared/routing/routes";
import { Card } from "../../shared/ui/ui";
import { FriendsToday } from "./Leaderboard";
import { social } from "./social";

/** How many rows the card lists, mine included; the Friends page has them all. */
const FRIENDS_SHOWN = 6;
const LINK_CLASS = "text-sm font-bold text-muted underline-offset-4 hover:text-ink hover:underline";

/**
 * Under the Daily's names: how my friends did on today's Daily, counts only, with me in my place; without friends
 * yet, a line to add some. Left out when it can't load.
 */
export function FriendsTodayCard() {
  const rows = useFriendsToday();
  if (!rows) return null;
  const hasFriends = rows.length > 1;
  return (
    <Card className="space-y-3">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-xl">Your friends today</h2>
        {hasFriends && (
          <Link to={ROUTES.friends} className={LINK_CLASS}>
            Leaderboards →
          </Link>
        )}
      </div>
      {hasFriends ? (
        <FriendsToday rows={rows} limit={FRIENDS_SHOWN} />
      ) : (
        <p className="text-sm text-muted">
          No friends yet.{" "}
          <Link to={ROUTES.friends} className={LINK_CLASS}>
            Add friends →
          </Link>
        </p>
      )}
    </Card>
  );
}

/** Me and my friends with our games of today's Daily: null while loading, or when it can't load. */
function useFriendsToday(): FriendRow[] | null {
  const [rows, setRows] = useState<FriendRow[] | null>(null);
  useEffect(() => {
    ensureProfile()
      .then(() => social.friends())
      .then((friends) => setRows(friends.players))
      .catch(() => setRows(null));
  }, []);
  return rows;
}
