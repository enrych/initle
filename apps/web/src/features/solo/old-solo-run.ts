import { store } from "../../shared/storage/storage";

/** Where the Solo before 2.0 kept its run on the device: the packs picked, the scores, the puzzle being played. */
const OLD_RUN_KEY = "initle:solo";

/**
 * At startup: drop the run the old Solo kept on this device. Solo keeps nothing now and nothing reads it; this can go
 * once every device has opened a build that has it.
 */
export function forgetOldSoloRun() {
  store.remove(OLD_RUN_KEY);
}
