import { listDataDays, deleteDayData } from "./db.mjs";
import { dayKey, fmtDurationNorm } from "./period.mjs";
import { fmtDayHuman, nowClock } from "./admin-report-data.mjs";
import { renderAdminReportPng, reportPhotoCaption } from "./admin-report-png.mjs";

export function dayPickLabel(day) {
  const human = fmtDayHuman(day.day_key);
  return `📅 ${human} · ${day.cnt} чел.`;
}

export function buildDaysListText() {
  const days = listDataDays(30);
  if (!days.length) {
    return "📆 <b>Дни данных</b>\n\nПока нет сохранённых дней.";
  }
  let text = `📆 <b>Дни данных</b>\n<i>Последние ${days.length} дн.</i>\n\n`;
  days.forEach((d, i) => {
    text += `${i + 1}. <b>${fmtDayHuman(d.day_key)}</b> — ${d.cnt} сотр.`;
    if (d.worked_ms > 0) text += ` · ${fmtDurationNorm(d.worked_ms)}`;
    text += `\n`;
  });
  return text.trim();
}

export async function buildDaysListPhoto() {
  const days = listDataDays(12);
  const data = {
    kind: "days",
    theme: "slate",
    title: "ДНИ ДАННЫХ",
    subtitle: "Дни, сохранённые в базе",
    dateLabel: fmtDayHuman(dayKey()),
    timeLabel: nowClock(),
    kpis: [
      { label: "Всего дней", value: `${listDataDays(100).length}` },
      { label: "Показано", value: `${days.length}` },
      { label: "Последний", value: days[0] ? fmtDayHuman(days[0].day_key).split(" ")[0] : "—" },
    ],
    rows: days.map((d, i) => ({
      rank: String(i + 1),
      name: fmtDayHuman(d.day_key),
      value: `${d.cnt} сотр.`,
      sub: d.worked_ms > 0 ? fmtDurationNorm(d.worked_ms) : "—",
      tier: i < 3 ? `gold-${i + 1}` : "default",
    })),
    empty: days.length === 0,
    emptyMessage: "Нет сохранённых дней",
  };
  const png = await renderAdminReportPng(data);
  return { png, caption: reportPhotoCaption(data), data };
}

export function buildDeleteDayKeyboard(days) {
  const rows = [];
  for (let i = 0; i < days.length; i += 2) {
    const row = [];
    for (let j = i; j < Math.min(i + 2, days.length); j++) {
      row.push({ text: dayPickLabel(days[j]) });
    }
    rows.push(row);
  }
  rows.push([{ text: "◀️ Отчёты" }]);
  return { keyboard: rows, resize_keyboard: true };
}

export function deleteConfirmKeyboard() {
  return {
    keyboard: [[{ text: "✅ Да, удалить" }], [{ text: "❌ Отмена" }]],
    resize_keyboard: true,
  };
}

export function performDayDelete(dayKey, employees) {
  return deleteDayData(dayKey, employees);
}

export { listDataDays };
