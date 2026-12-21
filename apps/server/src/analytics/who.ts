import { PLATFORM_HEADER } from "@initle/core";
import type { Player } from "../players/player";
import { type Who, isInstalledApp } from "./analytics";
import { readDevice } from "./useragent";

/** Analytics' `who` for this request's player: their private account, sign-in, installed app or not, and device. */
export function whoOf(req: Request, player: Player): Who {
  const { os, browser, deviceType } = readDevice(req.headers.get("user-agent"));
  return { accountId: player.account_id, isSignedIn: player.signed_in === 1, isInstalledApp: isInstalledApp(req.headers.get(PLATFORM_HEADER)), os, browser, deviceType };
}
