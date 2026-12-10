/** One-shot: DEFAULT_TERMINAL_UPLOAD_KEYS navbatga (production /data). */
import { enqueueStaffKeys, DEFAULT_TERMINAL_UPLOAD_KEYS } from "../lib/device-sync-queue.mjs";

const dataDir = process.env.FACEID_DATA_DIR || "/data";
const r = enqueueStaffKeys(dataDir, DEFAULT_TERMINAL_UPLOAD_KEYS, {
  requestedBy: process.argv[2] || "queue-terminal-once",
});
console.log(
  JSON.stringify({
    added: r.added.map((j) => ({ id: j.id, staffKey: j.staffKey })),
    skipped: r.skipped,
  })
);