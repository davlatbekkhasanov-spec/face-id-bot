/** Admin keyboards — Russian labels, old Uzbek buttons still accepted. */

import { ruPerson } from "./gender.mjs";

export function staffReplyLabel(s) {
  const last = (s.lastName || "").trim();
  const first = (s.firstName || "").trim();
  if (last && first) return `${last} ${first}`;
  return first || last || "?";
}

export function staffKeyByReplyLabel(text, employees) {
  const t = String(text || "").trim();
  for (const [key, s] of Object.entries(employees.staff || {})) {
    if (staffReplyLabel(s) === t) return key;
  }
  return null;
}

export function isAny(text, ...labels) {
  return labels.includes(String(text || "").trim());
}

export const BTN = {
  reports: "📊 Отчёты",
  whoWorking: "👷 Кто на работе",
  debtors: "💰 Все должники",
  today: "📅 Сегодня",
  todayDebt: "⚠️ Долг за сегодня",
  leaders: "🏆 Рейтинг месяца",
  tabel: "📋 Табель",
  dataDays: "📆 Дни данных",
  deleteData: "🗑 Удалить данные",
  restoreData: "🔄 Восстановить данные",
  absent: "⚠️ Нет на работе",
  enterDay: "📝 Ввести день",
  staff: "◀️ Сотрудники",
  close: "✖️ Закрыть",
  arrived: "▶️ Пришёл",
  left: "⏹ Ушёл",
  enterTime: "🕐 Ввести время",
  testReset: "🧪 Тестовая очистка",
  back: "◀️ Назад",
  backReports: "◀️ Отчёты",
  cancel: "❌ Отмена",
  confirmDelete: "✅ Да, удалить",
  confirmReset: "✅ Да, очистить",
  myShift: "📋 Моя смена",
  manual: "✍️ Вручную приход/уход",
  terminalUpload: "📤 Terminalga yuklash",
};

export const ALIAS = {
  reports: [BTN.reports, "📊 Hisobotlar"],
  whoWorking: [BTN.whoWorking, "👷 Kimlar ishda"],
  debtors: [BTN.debtors, "💰 Jami qarzdorlar"],
  today: [BTN.today, "📅 Bugungi holat"],
  todayDebt: [BTN.todayDebt, "⚠️ Bugungi qarz"],
  leaders: [BTN.leaders, "🏆 Oy reytingi"],
  tabel: [BTN.tabel, "📋 Tabel"],
  dataDays: [BTN.dataDays, "📆 Ma'lumot kunlari"],
  deleteData: [BTN.deleteData, "🗑 Ma'lumot o'chirish"],
  restoreData: [BTN.restoreData, "🔄 Ma'lumot tiklash"],
  absent: [BTN.absent, "⚠️ Kelmadi"],
  enterDay: [BTN.enterDay, "📝 Kun kiritish"],
  staff: [BTN.staff, "◀️ Hodimlar"],
  close: [BTN.close, "✖️ Yopish"],
  arrived: [BTN.arrived, "▶️ Keldi"],
  left: [BTN.left, "⏹ Ketdi"],
  enterTime: [BTN.enterTime, "🕐 Vaqt kiritish"],
  testReset: [BTN.testReset, "🧪 Test tozalash"],
  back: [BTN.back, "◀️ Orqaga"],
  backReports: [BTN.backReports, "◀️ Hisobotlar"],
  cancel: [BTN.cancel, "❌ Bekor"],
  confirmDelete: [BTN.confirmDelete, "✅ Ha, o'chirish"],
  confirmReset: [BTN.confirmReset, "✅ Ha, tozalash"],
  myShift: [BTN.myShift, "📋 Mening smenam"],
  terminalUpload: [BTN.terminalUpload],
};

export function isBtn(text, key) {
  return isAny(text, ...(ALIAS[key] || []));
}

function adminStaffExcludeSet(employees) {
  const raw = employees?.adminStaffExclude;
  if (!Array.isArray(raw) || !raw.length) return null;
  return new Set(raw.map(String));
}

