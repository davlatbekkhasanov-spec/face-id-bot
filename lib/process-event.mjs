import { buildAttendanceCard, isFaceEvent } from "./attendance.mjs";
import { resolveAttendanceChatIdsForStaff } from "./chats.mjs";
import { notifyEzvizBridge } from "./ezviz-bridge.mjs";
import { resolveStaffPhoto, sendKeldiKetdi } from "./telegram-notify.mjs";
import { skipOldEvent } from "./poll-watermark.mjs";

/** Face ID → ATTENDANCE_TO_GROUP=1 bo'lsa guruhga, aks holda admin lichkaga */
export async function handleFaceEvent(ev, employees, ctx) {
  if (!isFaceEvent(ev)) return false;
  if (skipOldEvent(ev, ctx.pollWatermarkMs)) return false;

  const card = buildAttendanceCard(ev, employees);
  if (!card) return false;

  const chatIds = resolveAttendanceChatIdsForStaff(ctx, card.staffKey, employees);
  if (!chatIds.length || !ctx.botToken) return true;

  const photoPath = resolveStaffPhoto(ctx.dataDir, card.staffKey, employees, ctx.photoDirs, {
    preferBundled: true,
  });
  for (const chatId of chatIds) {
    try {
      await sendKeldiKetdi(ctx.botToken, chatId, card, photoPath);
    } catch (e) {
      console.warn("keldi/ketdi chat fail:", chatId, card.staffKey, e.message);
    }
  }
  notifyEzvizBridge(card);
  return true;
}

export async function sendStoredCard() {
  return { ok: false, error: "Faqat Face ID skaneri ishlaydi" };
}

export async function sendManualAndStore(dataDir, botToken, ctx, card, employees) {
  const photoPath = resolveStaffPhoto(dataDir, card.staffKey, employees, ctx.photoDirs, {
    preferBundled: true,
  });
  const chatIds = resolveAttendanceChatIdsForStaff({ ...ctx, botToken }, card.staffKey, employees);
  if (chatIds.length && botToken) {
    for (const chatId of chatIds) {
      await sendKeldiKetdi(botToken, chatId, card, photoPath);
    }
  }
  return { ok: true };
}
