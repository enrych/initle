import { CONFIG, FACEOFF, type FaceoffPuzzle, type FaceoffSummary, type FaceoffTurn } from "@initle/core/client";
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { AccountButton } from "../components/Account";
import { Board } from "../components/Board";
import { usePacks } from "../components/GameSettings";
import { PackPicker } from "../components/PackPicker";
import { toast } from "../components/Toasts";
import { Button, Card, Logo, Modal, Segmented, Spinner, Stamp } from "../components/ui";
import { cn } from "../lib/cn";
import { confetti } from "../lib/confetti";
import { FACEOFF_SETUP_KEY, faceoffs, minutes, myTurn } from "../lib/faceoff";
import { connectHub, useHub } from "../lib/hub";
import { ensureProfile, social, type FriendRow, type Me } from "../lib/social";
import { sfx } from "../lib/sound";
import { store } from "../lib/storage";
import { StagePips } from "../screens/Play";

function seen(lastSeen: number | undefined): string {
  if (!lastSeen) return "";
  const m = Math.floor((Date.now() - lastSeen) / 60_000);
  if (m < 2) return "just now";
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h ago` : `${Math.floor(h / 24)}d ago`;
}

/** Online friends first, then whoever was around most recently. */
const byPresence = (a: FriendRow, b: FriendRow) => Number(!!b.online) - Number(!!a.online) || (b.lastSeen ?? 0) - (a.lastSeen ?? 0) || a.name.localeCompare(b.name);

const other = (f: FaceoffSummary, me: string) => (f.challenger.id === me ? f.opponent : f.challenger);

function Header({ title }: { title: string }) {
  return (
    <header className="flex items-center justify-between">
      <Link to="/" aria-label="Home">
        <Logo size="sm" />
      </Link>
      <div className="flex items-center gap-2">
        <span className="font-display text-2xl text-shadow-hard">{title}</span>
        <AccountButton compact />
      </div>
    </header>
  );
}

/** Pick packs and a length, then send the challenge. */
function ChallengeSheet({ friend, onClose }: { friend: FriendRow | null; onClose: () => void }) {
  const packs = usePacks();
  const saved = store.get<{ packs: string[]; durationMs: number }>(FACEOFF_SETUP_KEY, { packs: ["idioms", "movies"], durationMs: FACEOFF.DEFAULT_DURATION });
  const [selected, setSelected] = useState(() => saved.packs.filter((id) => !id.startsWith("c_")));
  const [duration, setDuration] = useState(FACEOFF.DURATIONS.includes(saved.durationMs) ? saved.durationMs : FACEOFF.DEFAULT_DURATION);
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();

  const send = async () => {
    if (!friend) return;
    if (selected.length === 0) return toast("Pick at least one pack", "bad");
    setBusy(true);
    try {
      store.set(FACEOFF_SETUP_KEY, { packs: selected, durationMs: duration });
      const f = await faceoffs.create(friend.id, selected, duration);
      navigate(`/faceoff/${f.id}`);
    } catch (e) {
      toast((e as Error).message, "bad");
      setBusy(false);
    }
  };

  return (
    <Modal open={!!friend} onClose={onClose} title={friend ? `Challenge ${friend.name}` : "Challenge"}>
      <div className="space-y-4">
        <p className="font-bold text-muted">Same puzzles, same order, one clock. Whoever solves the most wins.</p>
        <div>
          <h3 className="mb-2 font-display text-lg">Time</h3>
          <Segmented label="Time" value={minutes(duration)} options={FACEOFF.DURATIONS.map(minutes)} onChange={(v) => setDuration(FACEOFF.DURATIONS.find((d) => minutes(d) === v)!)} />
        </div>
        <div>
          <h3 className="mb-2 font-display text-lg">Packs</h3>
          <PackPicker
            packs={packs}
            selected={selected}
            onChange={(next) => (next.length > CONFIG.MAX_PACKS ? toast(`Up to ${CONFIG.MAX_PACKS} packs`, "bad") : setSelected(next))}
          />
        </div>
        <Button size="lg" className="w-full" onClick={send} disabled={busy || selected.length === 0}>
          {busy ? <Spinner /> : "Send challenge ⚔️"}
        </Button>
      </div>
    </Modal>
  );
}

function FaceoffRowItem({ f, me }: { f: FaceoffSummary; me: string }) {
  const them = other(f, me);
  const mine = f.runs[me];
  const theirs = f.runs[them.id];
  let label: string;
  let tone = "text-muted";
  if (f.status === "done") {
    label = f.winner === "draw" ? "Draw" : f.winner === me ? "You won" : "They won";
    tone = f.winner === me ? "text-good" : f.winner === "draw" ? "text-ink" : "text-bad";
  } else if (f.status === "declined") label = "Declined";
  else if (f.status === "expired") label = "Expired";
  else if (!mine) label = "Your turn";
  else if (!theirs) label = "Waiting for them";
  else label = "Playing…";
  return (
    <li>
      <Link to={`/faceoff/${f.id}`} className="flex items-center gap-3 rounded-2xl border-[3px] border-outline bg-surface-2 px-3 py-2 transition hover:-translate-y-0.5">
        <span className="text-2xl">{them.avatar}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-extrabold">{them.name}</span>
          <span className="block truncate text-xs text-muted">
            {minutes(f.durationMs)} · {f.packNames.join(", ")}
            {mine && theirs ? ` · ${mine.solved}–${theirs.solved}` : ""}
          </span>
        </span>
        <span className={cn("font-display text-lg", tone, label === "Your turn" && "rounded-lg bg-set px-2 text-outline")}>{label}</span>
      </Link>
    </li>
  );
}

/** /faceoff: friends to challenge, and face-offs waiting on you. */
export function FaceoffHomePage() {
  const [me, setMe] = useState<Me | null>(null);
  const [friends, setFriends] = useState<FriendRow[] | null>(null);
  const [list, setList] = useState<FaceoffSummary[]>([]);
  const [target, setTarget] = useState<FriendRow | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();

  const load = useCallback(async () => {
    const m = await ensureProfile();
    setMe(m);
    connectHub();
    const [f, l] = await Promise.all([social.friends(), faceoffs.list()]);
    const rows = f.players.filter((p) => !p.me).sort(byPresence);
    setFriends(rows);
    setList(l);
    return rows;
  }, []);

  useEffect(() => {
    load()
      .then((rows) => {
        const vs = params.get("vs");
        if (vs) {
          setTarget(rows.find((r) => r.id === vs) ?? null);
          setParams({}, { replace: true });
        }
      })
      .catch((e) => setErr((e as Error).message));
  }, []);
  useHub((m) => {
    if (m.type === "invite" || m.type === "done" || m.type === "declined") load().catch(() => {});
  });
  // Presence changes: refresh now and then while the page is open.
  useEffect(() => {
    const id = setInterval(() => document.visibilityState === "visible" && load().catch(() => {}), 20_000);
    return () => clearInterval(id);
  }, [load]);

  if (err)
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-muted">{err}</p>
        <Button onClick={() => location.reload()}>Try again</Button>
      </main>
    );

  const turn = me ? list.filter((f) => myTurn(f, me.id)) : [];
  const rest = me ? list.filter((f) => !myTurn(f, me.id)) : [];

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
      <Header title="Face-off" />
      <div className="text-center">
        <h1 className="text-4xl text-shadow-hard">Challenge a friend</h1>
        <p className="mt-1 font-bold text-muted">Same puzzles, one clock, most solved wins. Live if they're online, or they play when they're back.</p>
      </div>

      {!me || !friends ? (
        <div className="flex justify-center py-10">
          <Spinner className="h-8 w-8" />
        </div>
      ) : (
        <>
          {turn.length > 0 && (
            <Card className="space-y-2">
              <h2 className="font-display text-xl">Your turn</h2>
              <ul className="space-y-2">
                {turn.map((f) => (
                  <FaceoffRowItem key={f.id} f={f} me={me.id} />
                ))}
              </ul>
            </Card>
          )}

          <Card className="space-y-2">
            <h2 className="font-display text-xl">Friends</h2>
            {friends.length === 0 ? (
              <p className="text-muted">
                No friends yet.{" "}
                <Link to="/friends" className="font-bold text-ink underline">
                  Add friends with your code
                </Link>{" "}
                and challenge them here.
              </p>
            ) : (
              <ul className="divide-y divide-white/10" aria-label="Friends to challenge">
                {friends.map((f) => (
                  <li key={f.id} className="flex items-center gap-3 py-2">
                    <span className="relative text-2xl">
                      {f.avatar}
                      <span className={cn("absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 border-outline", f.online ? "bg-good" : "bg-muted/60")} aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-extrabold">{f.name}</span>
                      <span className={cn("block text-xs", f.online ? "font-bold text-good" : "text-muted")}>{f.online ? "Online" : seen(f.lastSeen) || "Offline"}</span>
                    </span>
                    <Button size="sm" variant={f.online ? "primary" : "secondary"} onClick={() => setTarget(f)} aria-label={`Challenge ${f.name}`}>
                      Challenge
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {rest.length > 0 && (
            <Card className="space-y-2">
              <h2 className="font-display text-xl">Recent</h2>
              <ul className="space-y-2">
                {rest.map((f) => (
                  <FaceoffRowItem key={f.id} f={f} me={me.id} />
                ))}
              </ul>
            </Card>
          )}
        </>
      )}
      <ChallengeSheet friend={target} onClose={() => setTarget(null)} />
    </main>
  );
}

// ---------- One face-off ----------

type Loaded = { faceoff: FaceoffSummary; puzzle: FaceoffPuzzle | null; offset: number };

function useNow(active: boolean, ms = 200) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [active, ms]);
  return now;
}

const clock = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

export function FaceoffPage() {
  const id = useParams().id ?? "";
  const navigate = useNavigate();
  const [me, setMe] = useState<Me | null>(null);
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [shake, setShake] = useState(0);
  const [flash, setFlash] = useState<FaceoffTurn["ended"] | null>(null);
  const [waitedLong, setWaitedLong] = useState(false);
  const [theirLive, setTheirLive] = useState<{ solved: number; points: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const t0 = Date.now();
    const r = await faceoffs.get(id);
    const offset = r.serverNow - (t0 + Date.now()) / 2;
    setData({ faceoff: r.faceoff, puzzle: r.puzzle, offset });
    return r;
  }, [id]);

  useEffect(() => {
    setData(null);
    setTheirLive(null);
    setWaitedLong(false);
    ensureProfile()
      .then((m) => {
        setMe(m);
        connectHub();
        return load();
      })
      .catch((e) => setErr((e as Error).message));
  }, [id, load]);

  const f = data?.faceoff;
  const meId = me?.id ?? "";
  const them = f && me ? other(f, me.id) : null;
  const mine = f && me ? f.runs[me.id] : undefined;
  const theirs = f && them ? f.runs[them.id] : undefined;
  const now = useNow(!!f && f.status === "open") + (data?.offset ?? 0);
  const iAmChallenger = !!f && f.challenger.id === meId;
  const waiting = !!f && iAmChallenger && f.status === "open" && !mine && !theirs;
  const playing = !!mine && now >= mine.startedAt && now < mine.endsAt;
  const counting = !!mine && now < mine.startedAt;
  const myRunOver = !!mine && now >= mine.endsAt;

  useHub((m) => {
    if (!f || !("id" in m) || m.id !== f.id) return;
    if (m.type === "score" && them && m.player === them.id) setTheirLive({ solved: m.solved, points: m.points });
    if (m.type === "live" || m.type === "done" || m.type === "declined") load().catch(() => {});
  });

  // The challenger's waiting screen keeps saying "still here" so an accept starts a live race.
  useEffect(() => {
    if (!waiting) return;
    faceoffs.wait(id, true).catch(() => {});
    const beat = setInterval(() => faceoffs.wait(id, true).catch(() => {}), 5_000);
    const long = setTimeout(() => setWaitedLong(true), FACEOFF.INVITE_MS);
    return () => {
      clearInterval(beat);
      clearTimeout(long);
      faceoffs.wait(id, false).catch(() => {});
    };
  }, [waiting, id]);

  // After my time's up, check for the result until it's in.
  useEffect(() => {
    if (!myRunOver || !f || f.status !== "open") return;
    const t = setTimeout(() => load().catch(() => {}), Math.max(FACEOFF.GRACE_MS + 300, 0));
    const poll = setInterval(() => load().catch(() => {}), 5_000);
    return () => {
      clearTimeout(t);
      clearInterval(poll);
    };
  }, [myRunOver, f?.status, load]);

  // A new run's first puzzle arrives with the countdown's end.
  useEffect(() => {
    if (counting && mine) {
      const t = setTimeout(() => load().catch(() => {}), Math.max(0, mine.startedAt - now) + 50);
      return () => clearTimeout(t);
    }
  }, [counting, mine?.startedAt]);

  useEffect(() => {
    if (playing) inputRef.current?.focus();
  }, [playing, data?.puzzle?.index]);

  const celebrated = useRef(false);
  useEffect(() => {
    if (f?.status === "done" && f.winner === meId && !celebrated.current) {
      celebrated.current = true;
      confetti({ count: 200 });
      sfx.solve();
    }
  }, [f?.status, f?.winner, meId]);

  const play = async () => {
    setBusy(true);
    try {
      await faceoffs.play(id);
      await load();
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const turn = async (body: { guess?: string; reveal?: boolean; skip?: boolean }) => {
    const p = data?.puzzle;
    if (!p || busy) return;
    setBusy(true);
    try {
      const res = await faceoffs.guess(id, { index: p.index, ...body });
      setData((d) => (d ? { ...d, puzzle: res.puzzle, faceoff: { ...d.faceoff, runs: { ...d.faceoff.runs, [meId]: res.run } } } : d));
      setText("");
      if (res.ended) {
        setFlash(res.ended);
        setTimeout(() => setFlash(null), 1400);
        if (res.ended.solved) {
          sfx.solve();
          confetti({ count: 60 });
        } else sfx.miss();
      } else if (body.reveal) sfx.stage();
      else if (res.newlyLocked > 0) sfx.lock();
      else {
        sfx.miss();
        setShake((s) => s + 1);
      }
    } catch (e) {
      if ((e as { status?: number }).status === 409) load().catch(() => {});
      else toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const rematch = async () => {
    if (!f || !them) return;
    setBusy(true);
    try {
      const next = await faceoffs.create(them.id, f.packs, f.durationMs);
      navigate(`/faceoff/${next.id}`);
    } catch (e) {
      toast((e as Error).message, "bad");
      setBusy(false);
    }
  };

  if (err)
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-4 px-4 text-center">
        <p className="text-muted">{err}</p>
        <Link to="/faceoff">
          <Button>Face-offs</Button>
        </Link>
      </main>
    );
  if (!f || !me || !them)
    return (
      <main className="flex min-h-dvh items-center justify-center">
        <Spinner className="h-8 w-8" />
      </main>
    );

  const theirScore = theirLive && theirs && theirLive.solved >= theirs.solved ? theirLive : theirs;
  const meta = `${minutes(f.durationMs)} · ${f.packNames.join(", ")}`;
  const versus = (
    <div className="flex items-center justify-center gap-4 text-center">
      <div>
        <div className="text-5xl">{me.avatar}</div>
        <div className="font-extrabold">You</div>
      </div>
      <div className="font-display text-2xl text-muted">vs</div>
      <div>
        <div className="text-5xl">{them.avatar}</div>
        <div className="font-extrabold">{them.name}</div>
      </div>
    </div>
  );

  // ----- Result -----
  if (f.status === "done" && mine && theirs) {
    const won = f.winner === me.id;
    const draw = f.winner === "draw";
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
        <Header title="Face-off" />
        <Card className="space-y-4 text-center">
          <Stamp color={won ? "bg-good text-outline" : draw ? "bg-set text-outline" : "bg-bad text-white"}>{won ? "YOU WIN!" : draw ? "DRAW!" : `${them.name.toUpperCase()} WINS`}</Stamp>
          <div className="grid grid-cols-2 gap-3">
            {[
              { who: "You", avatar: me.avatar, run: mine, top: won },
              { who: them.name, avatar: them.avatar, run: theirs, top: f.winner === them.id },
            ].map((s) => (
              <div key={s.who} className={cn("panel-sm p-3", s.top && "bg-set text-outline")}>
                <div className="text-3xl">{s.avatar}</div>
                <div className="truncate font-extrabold">{s.who}</div>
                <div className="font-display text-4xl">{s.run.solved}</div>
                <div className={cn("text-xs font-bold", s.top ? "opacity-70" : "text-muted")}>solved · {s.run.points} pts</div>
              </div>
            ))}
          </div>
          <p className="text-sm text-muted">{meta}</p>
          <Button size="lg" className="w-full" onClick={rematch} disabled={busy}>
            {busy ? <Spinner /> : "Rematch ⚔️"}
          </Button>
          <Link to="/faceoff" className="block text-sm font-extrabold text-muted hover:text-ink">
            All face-offs
          </Link>
        </Card>
      </main>
    );
  }

  // ----- Closed without a result -----
  if (f.status !== "open")
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
        <Header title="Face-off" />
        <Card className="space-y-4 text-center">
          {versus}
          <p className="font-display text-2xl">{f.status === "declined" ? (iAmChallenger ? `${them.name} passed on this one` : "You passed on this one") : "This face-off expired"}</p>
          <Button className="w-full" onClick={rematch} disabled={busy}>
            {busy ? <Spinner /> : "Challenge again"}
          </Button>
          <Link to="/faceoff" className="block text-sm font-extrabold text-muted hover:text-ink">
            All face-offs
          </Link>
        </Card>
      </main>
    );

  // ----- Playing -----
  if (mine && (playing || counting) && !myRunOver) {
    const p = data!.puzzle;
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 py-4 safe-bottom">
        <header className="flex items-center gap-2">
          <span className={cn("rounded-xl border-[3px] border-outline px-3 font-display text-2xl tabular-nums", mine.endsAt - now < 10_000 ? "bg-bad text-white" : "bg-surface-2")} aria-label="Time left">
            {clock(Math.min(f.durationMs, mine.endsAt - now))}
          </span>
          <div className="ml-auto flex items-center gap-1.5">
            <span className="rounded-lg border-2 border-outline bg-set px-2 font-display text-outline tabular-nums" title="You">
              You {mine.solved}
            </span>
            {(f.live || theirs) && (
              <span className="rounded-lg border-2 border-outline bg-surface-2 px-2 font-display tabular-nums" title={them.name}>
                <span className="inline-block max-w-20 truncate align-bottom">{them.name}</span> {theirScore?.solved ?? 0}
              </span>
            )}
          </div>
        </header>
        {counting ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-4">
            {versus}
            <motion.div key={Math.ceil((mine.startedAt - now) / 1000)} initial={{ scale: 1.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} className="font-display text-8xl text-shadow-hard">
              {Math.max(1, Math.ceil((mine.startedAt - now) / 1000))}
            </motion.div>
          </div>
        ) : !p ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner className="h-8 w-8" />
          </div>
        ) : (
          <>
            <Card className="flex flex-col items-center gap-4 py-6">
              <StagePips stage={p.stage} color="#3f8cff" />
              <Board tiles={p.board} type="daily" />
              {p.hint && <p className="rounded-full border-[3px] border-outline bg-cream px-4 py-1.5 text-sm font-bold text-outline shadow-[0_3px_0_var(--color-outline)]">Hint: {p.hint}</p>}
              <p className="text-xs font-bold text-muted">
                #{p.index + 1} · {p.wordCount} words · {p.pack}
              </p>
            </Card>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (text.trim()) turn({ guess: text.trim() });
              }}
              className={cn("flex gap-2", shake && "animate-shake")}
              key={shake}
            >
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value.slice(0, CONFIG.GUESS_MAX))}
                placeholder="Your guess"
                aria-label="Your guess"
                autoComplete="off"
                enterKeyHint="send"
                className="field h-14 w-full px-4 text-lg"
              />
              <Button type="submit" variant="crack" size="lg" disabled={busy || !text.trim()} aria-label="Send guess">
                ↵
              </Button>
            </form>
            <div className="flex items-center justify-center gap-5">
              <button onClick={() => turn({ reveal: true })} disabled={busy || p.stage >= CONFIG.STAGES - 1} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">
                Reveal more letters
              </button>
              <button onClick={() => turn({ skip: true })} disabled={busy} className="text-sm font-extrabold text-muted underline-offset-4 hover:text-ink hover:underline">
                Skip ▸
              </button>
            </div>
          </>
        )}
        <AnimatePresence>
          {flash && (
            <motion.div className="pointer-events-none fixed inset-x-0 top-[calc(5rem+env(safe-area-inset-top))] z-50 flex justify-center px-4" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
              <div className={cn("panel-sm px-4 py-2 text-center", flash.solved ? "bg-good text-outline" : "bg-surface-2")}>
                <div className="font-display text-2xl">{flash.solved ? `Cracked! +${flash.points}` : "Skipped"}</div>
                <div className="text-sm font-bold">{flash.answer}</div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </main>
    );
  }

  // ----- Before playing, or done and waiting for them -----
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-5 px-4 py-6 safe-bottom">
      <Header title="Face-off" />
      <Card className="space-y-4 text-center">
        {versus}
        <p className="text-sm font-bold text-muted">{meta}</p>
        {mine ? (
          <>
            <p className="font-display text-3xl">You solved {mine.solved}</p>
            <p className="text-muted">{theirs ? `${them.name} is playing now…` : `Waiting for ${them.name} to play. You'll see who won here.`}</p>
            {theirs && <Spinner className="mx-auto h-6 w-6" />}
          </>
        ) : waiting ? (
          <>
            <p className="font-display text-2xl">Waiting for {them.name}…</p>
            <Spinner className="mx-auto h-8 w-8" />
            {waitedLong ? (
              <>
                <p className="text-muted">No answer yet. Play now and {them.name} plays the same puzzles later, or keep waiting.</p>
                <Button size="lg" className="w-full" onClick={play} disabled={busy}>
                  {busy ? <Spinner /> : "Play now"}
                </Button>
                <Button variant="secondary" className="w-full" onClick={() => setWaitedLong(false)}>
                  Keep waiting
                </Button>
              </>
            ) : (
              <p className="text-sm text-muted">If Initle is open on their phone, they'll get a pop-up now.</p>
            )}
          </>
        ) : (
          <>
            <p className="font-display text-2xl">{iAmChallenger ? "Your turn" : `${them.name} challenged you!`}</p>
            {theirs && now >= theirs.endsAt ? (
              <p className="font-bold">
                {them.name} solved {theirs.solved}. Beat it!
              </p>
            ) : (
              <p className="text-muted">You get {minutes(f.durationMs)}. Solve as many as you can.</p>
            )}
            <Button size="lg" className="w-full" onClick={play} disabled={busy}>
              {busy ? <Spinner /> : iAmChallenger ? "Play" : "Accept & play"}
            </Button>
            {!iAmChallenger && (
              <button
                className="text-sm font-extrabold text-muted hover:text-ink"
                onClick={async () => {
                  await faceoffs.decline(id).catch(() => {});
                  navigate("/faceoff");
                }}
              >
                Decline
              </button>
            )}
          </>
        )}
        <Link to="/faceoff" className="block text-sm font-extrabold text-muted hover:text-ink">
          All face-offs
        </Link>
      </Card>
    </main>
  );
}
