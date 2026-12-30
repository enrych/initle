import { DurableObject } from "cloudflare:workers";
import { type ArrivingInvite, EMPTY_INBOX, type InboxContents, type InboxInvite, isPushDue, nextExpiry, withInvite, withoutExpired, withoutInvite } from "./inbox-contents";

const STORAGE_KEY = "inbox";

/** The invite inbox of the player whose players.account_id is `accountId`. */
export const inviteInbox = (env: Env, accountId: string) => env.InviteInbox.getByName(accountId);

/**
 * One Durable Object per player: their open room invites. An invite leaves when the player joins or declines, or when
 * its room ends. The inbox stores nothing until its first invite, and deletes its storage once it holds nothing again.
 */
export class InviteInbox extends DurableObject<Env> {
  async receive(invite: ArrivingInvite): Promise<void> {
    await this.save(withInvite(await this.load(), invite, Date.now()));
  }

  /** Whether an invite from `inviterId` (players.id) may push this player now. */
  async isPushDue(inviterId: number): Promise<boolean> {
    return isPushDue(await this.load(), inviterId, Date.now());
  }

  /** Newest first. */
  async listInvites(): Promise<InboxInvite[]> {
    return (await this.load()).invites;
  }

  /** The invite `id`, out of the inbox; null when the inbox doesn't hold it. */
  async takeInvite(id: string): Promise<InboxInvite | null> {
    const inbox = await this.load();
    const invite = inbox.invites.find((i) => i.id === id);
    if (!invite) return null;
    await this.save(withoutInvite(inbox, id));
    return invite;
  }

  async alarm(): Promise<void> {
    await this.save(withoutExpired(await this.load(), Date.now()));
  }

  private async load(): Promise<InboxContents> {
    return (await this.ctx.storage.get<InboxContents>(STORAGE_KEY)) ?? EMPTY_INBOX;
  }

  /** Stores the inbox and wakes at its next expiry; an empty inbox keeps nothing. */
  private async save(inbox: InboxContents): Promise<void> {
    const wakeAt = nextExpiry(inbox);
    if (wakeAt === null) {
      await this.ctx.storage.deleteAlarm();
      await this.ctx.storage.deleteAll();
      return;
    }
    await this.ctx.storage.put(STORAGE_KEY, inbox);
    await this.ctx.storage.setAlarm(wakeAt);
  }
}
