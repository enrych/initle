import { store } from "../../shared/storage/storage";

/** Where the Daily before 2.0 kept each day's game on the device: one key per Daily number. */
const OLD_DAY_GAME_KEY = /^initle:daily:\d+$/;

/**
 * At startup: drop the games the old Daily kept on this device. The server keeps the Daily now and nothing reads them;
 * this can go once every device has opened a build that has it.
 */
export function forgetOldDailyGames() {
  store.removeWhere((key) => OLD_DAY_GAME_KEY.test(key));
}
