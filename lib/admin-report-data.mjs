import { dayKey, periodKey, periodLabel, fmtDurationNorm, TZ } from "./period.mjs";
import {
  getStaffState,
  getMonthlyDebtors,
  getMonthlyLeaderboard,
  getTodayDailyStats,
} from "./db.mjs";
import { getMonthlyPointsLeaderboard } from "./points-db.mjs";
import { pointsEnabled } from "./points-config.mjs";
import { fmtClockMs } from "./attendance-core.mjs";
import { staffReplyLabel } from "./admin-ui.mjs";
import { hasShiftTracking, shiftMsFor } from "./shifts.mjs";
import { ruPerson } from "./gender.mjs";

const MIN_DEBT_MS = 60_000;

const MONTHS_UZ = [
  "",
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
];

export function nowClock() {
  return new Date().toLocaleTimeString("ru-RU", {
    timeZone: TZ,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function fmtDayHuman(dk) {
  const [y, m, d] = dk.split("-");
  return `${Number(d)}-${MONTHS_UZ[Number(m)]} ${y}`;
}

function rankLabel(index) {
  if (index === 0) return "1";
  if (index === 1) return "2";
  if (index === 2) return "3";
  return String(index + 1);
}

function staffTotal(employees) {
  return Object.keys(employees.staff || {}).length;
}

/** @typedef {{ label: string, value: string }} Kpi */
/** @typedef {{ rank: string, name: string, value: string, sub?: string, tier?: string }} Row */

/**
 * @returns {{
 *   kind: string, theme: string, title: string, subtitle: string,
 *   dateLabel: string, timeLabel: string, kpis: Kpi[], rows: Row[],
 *   empty?: boolean, emptyMessage?: string
 * }}
 */
export function collectWorkingReport(employees) {
  const dk = dayKey();
  const now = Date.now();
  const rows = [];

  for (const [key, s] of Object.entries(employees.staff || {})) {
    const st = getStaffState(key);
    if (st?.status !== "in" || st.day_key !== dk) continue;
    const startMs = st.session_start_ms || st.first_in_ms;
    rows.push({
      rank: "",
      name: staffReplyLabel(s),
      value: fmtClockMs(startMs) || "—",
      sub: `Сессия · ${fmtDurationNorm(startMs ? Math.max(0, now - startMs) : 0)}`,
      tier: "live",
    });
  }

  rows.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  rows.forEach((r, i) => {
    r.rank = rankLabel(i);
  });

  const total = staffTotal(employees);
  return {
    kind: "working",
    theme: "teal",
    title: "КТО НА РАБОТЕ",
    subtitle: "Реальное время · статус смены",
    dateLabel: fmtDayHuman(dk),
    timeLabel: nowClock(),
    kpis: [
      { label: "На работе", value: `${rows.length} чел.` },
      { label: "Свободны", value: `${Math.max(0, total - rows.length)} чел.` },
      { label: "Всего", value: `${total} сотр.` },
    ],
    rows,
    empty: rows.length === 0,
    emptyMessage: "Сейчас никто не на работе",
  };
}

export function collectDebtorsReport() {
  const pk = periodKey();
  const debtors = getMonthlyDebtors(pk);
  const rows = debtors.map((r, i) => ({
    rank: rankLabel(i),
    name: r.staff_name,
    value: fmtDurationNorm(r.debt_ms),
    sub: r.work_days ? `${r.work_days} раб. дн.` : "За месяц",
    tier: i < 3 ? `warn-${i + 1}` : "default",
  }));
  const total = debtors.reduce((sum, r) => sum + r.debt_ms, 0);

  return {
    kind: "debtors",
    theme: "crimson",
    title: "ВСЕ ДОЛЖНИКИ",
    subtitle: periodLabel(pk),
    dateLabel: fmtDayHuman(dayKey()),
    timeLabel: nowClock(),
    kpis: [
      { label: "Должников", value: `${rows.length} чел.` },
      { label: "Общий долг", value: fmtDurationNorm(total) },
      { label: "Максимум", value: rows[0] ? rows[0].value : "—" },
    ],
    rows,
    empty: rows.length === 0,
    emptyMessage: "Должников нет — всё в порядке",
  };
}

export function collectTodayReport(employees) {
  const dk = dayKey();
  const seen = new Set();
  const rows = [];

  for (const [key, s] of Object.entries(employees.staff || {})) {
    const st = getStaffState(key);
    if (!st || st.day_key !== dk) continue;
    const worked = st.day_worked_ms || 0;
    if (worked <= 0 && st.status !== "in") continue;
    seen.add(key);
    const normMs = hasShiftTracking(s) ? shiftMsFor(s) : 0;
    const leftWord = ruPerson(key, staffReplyLabel(s)).leftCap;
    rows.push({
      rank: "",
      name: staffReplyLabel(s),
      value: fmtDurationNorm(worked),
      sub:
        st.status === "in"
          ? normMs > 0
            ? `На работе · норма ${fmtDurationNorm(normMs)}`
            : "На работе"
          : normMs > 0
            ? `${leftWord} · норма ${fmtDurationNorm(normMs)}`
            : leftWord,
      tier: st.status === "in" ? "live" : "default",
    });
  }

  for (const r of getTodayDailyStats(dk)) {
    if (seen.has(r.staff_key)) continue;
    if ((r.worked_ms || 0) <= 0) continue;
    rows.push({
      rank: "",
      name: r.staff_name,
      value: fmtDurationNorm(r.worked_ms),
      sub: ruPerson(r.staff_key, r.staff_name).leftCap,
      tier: "default",
    });
  }

  rows.sort((a, b) => a.name.localeCompare(b.name, "ru"));
  rows.forEach((r, i) => {
    r.rank = rankLabel(i);
  });

  const inCount = rows.filter((r) => r.tier === "live").length;
  const totalWorked = rows.reduce((sum, r) => {
    const m = r.value.match(/(\d+) ч/);
    return sum + (m ? Number(m[1]) : 0);
  }, 0);

  return {
    kind: "today",
    theme: "blue",
    title: "СЕГОДНЯ",
    subtitle: "Итог смены за день",
    dateLabel: fmtDayHuman(dk),
    timeLabel: nowClock(),
    kpis: [
      { label: "На работе", value: `${inCount} чел.` },
      { label: "Активны", value: `${rows.length} чел.` },
      { label: "Список", value: `${rows.length}` },
    ],
    rows,
    empty: rows.length === 0,
    emptyMessage: "Сегодня активности нет",
  };
}

export function collectTodayDebtReport() {
  const dk = dayKey();
  const items = getTodayDailyStats(dk)
    .filter((r) => (r.debt_ms || 0) > MIN_DEBT_MS)
    .sort((a, b) => b.debt_ms - a.debt_ms);

  const rows = items.map((r, i) => ({
    rank: rankLabel(i),
    name: r.staff_name,
    value: fmtDurationNorm(r.debt_ms),
    sub: `Отработано · ${fmtDurationNorm(r.worked_ms)}`,
    tier: i < 3 ? `warn-${i + 1}` : "default",
  }));
  const total = items.reduce((sum, r) => sum + r.debt_ms, 0);

  return {
    kind: "today_debt",
    theme: "amber",
    title: "ДОЛГ ЗА СЕГОДНЯ",
    subtitle: "Долг по дневной норме",
    dateLabel: fmtDayHuman(dk),
    timeLabel: nowClock(),
    kpis: [
      { label: "Должников", value: `${rows.length} чел.` },
      { label: "Всего долг", value: fmtDurationNorm(total) },
      { label: "Eng katta", value: rows[0] ? rows[0].value : "—" },
    ],
    rows,
    empty: rows.length === 0,
    emptyMessage: "Сегодня долга нет",
  };
}

export function collectLeadersReport() {
  const pk = periodKey();
  if (pointsEnabled()) {
    const leaders = getMonthlyPointsLeaderboard(pk, 12);
    const rows = leaders.map((r, i) => ({
      rank: rankLabel(i),
      name: r.staff_name,
      value: r.total_points > 0 ? `+${r.total_points}` : String(r.total_points),
      sub: "Face ID баллы · сумма за месяц",
      tier: i < 3 ? `gold-${i + 1}` : "default",
    }));
    const totalPts = leaders.reduce((sum, r) => sum + (r.total_points || 0), 0);
    return {
      kind: "leaders",
      theme: "violet",
      title: "РЕЙТИНГ МЕСЯЦА · БАЛЛЫ",
      subtitle: periodLabel(pk),
      dateLabel: fmtDayHuman(dayKey()),
      timeLabel: nowClock(),
      kpis: [
        { label: "Топ", value: `${rows.length} сотр.` },
        { label: "Всего баллов", value: totalPts > 0 ? `+${totalPts}` : String(totalPts) },
        { label: "Лидер", value: rows[0]?.name?.split(" ").slice(-1)[0] || "—" },
      ],
      rows,
      empty: rows.length === 0,
      emptyMessage: "Нет данных по баллам",
    };
  }

  const leaders = getMonthlyLeaderboard(pk).slice(0, 12);
  const rows = leaders.map((r, i) => ({
    rank: rankLabel(i),
    name: r.staff_name,
    value: fmtDurationNorm(r.worked_ms),
    sub: r.work_days
      ? `${r.work_days} дн. · в день ${fmtDurationNorm(Math.round(r.worked_ms / r.work_days))}`
      : "За месяц",
    tier: i < 3 ? `gold-${i + 1}` : "default",
  }));
  const totalWorked = leaders.reduce((sum, r) => sum + r.worked_ms, 0);

  return {
    kind: "leaders",
    theme: "violet",
    title: "РЕЙТИНГ МЕСЯЦА",
    subtitle: periodLabel(pk),
    dateLabel: fmtDayHuman(dayKey()),
    timeLabel: nowClock(),
    kpis: [
      { label: "Топ", value: `${rows.length} сотр.` },
      { label: "Всего времени", value: fmtDurationNorm(totalWorked) },
      { label: "Лидер", value: rows[0]?.name?.split(" ").slice(-1)[0] || "—" },
    ],
    rows,
    empty: rows.length === 0,
    emptyMessage: "Нет данных",
  };
}

export function collectAdminReportData(kind, employees) {
  switch (kind) {
    case "working":
      return collectWorkingReport(employees);
    case "debtors":
      return collectDebtorsReport();
    case "today":
      return collectTodayReport(employees);
    case "today_debt":
      return collectTodayDebtReport();
    case "leaders":
      return collectLeadersReport();
    default:
      return null;
  }
}