export function adminStaffReplyKeyboard(employees) {
  const excluded = adminStaffExcludeSet(employees);
  const rows = Object.entries(employees.staff || {})
    .filter(([key]) => !excluded?.has(String(key)))
    .map(([, s]) => [{ text: staffReplyLabel(s) }])
    .sort((a, b) => a[0].text.localeCompare(b[0].text, "ru"));
  rows.push([{ text: BTN.reports }]);
  return { keyboard: rows, resize_keyboard: true };
}

export function adminReportsReplyKeyboard() {
  return {
    keyboard: [
      [{ text: BTN.whoWorking }, { text: BTN.debtors }],
      [{ text: BTN.today }, { text: BTN.todayDebt }],
      [{ text: BTN.leaders }, { text: BTN.tabel }],
      [{ text: BTN.dataDays }, { text: BTN.deleteData }],
      [{ text: BTN.restoreData }, { text: BTN.absent }],
      [{ text: BTN.enterDay }],
      [{ text: BTN.terminalUpload }],
      [{ text: BTN.staff }, { text: BTN.close }],
    ],
    resize_keyboard: true,
  };
}

export function adminActionReplyKeyboard() {
  return {
    keyboard: [
      [{ text: BTN.arrived }, { text: BTN.left }],
      [{ text: BTN.enterTime }],
      [{ text: BTN.testReset }],
      [{ text: BTN.staff }],
    ],
    resize_keyboard: true,
  };
}

export function removeReplyKeyboard() {
  return { remove_keyboard: true };
}

export function adminMainKeyboard() {
  return {
    inline_keyboard: [
      [{ text: BTN.manual, callback_data: "adm:pick" }],
      [{ text: BTN.absent, callback_data: "adm:abspick" }],
    ],
  };
}

export function employeePickKeyboard(employees) {
  const rows = [];
  const staff = Object.entries(employees.staff || {});
  for (let i = 0; i < staff.length; i += 2) {
    const row = [];
    for (let j = i; j < Math.min(i + 2, staff.length); j++) {
      const [key, s] = staff[j];
      row.push({ text: staffReplyLabel(s), callback_data: `adm:emp:${key}` });
    }
    rows.push(row);
  }
  rows.push([{ text: BTN.back, callback_data: "adm:menu" }]);
  return { inline_keyboard: rows };
}

export function absenceTestPickKeyboard(employees) {
  const rows = [];
  const staff = Object.entries(employees.staff || {}).filter(([, s]) => !s?.noShift);
  for (let i = 0; i < staff.length; i += 2) {
    const row = [];
    for (let j = i; j < Math.min(i + 2, staff.length); j++) {
      const [key, s] = staff[j];
      row.push({ text: staffReplyLabel(s), callback_data: `adm:abssend:${key}` });
    }
    rows.push(row);
  }
  rows.push([{ text: BTN.back, callback_data: "adm:menu" }]);
  return { inline_keyboard: rows };
}

export function actionKeyboard(staffKey) {
  const g = ruPerson(staffKey);
  return {
    inline_keyboard: [
      [
        { text: `▶️ ${g.arrivedCap}`, callback_data: `adm:in:${staffKey}` },
        { text: `⏹ ${g.leftCap}`, callback_data: `adm:out:${staffKey}` },
      ],
      [{ text: BTN.enterTime, callback_data: `adm:wt:${staffKey}` }],
      [{ text: BTN.back, callback_data: "adm:pick" }],
    ],
  };
}

export function manualTimeKeyboard(staffKey, hhmm) {
  const compact = hhmm.replace(":", "");
  const g = ruPerson(staffKey);
  return {
    inline_keyboard: [
      [
        { text: `▶️ ${g.arrivedCap} ${hhmm}`, callback_data: `adm:win:${staffKey}:${compact}` },
        { text: `⏹ ${g.leftCap} ${hhmm}`, callback_data: `adm:wout:${staffKey}:${compact}` },
      ],
      [{ text: BTN.back, callback_data: `adm:emp:${staffKey}` }],
    ],
  };
}

export function employeeMenuKeyboard() {
  return {
    keyboard: [[{ text: BTN.myShift }]],
    resize_keyboard: true,
  };
}
