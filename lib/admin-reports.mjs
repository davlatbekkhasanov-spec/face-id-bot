import { collectAdminReportData } from "./admin-report-data.mjs";
import { renderAdminReportPng, reportPhotoCaption } from "./admin-report-png.mjs";
import { ALIAS } from "./admin-ui.mjs";

export const REPORT_BUTTONS = {};
for (const [ru, uz] of [
  ALIAS.whoWorking,
  ALIAS.debtors,
  ALIAS.today,
  ALIAS.todayDebt,
  ALIAS.leaders,
]) {
  const kind =
    ru === ALIAS.whoWorking[0]
      ? "working"
      : ru === ALIAS.debtors[0]
        ? "debtors"
        : ru === ALIAS.today[0]
          ? "today"
          : ru === ALIAS.todayDebt[0]
            ? "today_debt"
            : "leaders";
  REPORT_BUTTONS[ru] = kind;
  REPORT_BUTTONS[uz] = kind;
}

export async function buildAdminReportPhoto(kind, employees) {
  const data = collectAdminReportData(kind, employees);
  if (!data) return null;
  const png = await renderAdminReportPng(data);
  const caption = reportPhotoCaption(data);
  return { png, caption, data };
}

export function reportsMenuIntro() {
  return (
    "📊 <b>ОТЧЁТЫ</b>\n\n" +
    "PNG-карточки и управление данными.\n" +
    "Выберите пункт ниже."
  );
}

export function buildAdminReportText(kind, employees) {
  const data = collectAdminReportData(kind, employees);
  if (!data) return null;
  if (data.empty) return `${data.title}\n\n${data.emptyMessage}`;
  let text = `<b>${data.title}</b>\n${data.subtitle}\n\n`;
  for (const k of data.kpis) text += `${k.label}: <b>${k.value}</b>\n`;
  text += "\n";
  for (const r of data.rows.slice(0, 12)) {
    text += `${r.rank}. ${r.name} — <b>${r.value}</b>`;
    if (r.sub) text += ` (${r.sub})`;
    text += "\n";
  }
  return text.trim();
}
