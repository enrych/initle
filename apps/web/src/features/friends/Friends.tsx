import { FRIEND_CODE_ALPHABET, FRIEND_CODE_LONG_LENGTH, FRIEND_CODE_SHORT_LENGTH, type FriendRow, type Leaderboard, type Me, type PendingSignIn, type Profile } from "@initle/core/client";
import { errorMessage } from "../../shared/ui/errorMessage";
import { sortByRecentlySeen } from "./FriendPicker";
import { FriendsToday, LeaderboardRow } from "./Leaderboard";
import { Avatar } from "../../shared/ui/Avatar";
import { NAME_MISSING, NameAvatarPicker } from "../../shared/ui/NameAvatarPicker";
import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { NotifyPrompt } from "../notifications/NotifyPrompt";
import { toast } from "../../shared/ui/Toasts";
import { Button, Card, Logo, Segmented, Spinner, Toggle } from "../../shared/ui/ui";
import { AccountButton } from "../account/Account";
import { type SignedIn, finishGoogle } from "../account/auth";
import { MergeConfirm } from "../account/MergeConfirm";
import { copyText, shareOrCopy } from "../../shared/share/share";
import { ensureProfile, savePlayerSettings } from "../../shared/player/player";
import { friendUrl, lastSeenLabel, social, todayLabel } from "./social";
import { getIdentity, saveIdentity } from "../../shared/player/identity";
import { ROUTES } from "../../shared/routing/routes";

const NOT_FRIEND_CODE_CHARS = new RegExp(`[^${FRIEND_CODE_ALPHABET}]`, "g");
const STREAK_BOARD_SIZE = 20;

function inviteText(me: Me) {
  return `Add me on Initle and let's play. My code: ${me.id}`;
}

