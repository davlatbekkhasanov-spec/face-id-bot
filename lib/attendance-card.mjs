import { fmtDurationNorm, periodLabel, SHIFT_MS, dayKey } from "./period.mjs";
import { formatPingTable } from "./ping-table.mjs";
import { formatPointsSigned } from "./points.mjs";
import { pointsEnabled } from "./points-config.mjs";
import { fmtMoneySom } from "./timesheet-salary.mjs";
import { ruPerson } from "./gender.mjs";
function shiftMs(card) {
  return card.shiftMs || SHIFT_MS;
}

function b(text) {
  return `<b>${text}</b>`;
}

function mention(name, telegramId) {
  if (telegramId) {
    return `<a href="tg://user?id=${telegramId}"><b>${name}</b></a>`;
  }
  return b(name);
}

function kindLabel(kind, g) {
  if (kind === "arrived") return g.arrived;
  if (kind === "returned") return g.returned;
  if (kind === "left") return g.left;
  return "СОБЫТИЕ";
}

const KIND_ICON = {
  arrived: "📥",
  returned: "🔄",
  left: "📤",
};

function preTable(rows) {
  return formatPingTable(rows);
}

function stripMoneySuffix(s) {
  return String(s || "").replace(/\s*(so'm|сум)$/i, "");
}

function appendLeaveSummary(text, card) {
  const g = ruPerson(card.staffKey, card.staffName);
  const norm = fmtDurationNorm(card.shiftMs);
  const worked = fmtDurationNorm(card.dayWorkedMs);

  text += `\n\n📊 ${b("ИТОГ ДНЯ")}`;
  if (card.firstInClock) {
    text += `\n📥 ${b(g.arrivedCap)}: ${b(card.firstInClock)}`;
    if (card.firstLateMs > 0 && card.firstLateLabel) {
      text += ` · ${b(g.late + " " + card.firstLateLabel)}`;
    } else if (card.firstEarlyMs > 0 && card.firstEarlyLabel) {
      text += ` · ${b("Рано " + card.firstEarlyLabel)}`;
    }
  }
  text += `\n📤 ${b(g.leftCap)}: ${b(card.clock)}`;
  text += `\n📏 ${b("Норма")}: ${b(norm)}`;
  text += `\n✅ ${b("Отработано")}: ${b(worked)}`;

  if (card.overtimeMs > 0 && card.overtimeLabel) {
    text += `\n💪 ${b("Сверхурочно")}: ${b(card.overtimeLabel)}`;
  }

  const salary = card.monthlySalary || 0;
  const dayDebtMs = card.dayDebtMs || 0;
  const overtimeMs = card.overtimeMs || 0;
  const dayBalMs = overtimeMs - dayDebtMs;

  if (dayDebtMs <= 60_000 && dayBalMs <= 0) {
    text += `\n🟢 ${b("Норма выполнена")}`;
    if (overtimeMs > 0 && card.overtimeLabel) {
      text += `\n💪 ${b("Доп. работа")}: ${b(card.overtimeLabel)}`;
    }
  }

  if (salary) {
    if (dayBalMs < 0) {
      text += `\n💰 ${b("Долг за день")}: ${b(fmtMoneySom(salary, dayBalMs))}`;
    }
    if (dayBalMs > 0) {
      text += `\n➕ ${b("Баланс")}: ${b(fmtMoneySom(salary, dayBalMs))}`;
    }
    const monthBalMs = card.monthBalanceMs ?? dayBalMs;
    const monthMoney = fmtMoneySom(salary, monthBalMs);
    if (monthMoney) {
      const monthLabel = monthBalMs < 0 ? "Долг за месяц" : "Баланс за месяц";
      text += `\n📊 ${b(monthLabel)}: ${b(monthMoney)}`;
    }
  } else if (dayDebtMs > 60_000) {
    text += `\n💰 ${b("Долг за день")}: ${b(fmtDurationNorm(dayDebtMs))}`;
  }

  if (pointsEnabled() && card.dayPoints != null) {
    text += `\n📊 ${b("Балл")}: ${b(formatPointsSigned(card.dayPoints))}`;
  }

  return text;
}

function appendNoShiftSummary(text, card) {
  const g = ruPerson(card.staffKey, card.staffName);
  if (card.kind === "left") {
    if (card.firstInClock) {
      text += `\n📥 ${b(g.arrivedCap)}: ${b(card.firstInClock)}`;
    }
    text += `\n📤 ${b(g.leftCap)}: ${b(card.clock)}`;
    text += `\n✅ ${b("Отработано")}: ${b(fmtDurationNorm(card.dayWorkedMs || 0))}`;
  } else {
    text += `\n🕐 ${b(g.arrivedCap)}: ${b(card.clock)}`;
  }
  return text;
}

/** Сотрудники без смены (админ): только приход/уход и часы */
function formatNoShiftCaption(card) {
  const who = mention(card.staffName, card.telegramId);
  const g = ruPerson(card.staffKey, card.staffName);
  const label = card.kind === "left" ? g.left : g.arrived;
  const icon = card.kind === "left" ? "📤" : "📥";

  let text = `${icon} ${b(label)}`;
  if (card.manual) text = `✍️ ${text}`;
  text += `\n👤 ${who}`;
  if (card.uniformCategory) {
    text += `\n🪖 ${b(card.uniformCategory)}`;
  }
  return appendNoShiftSummary(text, card);
}

/** 1-сообщение: подпись под фото */
export function formatShortCaption(card) {
  if (card.noShift) return formatNoShiftCaption(card);

  const who = mention(card.staffName, card.telegramId);
  const g = ruPerson(card.staffKey, card.staffName);
  const label = kindLabel(card.kind, g);
  const icon = KIND_ICON[card.kind] || "📌";
  const shift =
    !card.noShift &&
    (card.shiftLabel ||
      (card.shiftStart && card.shiftEnd
        ? `${card.shiftStart} — ${card.shiftEnd}`
        : null));

  let text = `${icon} ${b(label)}`;
  if (card.manual) text = `✍️ ${text}`;
  text += `\n👤 ${who}`;
  if (card.uniformCategory) {
    text += `\n🪖 ${b(card.uniformCategory)}`;
  }
  text += `\n🕐 ${b(card.clock)}`;
  if (shift) text += `\n📋 ${b("Смена")}: ${b(shift)}`;

  if (card.kind === "arrived") {
    if (card.lateMs > 0 && card.lateLabel) {
      text += `\n⏰ ${b(g.late)}: ${b(card.lateLabel)}`;
      text += `\n<i>После начала смены ${card.shiftStart}</i>`;
    } else if (card.earlyMs > 0 && card.earlyLabel) {
      text += `\n⏳ ${b(g.early)}: ${b(card.earlyLabel)}`;
      text += `\n<i>До начала смены ${card.shiftStart}</i>`;
    } else if (!card.noShift) {
      text += `\n🟢 ${b("Вовремя")}`;
    }
  }

  if (card.kind === "returned") {
    if (card.breakMs > 0 && card.breakLabel) {
      text += `\n☕ ${b("Перерыв")}: ${b(card.breakLabel)}`;
    }
  }

  if (card.kind === "left" && !card.noShift) {
    text = appendLeaveSummary(text, card);
  }

  return text;
}

/** 2-сообщение: ping-таблица */
export function formatPingBreakdown(card) {
  const who = mention(card.staffName, card.telegramId);
  const month = periodLabel(card.periodKey);
  const sm = shiftMs(card);
  const dayLeft = Math.max(0, sm - card.dayWorkedMs);
  const g = ruPerson(card.staffKey, card.staffName);
  const label = kindLabel(card.kind, g);
  const dayIso = card.dayKey || dayKey();

  const rows = [
    "Показатель             | Значение",
    "-----------------------|------------------",
    `Состояние              | ${label}`,
    `Норма дня              | ${fmtDurationNorm(sm)}`,
    `Отработано сегодня     | ${fmtDurationNorm(card.dayWorkedMs)}`,
  ];

  if (dayLeft > 60_000) {
    const salary = card.monthlySalary || 0;
    const dayBalMs = (card.overtimeMs || 0) - (card.dayDebtMs || 0);
    const dayMoney = fmtMoneySom(salary, dayBalMs);
    const monthMoney = fmtMoneySom(salary, card.monthBalanceMs ?? 0);
    if (dayMoney) {
      rows.push(`Долг за день           | ${stripMoneySuffix(dayMoney)}`);
      if (monthMoney) rows.push(`Долг за месяц          | ${stripMoneySuffix(monthMoney)}`);
    } else {
      rows.push(
        `Долг работодателю      | ${fmtDurationNorm(dayLeft)}`,
        `Расчёт                 | ${fmtDurationNorm(sm)} - ${fmtDurationNorm(card.dayWorkedMs)}`
      );
    }
  } else {
    rows.push("Итог                   | Норма выполнена");
  }

  rows.push(
    "-----------------------|------------------",
    `Месяц (${month})`,
    `Всего отработано       | ${fmtDurationNorm(card.monthWorkedMs)}`,
    `Общий долг             | ${fmtDurationNorm(card.monthDebtMs)}`,
    `Рабочих дней           | ${card.workDays}`
  );

  if (card.kind !== "left" && card.status === "in") {
    rows.push(`Состояние              | Сейчас на работе`);
  }

  return (
    `📊 ${b("ТАБЛИЦА РАБОЧЕГО ВРЕМЕНИ")}\n` +
    `👤 ${who} · ${dayIso} · ${b(card.clock)}\n\n` +
    preTable(rows)
  );
}

export function formatGroupCaption(card) {
  return formatShortCaption(card);
}
