import { Link } from "react-router";
import { Button, Card, Logo } from "../../shared/ui/ui";

export function PrivacyPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-5 px-4 py-8">
      <Link to="/" className="self-center">
        <Logo />
      </Link>
      <Card className="space-y-4 text-left leading-relaxed">
        <h1 className="font-display text-3xl font-bold">Privacy</h1>
        <p className="text-sm font-bold text-muted">Last updated: 27 December 2026</p>

        <h2 className="font-display text-xl">The short version</h2>
        <p>
          Initle needs no sign-up. You pick a nickname and play. Signing in is optional; only if you sign in with Google do we store your Google name, email and photo link, and other
          players then see your Google photo as your avatar unless you turn that off. We keep the names you find in the Daily with your player. Entries that don't
          count, corrections and your reports go to an anonymous review queue that holds no player. We never store your phone number.
        </p>

        <h2 className="font-display text-xl">What we store</h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            <b>On your device:</b> your nickname and avatar, a copy of your player's details, the entries you typed in today's Daily (so a reload still lists them), the last room you were in, and a few
            settings such as sound on or off, kept in your browser's local storage. Clearing site data removes them.
          </li>
          <li>
            <b>Your player:</b> from your first visit we keep a player for you on our server: your nickname (a suggested one until you pick your own), avatar, a public friend code, a
            private random account ID that is never shown to anyone (your device holds it in the token our server signs to recognise you), your friends list, your streaks, your time zone (so your Daily and its
            reminder follow your own midnight) and when you last opened Initle.
          </li>
          <li>
            <b>Your Daily games:</b> for each Daily you play, when you started and ended it, how many names you found, and which names they were (with when you found each).
            Friends see how many names you found and your streak, never which names. Your nickname, avatar and count also appear on the global boards unless you turn that off
            on the Friends page. The entries that didn't count are not kept with your player.
          </li>
          <li>
            <b>Solo:</b> nothing is kept with your player. The game is a token our server signs and your browser holds until you leave.
          </li>
          <li>
            <b>During a game in a room:</b> nicknames, avatars and the names players type live in that room on our server, and nothing from it is saved to your player. Rooms
            are wiped 6 hours after the last activity at most.
          </li>
          <li>
            <b>The review queue (anonymous):</b> to learn which names people expect but we don't accept, and which we accept but shouldn't, we keep in one list, from every
            mode: entries that didn't count, entries we offered a correction for (with the name offered), and the <b>Should count</b> and <b>Shouldn't count</b> reports
            from the reveal. Each is kept as its text, the initials and its kind, with how many times it came up and when first and last. It holds no player, account,
            device, room or IP address, so nobody can tell who typed it, and it stays when you delete your account. An entry that came up only once is removed after 30
            days unless it comes up again; reports and entries that keep coming up stay. Names that counted are never added to it. Don't type anything private into the
            game.
          </li>
          <li>
            <b>From Initle before 2.0:</b> if you played Initle before 2.0, your old Daily results with the guesses you typed, and your Solo progress, are still
            stored with your player until we delete the old game's data in a later update. Nothing shows or uses them. Deleting your account deletes them.
          </li>
          <li>
            <b>Room invites:</b> friends can invite you to a room. We store the invite (who, which room, when) for a day, and friends can see when you were last active on Initle.
          </li>
          <li>
            <b>Notifications (optional):</b> if you turn on invite notifications, we store a push subscription: an endpoint URL and encryption keys issued by your browser's push service,
            tied to your player. We use it only to send you room invites and, while you have a streak, a reminder on a day you haven't played the Daily
            yet. Turn it off in the account sheet (the avatar button) or in your browser's site settings; the subscription is then
            deleted or stops working.
          </li>
          <li>
            <b>Signing in (optional):</b> if you sign in with Google, we store the ID number Google gives us for your account, and the name, email address (only one Google has
            verified) and profile photo link on your Google account. We update them each time you sign in. We keep the ID to know it's you, and the name and email for your
            account: they are never shown to anyone. Your Google photo is your avatar, in place of the emoji you picked. Other players see it on your seat in a room (and on
            that room's big screen), on their friends lists, on invites you send and on the leaderboards. Turn off <b>Use my Google photo</b> in the account sheet (the avatar
            button) to show your emoji instead: friends lists and invites change at once, leaderboards within a few seconds. A room you have already joined keeps showing the
            photo until you join it again or it is wiped, 6 hours after its last activity at most. We store only the link: each player's browser loads the photo from Google,
            which sees that browser's IP address as any website does, but not which page it is shown on. None of the three is sent to analytics. Signing out of a device keeps
            your saved player; deleting your account deletes them.
          </li>
          <li>
            <b>Feedback (optional):</b> when you send feedback (Send feedback, on the home screen, in the account sheet or in a room's menu), we receive what you
            wrote, its kind (bug, idea or other), the contact you add if any, and, so we can find the problem: the page you sent it from (its path, such as /daily),
            the app version, your device's operating system and browser (such as iOS and Safari, worked out on our server from what your browser reports; that
            report itself is not kept), and the room code or Daily date if you sent it from one. It is emailed to us through Cloudflare's email service and not
            stored in our database or linked to your player: the email is the only copy. We use it only to fix bugs, improve Initle and, if you left a contact, reply to you.
          </li>
        </ul>

        <h2 className="font-display text-xl">Hosting and analytics</h2>
        <p>
          Initle runs on Cloudflare, which processes your IP address to deliver the site and protect it from abuse. We use Cloudflare Web Analytics to count visits; it does not use cookies or
          track you across sites.
        </p>
        <p>
          To count how many people play each day, our server tells PostHog (hosted in the EU) each time you open Initle: a "game opened" signal that carries only your player's private
          account ID (not your friend code), whether you are signed in, whether you use the installed app, and the kind of device: its operating system (such as iOS or
          Windows), browser (such as Safari or Chrome) and type (phone, tablet or computer), worked out on our server from what your browser reports; that browser report itself is
          not kept or sent. Nothing about your games or
          what you type, no nickname, email or IP address, and no location; no PostHog cookies or scripts run in your browser. If you sign in on a new device with an account you already have, we tell PostHog that this device's
          earlier guest ID belongs to that account, so you are counted as one person.
          PostHog keeps a profile for each player that holds only these same details, so we can see how often players come back.
        </p>

        <h2 className="font-display text-xl">Deleting your account</h2>
        <p>
          Open the account sheet (your avatar, or Account on the home screen) and tap <b>Delete my account</b>. Once you confirm, we delete your player from our database at once: your
          nickname, avatar, friend code, private account ID, Google sign-in (with the Google name, email and photo link stored with it), friends list (you also leave
          your friends' lists), Daily games with the names you found, and streaks (so you leave the boards), anything kept from Initle before 2.0, room invites you sent
          or received, and push subscriptions. This device forgets your player too and starts again as a new guest.
          It can't be undone. If you can't reach the app, ask us to delete it (see Contact).
        </p>
        <p>What is kept after deletion:</p>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            <b>A room you are playing in:</b> your nickname, avatar (the link to your Google photo, if you show it) and the names you typed stay in that room until it is wiped, 6 hours after
            its last activity at most. Nothing from a room is saved to your player.
          </li>
          <li>
            <b>Analytics:</b> the "game opened" signals already sent to PostHog stay there under your old private account ID, a random number. After deletion nothing we hold links that ID to you
            or to any device, and those events never contained a nickname, email or IP address.
          </li>
          <li>
            <b>The review queue:</b> it never knew who typed an entry, so nothing in it is yours to delete.
          </li>
          <li>
            <b>Feedback you sent:</b> it is an email to us, never linked to your player, so we keep it. To have it deleted too, ask us (see Contact).
          </li>
          <li>
            <b>Your other devices:</b> another device you played this player on keeps what its own browser stored (such as your nickname) until you clear its site data; on our server
            it starts over as a new, empty player.
          </li>
        </ul>

        <h2 className="font-display text-xl">Ads</h2>
        <p>Initle shows no ads.</p>

        <h2 className="font-display text-xl">Children</h2>
        <p>Initle is a general-audience game and is not directed at children under 13.</p>

        <h2 className="font-display text-xl">Contact</h2>
        <p>
          Questions, or deletion requests if you can't use the button above: use <b>Send feedback</b> in the app (add a contact so we can reply), or open an issue at{" "}
          <a className="underline" href="https://github.com/enrych/initle/issues" target="_blank" rel="noreferrer">
            github.com/enrych/initle
          </a>
          .
        </p>
      </Card>
      <Link to="/" className="self-center">
        <Button>Back to the game</Button>
      </Link>
    </main>
  );
}