export function FriendsPage() {
  const [tab, setTab] = useState<"Friends" | "Global">("Friends");
  const [me, setMe] = useState<Me | null>(null);
  const [rows, setRows] = useState<FriendRow[] | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [added, setAdded] = useState(false);
  const [pendingSignIn, setPendingSignIn] = useState<PendingSignIn | null>(null);
  const navigate = useNavigate();

  /** Signed in: say so, and go back to the page sign-in started from. True when leaving this page. */
  const signedIn = (google: SignedIn) => {
    toast(`Signed in. Playing as ${google.me.name}`, "good");
    if (!google.returnTo || google.returnTo === location.pathname) return false;
    void navigate(google.returnTo, { replace: true });
    return true;
  };

  const load = async () => {
    try {
      // Back from Google: adopt the signed-in player before ensureProfile sends this device's old name.
      const google = await finishGoogle();
      if (google?.ok && signedIn(google)) return;
      if (google && !google.ok && "message" in google) toast(google.message, "bad");
      if (google && !google.ok && "pending" in google) setPendingSignIn(google.pending);
      const m = await ensureProfile();
      setMe(m);
      const [f, b] = await Promise.all([social.friends(), social.leaderboard()]);
      setRows(f.players);
      setBoard(b);
    } catch (e) {
      setErr(errorMessage(e));
    }
  };
  useEffect(() => {
    void load();
  }, []);

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (code.length < FRIEND_CODE_SHORT_LENGTH || busy) return;
    setBusy(true);
    try {
      const res = await social.addFriend(code);
      toast(`${res.friend.name} added`, "good");
      setCode("");
      setAdded(true);
      setRows((await social.friends()).players);
    } catch (e) {
      toast(errorMessage(e), "bad");
    } finally {
      setBusy(false);
    }
  };

  const remove = async (r: FriendRow) => {
    if (!window.confirm(`Remove ${r.name} from your friends?`)) return;
    try {
      await social.removeFriend(r.id);
      setRows((rs) => rs?.filter((x) => x.id !== r.id) ?? null);
    } catch (e) {
      toast(errorMessage(e, "Couldn't remove that friend. Try again."), "bad");
    }
  };

  const invite = async () => {
    if (!me) return;
    const res = await shareOrCopy({ title: "Initle", text: inviteText(me), url: friendUrl(me.id) });
    if (res === "copied") toast("Invite link copied", "good");
  };

  const setHidden = async (hidden: boolean) => {
    try {
      setMe(await savePlayerSettings({ hidden }));
      setBoard(await social.leaderboard());
    } catch (e) {
      toast(errorMessage(e), "bad");
    }
  };

  if (err)
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-muted">{err}</p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </main>
    );

  const friends = rows ? sortByRecentlySeen(rows.filter((r) => !r.me)) : [];
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
      {pendingSignIn && (
        <MergeConfirm
          pending={pendingSignIn}
          onSignedIn={(google) => {
            setPendingSignIn(null);
            if (!signedIn(google)) void load();
          }}
          onCancelled={() => setPendingSignIn(null)}
        />
      )}
      <header className="flex items-center justify-between">
        <Link to="/" aria-label="Home">
          <Logo size="sm" />
        </Link>
        <div className="flex items-center gap-2">
          <Link to="/daily">
            <Button size="sm" variant="crack" className="whitespace-nowrap">
              Today's Daily
            </Button>
          </Link>
          <AccountButton compact />
        </div>
      </header>

      <Segmented label="Leaderboard" value={tab} options={["Friends", "Global"] as const} onChange={setTab} />

      {!me || !rows || !board ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-8 w-8" />
        </div>
      ) : tab === "Friends" ? (
        <>
          {friends.length > 0 && (
            <Card className="space-y-3">
              <h2 className="font-display text-xl">Today with friends</h2>
              <FriendsToday rows={rows} />
            </Card>
          )}
          <FriendList friends={friends} onRemove={remove} />

          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm text-muted">Your friend code</p>
                <button className="font-display text-3xl tracking-[0.2em]" onClick={() => copyText(me.id).then((ok) => ok && toast("Code copied", "good"))}>
                  {me.id}
                </button>
              </div>
              <Button onClick={invite}>Invite</Button>
            </div>
            <form onSubmit={add} className="flex gap-2">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.toUpperCase().replace(NOT_FRIEND_CODE_CHARS, "").slice(0, FRIEND_CODE_LONG_LENGTH))}
                placeholder="FRIEND CODE"
                aria-label="Friend code"
                autoCapitalize="characters"
                autoComplete="off"
                className="h-13 w-full rounded-2xl field px-4 text-center font-display text-xl tracking-[0.25em] placeholder:tracking-[0.1em]"
              />
              <Button type="submit" variant="secondary" disabled={busy || code.length < FRIEND_CODE_SHORT_LENGTH}>
                {busy ? <Spinner /> : "Add"}
              </Button>
            </form>
          </Card>

          {added && <NotifyPrompt />}
        </>
      ) : (
        <GlobalBoards board={board} me={me} onHiddenChange={setHidden} />
      )}
    </main>
  );
}

/** /f/:code, a friend's invite link. */
export function FriendInvitePage() {
  const code = (useParams().code ?? "").toUpperCase();
  const navigate = useNavigate();
  const [friend, setFriend] = useState<Profile | null>(null);
  const [missing, setMissing] = useState(false);
  const initial = getIdentity();
  const [name, setName] = useState(initial.name);
  const [avatar, setAvatar] = useState(initial.avatar);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    social
      .profile(code)
      .then(setFriend)
      .catch(() => setMissing(true));
    ensureProfile()
      .then((me) => me.id === code && navigate("/friends", { replace: true }))
      .catch(() => {});
  }, [code, navigate]);

  // This device's name may only arrive with startup (a suggested one), after the first render: take it once, when
  // the invite has loaded, so a player who clears the field to type a new name isn't refilled.
  useEffect(() => {
    if (friend) setName((typed) => typed || getIdentity().name);
  }, [friend]);

  const accept = async () => {
    if (!name.trim()) return toast(NAME_MISSING, "bad");
    setBusy(true);
    try {
      saveIdentity({ name: name.trim(), avatar });
      await ensureProfile();
      await social.addFriend(code);
      toast(`You and ${friend?.name ?? "your friend"} are now friends`, "good");
      navigate(ROUTES.friends);
    } catch (e) {
      toast(errorMessage(e), "bad");
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-5 px-4 py-8 safe-bottom">
      <Link to="/" className="self-center">
        <Logo />
      </Link>
      {missing ? (
        <Card className="space-y-3 text-center">
          <p className="font-display text-2xl">That invite link doesn't work</p>
          <p className="text-muted">Ask your friend to send it again.</p>
          <Link to="/">
            <Button>Play Initle</Button>
          </Link>
        </Card>
      ) : !friend ? (
        <Spinner className="mx-auto h-8 w-8" />
      ) : (
        <Card className="space-y-4 text-center">
          <Avatar avatar={friend.avatar} className="size-16 text-6xl" />
          <p className="font-display text-2xl">{friend.name} wants to be friends</p>
          <p className="text-muted">See each other's streaks and play together.{friend.streak > 1 ? ` ${friend.name} is on a 🔥 ${friend.streak}-day streak.` : ""}</p>
          <NameAvatarPicker name={name} avatar={avatar} onName={setName} onAvatar={setAvatar} />
          <Button size="lg" className="w-full" onClick={accept} disabled={busy}>
            {busy ? <Spinner /> : "Add friend"}
          </Button>
        </Card>
      )}
    </main>
  );
}

