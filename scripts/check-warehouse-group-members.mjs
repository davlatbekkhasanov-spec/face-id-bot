/**
 * Verify team telegram IDs are members of warehouse supergroups (read-only).
 * Usage: node scripts/check-warehouse-group-members.mjs [--ids 6510829704,2051507685]
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { loadEmployees } from "../lib/attendance-core.mjs";
import { parseAttendanceGroupIds } from "../lib/chats.mjs";
import { staffTelegramIds } from "../lib/access.mjs";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const line of fs.readFileSync(path.join(root, ".env"), "utf8").split(/\r?\n/)) {
  const m = line.match(/^([^#=]+)=(.*)$/);
  if (m) process.env[m[1].trim()] = m[2].trim();
}

const token = (process.env.BOT_TOKEN || "").trim();
if (!token) {
  console.error("BOT_TOKEN yo'q");
  process.exit(1);
}

const argIds = process.argv.find((a) => a.startsWith("--ids="));
const filterIds = argIds
  ? new Set(argIds.slice("--ids=".length).split(/[,;\s]+/).map(Number).filter(Boolean))
  : null;

const groupIds = parseAttendanceGroupIds();
let userIds;
if (filterIds?.size) {
  userIds = [...filterIds];
} else {
  const employees = loadEmployees();
  userIds = [...staffTelegramIds(employees)];
}

const TARGETS = new Map([
  [6510829704, "Davrbek"],
  [2051507685, "Asadbek"],
  [2053863653, "Shuxrat"],
]);

async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.json();
}

const results = [];
for (const chatId of groupIds) {
  for (const uid of userIds) {
    const res = await tg("getChatMember", { chat_id: chatId, user_id: uid });
    const status = res.ok ? res.result?.status : `error:${res.description || "unknown"}`;
    results.push({
      chatId: String(chatId),
      userId: uid,
      label: TARGETS.get(uid) || String(uid),
      status,
    });
  }
}

const missing = results.filter(
  (r) => !["member", "administrator", "creator"].includes(String(r.status))
);

console.log(
  JSON.stringify(
    {
      groups: groupIds,
      checkedUsers: userIds.length,
      missingCount: missing.length,
      results,
    },
    null,
    2
  )
);

process.exit(missing.length ? 2 : 0);