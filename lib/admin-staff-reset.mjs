import { listStaffDataDays, resetStaffDayData } from "./db.mjs";
import { fmtDayHuman } from "./admin-report-data.mjs";
import { fmtDurationNorm } from "./period.mjs";
import { staffReplyLabel } from "./admin-ui.mjs";

export function staffResetDayLabel(day) {
  const human = fmtDayHuman(day.day_key);
  const parts = [];
  if (day.worked_ms > 0) parts.push(fmtDurationNorm(day.worked_ms));
  if (day.day_total) parts.push(`${day.day_total > 0 ? "+" : ""}${day.day_total} балл`);
  if (day.in_now) parts.push("на работе");
  const extra = parts.length ? ` · ${parts.join(" · ")}` : "";
  return `📅 ${human}${extra}`;
}

export function buildStaffResetDayKeyboard(days) {
  const rows = [];
  for (let i = 0; i < days.length; i += 2) {
    const row = [];
    for (let j = i; j < Math.min(i + 2, days.length); j++) {
      row.push({ text: staffResetDayLabel(days[j]) });
    }
    rows.push(row);
  }
  rows.push([{ text: "❌ Отмена" }]);
  return { keyboard: rows, resize_keyboard: true };
}

export function staffResetConfirmKeyboard() {
  return {
    keyboard: [[{ text: "✅ Да, очистить" }], [{ text: "❌ Отмена" }]],
    resize_keyboard: true,
  };
}

export function startStaffResetIntro(staffKey, employees) {
  const s = employees.staff?.[staffKey];
  const name = s ? staffReplyLabel(s) : staffKey;
  return (
    `🧪 <b>Тестовая очистка</b>\n` +
    `👤 <b>${name}</b>\n\n` +
    `Будет удалён только выбранный день этого сотрудника:\n` +
    `• статус прихода/ухода\n` +
    `• время и долг\n` +
    `• баллы\n\n` +
    `Другие сотрудники и дни не затронуты.`
  );
}

export function staffResetConfirmText(staffKey, dayKey, employees) {
  const s = employees.staff?.[staffKey];
  const name = s ? staffReplyLabel(s) : staffKey;
  return (
    `⚠️ <b>Подтвердите</b>\n\n` +
    `👤 ${name}\n` +
    `📅 ${fmtDayHuman(dayKey)}\n\n` +
    `Тестовые данные этого сотрудника за этот день будут удалены.`
  );
}

export function performStaffDayReset(staffKey, dayKey, employees) {
  return resetStaffDayData(staffKey, dayKey, employees);
}

export { listStaffDataDays };