/** My friends, most recently seen first, each with their streak, Play and Remove. */
function FriendList({ friends, onRemove }: { friends: FriendRow[]; onRemove: (friend: FriendRow) => void }) {
  const now = Date.now();
  return (
    <Card className="space-y-2">
      <h1 className="font-display text-2xl">Friends</h1>
      {friends.length === 0 && <p className="text-muted">No friends yet. Send your link and you'll see each other's Daily results and streaks here.</p>}
      <ul className="divide-y divide-white/10">
        {friends.map((f) => (
          <li key={f.id} className="flex items-center gap-3 py-2">
            <Avatar avatar={f.avatar} className="size-8 text-2xl" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-extrabold">{f.name}</span>
              {f.lastSeen > 0 && <span className="block text-xs text-muted">{lastSeenLabel(f.lastSeen, now)}</span>}
            </span>
            <span className="text-sm text-muted">{f.streak > 0 ? `🔥 ${f.streak}` : ""} best {f.best}</span>
            <Link to={`/play?with=${f.id}`} className="px-1 text-lg" aria-label={`Play with ${f.name}`} title="Play with friends">
              ⚔️
            </Link>
            <button className="px-2 text-muted hover:text-bad" aria-label={`Remove ${f.name}`} onClick={() => onRemove(f)}>
              ✕
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Today's Daily's best games and my place, the longest streaks, and whether I show up on them. */
function GlobalBoards({ board, me, onHiddenChange }: { board: Leaderboard; me: Me; onHiddenChange: (hidden: boolean) => void }) {
  return (
    <>
      <Card className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h1 className="font-display text-2xl">Daily #{board.day}</h1>
          <span className="text-sm text-muted">{board.total} finished</span>
        </div>
        {board.me && !board.top.some((row) => row.me) && (
          <p className="text-sm font-bold">
            You're #{board.me.rank} of {board.total} today.
          </p>
        )}
        {board.top.length === 0 ? (
          <p className="text-muted">Nobody has finished today's Daily yet. Be first.</p>
        ) : (
          <ol className="space-y-2">
            {board.top.map((row) => (
              <LeaderboardRow key={row.id} rank={row.rank} avatar={row.avatar} name={row.name} me={row.me} right={todayLabel(row.found)} />
            ))}
          </ol>
        )}
      </Card>

      <Card className="space-y-3">
        <h2 className="font-display text-xl">Longest streaks</h2>
        {board.streaks.length === 0 ? (
          <p className="text-muted">No streaks yet.</p>
        ) : (
          <ol className="space-y-2">
            {board.streaks.slice(0, STREAK_BOARD_SIZE).map((s) => (
              <LeaderboardRow key={s.id} rank={s.rank} avatar={s.avatar} name={s.name} me={s.me} right={`🔥 ${s.streak}`} />
            ))}
          </ol>
        )}
      </Card>

      <Card>
        <Toggle checked={!me.hidden} onChange={(v) => onHiddenChange(!v)} label="Show me on global boards" description="Friends always see your results and streak." />
      </Card>
    </>
  );
}
