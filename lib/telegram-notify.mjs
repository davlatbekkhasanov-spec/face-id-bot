import fs from "fs";
import path from "path";
import { legacyPhotoKeys, resolveStaffKey } from "./legacy-staff.mjs";
import { formatShortCaption } from "./attendance-card.mjs";
import { logAttendanceCard } from "./attendance-log.mjs";
import { normalizePortraitForNotify } from "./portrait.mjs";

function firstExistingPhoto(relPaths, dirs) {
  for (const rel of relPaths) {
    for (const dir of dirs) {
      const abs = path.join(dir, rel);
      if (fs.existsSync(abs)) return abs;
    }
  }
  return null;
}

export function resolveStaffPhoto(dataDir, staffKey, employees, extraDirs = []) {
  staffKey = resolveStaffKey(staffKey);
  const staff = employees.staff?.[staffKey];
  const dirs = [dataDir, ...extraDirs].filter(Boolean);
  const canonical = [];
  if (staff?.photoFile) canonical.push(staff.photoFile);
  canonical.push(`faces/${staffKey}.jpg`);
  const primary = firstExistingPhoto(canonical, dirs);
  if (primary) return primary;

  const legacy = legacyPhotoKeys(staffKey, staff).map((k) => `faces/${k}.jpg`);
  return firstExistingPhoto(legacy, dirs);
}

/** Faqat bitta xabar: kichik rasm + sarlavha (matn alohida emas) */
export async function sendKeldiKetdi(botToken, chatId, card, photoPath) {
  const base = `https://api.telegram.org/bot${botToken}`;
  const caption = card.caption?.trim() ? card.caption : formatShortCaption(card);

  if (photoPath && fs.existsSync(photoPath)) {
    const buf = await normalizePortraitForNotify(photoPath);
    const form = new FormData();
    form.append("chat_id", chatId);
    form.append("caption", caption);
    form.append("parse_mode", "HTML");
    form.append("photo", new Blob([buf]), "notify.jpg");
    const res = await fetch(`${base}/sendPhoto`, { method: "POST", body: form });
    const data = await res.json();
    if (!data.ok) throw new Error(data.description || "sendPhoto xato");
    if (!card._logDone) logAttendanceCard(card);
    return data.result;
  }

  console.warn("Rasm topilmadi:", card.staffKey);
  const res = await fetch(`${base}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ chat_id: chatId, text: caption, parse_mode: "HTML" }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(data.description || "sendMessage xato");
  if (!card._logDone) logAttendanceCard(card);
  return data.result;
}

export const sendAttendanceCard = sendKeldiKetdi;
