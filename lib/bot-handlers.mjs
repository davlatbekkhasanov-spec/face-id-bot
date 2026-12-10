import { canUseBot, staffKeyByTelegramId, isRegisteredEmployee, isGroupChat } from "./access.mjs";
import { buildManualCard } from "./manual-attendance.mjs";
import { sendManualAndStore } from "./process-event.mjs";
import { shiftStartFor, shiftEndFor, shiftMsFor, formatShiftLabel, hasShiftTracking } from "./shifts.mjs";
import { fmtDuration, dayKeyFromParts, dayKey, fmtDurationNorm } from "./period.mjs";
import {
  adminMainKeyboard,
  employeePickKeyboard,
  absenceTestPickKeyboard,
  actionKeyboard,
  manualTimeKeyboard,
  employeeMenuKeyboard,
  adminStaffReplyKeyboard,
  adminActionReplyKeyboard,
  adminReportsReplyKeyboard,
  removeReplyKeyboard,
  staffKeyByReplyLabel,
  staffReplyLabel,
  isBtn,
} from "./admin-ui.mjs";
import { REPORT_BUTTONS, buildAdminReportPhoto, buildAdminReportText, reportsMenuIntro } from "./admin-reports.mjs";
import { buildTimesheetForRange } from "./timesheet-report.mjs";
import {
  applyExcusedAbsence,
  applyUnexcusedAbsence,
} from "./absence-db.mjs";
import { formatAbsenceResolvedMessage, sendAbsenceAlertManual } from "./absence-alerts.mjs";
import { queueDefaultTerminalUpload } from "./admin-terminal-upload.mjs";
import {
  buildMonthPickKeyboard,
  buildDayPickKeyboard,
  monthPickLabel,
  startTabelPickMessage,
  pickReplyMarkup,
  TABEL_BACK,
  TABEL_BACK_SET,
  TABEL_CANCEL_SET,
} from "./timesheet-pick.mjs";
import {
  buildDaysListPhoto,
  buildDaysListText,
  buildDeleteDayKeyboard,
  deleteConfirmKeyboard,
  dayPickLabel,
  listDataDays,
  performDayDelete,
} from "./admin-data-manage.mjs";
import {
  buildStaffResetDayKeyboard,
  listStaffDataDays,
  performStaffDayReset,
  staffResetConfirmKeyboard,
  staffResetConfirmText,
  staffResetDayLabel,
  startStaffResetIntro,
} from "./admin-staff-reset.mjs";
import { pushFaceIdToHub } from "./yordamchi-push.mjs";
import { fmtDayHuman } from "./admin-report-data.mjs";
import { getStaffState } from "./db.mjs";
import { displayName } from "./attendance-core.mjs";
import {
  backfillFromTelegramExport,
  importKeldiKetdiCaption,
  restoreAllAttendanceData,
} from "./attendance-log.mjs";
import { importDeviceBackfillJson } from "./device-backfill.mjs";
import { formatRestoreReport } from "./attendance-restore.mjs";
import {
  saveManualDayKeldiKetdi,
  formatManualDaySavedMessage,
  normHHMM,
  startFixDayTimeState,
  buildFixDayTimePrompt,
  buildFixDayCompleteMessage,
} from "./manual-day-fix.mjs";

function isAdmin(uid, adminIds) {
  return adminIds.has(Number(uid));
}

function startFixDayPick(ctx, uid, chatId, tgSend, employees) {
  ctx.pending?.set(uid, { mode: "fixday_staff" });
  return tgSend(
    chatId,
    "📝 <b>Ввод дня</b>\n\nПриход/уход за день, который не попал с Face ID.\n\n1️⃣ Выберите сотрудника:",
    { reply_markup: adminStaffReplyKeyboard(employees) }
  );
}

function startFixDayMonth(ctx, uid, chatId, tgSend, employees, staffKey) {
  const pick = buildMonthPickKeyboard({ withBack: true });
  ctx.pending?.set(uid, { mode: "fixday_month", staffKey, monthMap: pick.monthMap });
  const name = staffReplyLabel(employees.staff?.[staffKey]);
  return tgSend(
    chatId,
    `📝 <b>Ввод дня</b>\n👤 ${name}\n\n2️⃣ Выберите месяц:`,
    { reply_markup: pickReplyMarkup(pick) }
  );
}

async function sendManual(ctx, chatId, uid, key, intent, clockHHMM = null) {
  const { dataDir, botToken, employees, tgSend } = ctx;
  const r = buildManualCard(key, employees, intent, clockHHMM);
  if (r.error) {
    await tgSend(chatId, `⚠️ ${r.error}`);
    return false;
  }
  await sendManualAndStore(dataDir, botToken, ctx, r.card, employees);
  const when = clockHHMM ? ` · ${clockHHMM}` : "";
  await tgSend(chatId, `✅ Отправлено: <b>${r.card.staffName}</b>${when}`, {
    reply_markup: adminStaffReplyKeyboard(employees),
  });
  if (uid != null) ctx.pending?.delete(uid);
  return true;
}

function startTabelPick(ctx, uid, chatId, tgSend) {
  try {
    const pick = buildMonthPickKeyboard();
    ctx.pending?.set(uid, { mode: "tabel_from_month", monthMap: pick.monthMap });
    return tgSend(chatId, startTabelPickMessage(), { reply_markup: pickReplyMarkup(pick) });
  } catch (e) {
    console.warn("tabel pick:", e.message);
    return tgSend(chatId, `⚠️ Не удалось открыть табель: ${e.message}`, {
      reply_markup: adminReportsReplyKeyboard(),
    });
  }
}

async function sendTabelForRange(ctx, chatId, tgSend, employees, fromKey, toKey, uid) {
  try {
    const report = await buildTimesheetForRange(employees, fromKey, toKey);
    ctx.pending?.delete(uid);
    if (!report.excel?.buffer) {
      return tgSend(chatId, report.emptyMessage || "Нет данных.", {
        reply_markup: adminReportsReplyKeyboard(),
      });
    }
    return ctx.tgSendDocument(
      chatId,
      report.excel.buffer,
      report.excel.filename,
      report.caption,
      { reply_markup: adminReportsReplyKeyboard() }
    );
  } catch (e) {
    console.warn("timesheet:", e.message);
    return tgSend(chatId, `⚠️ Ошибка табеля: ${e.message}`, {
      reply_markup: adminReportsReplyKeyboard(),
    });
  }
}

function showReportsMenu(ctx, uid, chatId, tgSend) {
  ctx.pending?.delete(uid);
  return tgSend(chatId, reportsMenuIntro(), {
    reply_markup: adminReportsReplyKeyboard(),
  });
}

async function sendDaysListReport(ctx, chatId) {
  try {
    const result = await buildDaysListPhoto();
    if (result?.png) {
      return ctx.tgSendPhoto(chatId, result.png, result.caption, {
        reply_markup: adminReportsReplyKeyboard(),
      });
    }
  } catch (e) {
    console.warn("days list png:", e.message);
  }
  return ctx.tgSend(chatId, buildDaysListText(), {
    reply_markup: adminReportsReplyKeyboard(),
  });
}

function startDeleteDayPick(ctx, uid, chatId, tgSend) {
  const days = listDataDays(20);
  if (!days.length) {
    return tgSend(chatId, "📭 O'chirish uchun saqlangan kun yo'q.", {
      reply_markup: adminReportsReplyKeyboard(),
    });
  }
  const dayMap = {};
  for (const d of days) dayMap[dayPickLabel(d)] = d.day_key;
  ctx.pending?.set(uid, { mode: "delete_pick", dayMap });
  return tgSend(
    chatId,
    "🗑 <b>Удаление данных</b>\n\nВыберите день, который нужно удалить:",
    { reply_markup: buildDeleteDayKeyboard(days) }
  );
}

function showStaffList(ctx, uid, chatId, tgSend) {
  ctx.pending?.set(uid, { mode: "staff_list" });
  return tgSend(chatId, "👤 Выберите сотрудника:", {
    reply_markup: adminStaffReplyKeyboard(ctx.employees),
  });
}

function showStaffActions(ctx, uid, chatId, tgSend, staffKey) {
  const s = ctx.employees.staff?.[staffKey];
  if (!s) return tgSend(chatId, "Сотрудник не найден.");
  const name = staffReplyLabel(s);
  const shift = hasShiftTracking(s) ? formatShiftLabel(s, staffKey) : "Смены нет";
  ctx.pending?.set(uid, { mode: "action", staffKey });
  return tgSend(chatId, `😊 <b>${name}</b>\n📋 ${shift}`, {
    reply_markup: adminActionReplyKeyboard(),
  });
}

function startStaffTestReset(ctx, uid, chatId, tgSend, staffKey) {
  const days = listStaffDataDays(staffKey, 12);
  if (!days.length) {
    return tgSend(chatId, "📭 Для этого сотрудника нет дней, которые можно удалить.", {
      reply_markup: adminActionReplyKeyboard(),
    });
  }
  const dayMap = {};
  for (const d of days) dayMap[staffResetDayLabel(d)] = d.day_key;
  ctx.pending?.set(uid, { mode: "reset_staff_pick", staffKey, dayMap });
  return tgSend(chatId, startStaffResetIntro(staffKey, ctx.employees), {
    reply_markup: buildStaffResetDayKeyboard(days),
  });
}

function parseTimeCallback(data, prefix) {
  const rest = data.slice(prefix.length);
  const i = rest.indexOf(":");
  if (i < 0) return null;
  const key = rest.slice(0, i);
  const compact = rest.slice(i + 1);
  if (!/^\d{3,4}$/.test(compact)) return null;
  const hhmm =
    compact.length === 3
      ? `${compact[0]}:${compact.slice(1)}`
      : `${compact.slice(0, 2)}:${compact.slice(2)}`;
  return { key, hhmm };
}

export async function handleCallbackQuery(q, ctx) {
  const { employees, adminIds, tgAnswer, tgSend } = ctx;
  const uid = q.from?.id;
  const chatId = q.message?.chat?.id;
  const data = q.data || "";

  await tgAnswer(q.id);

  if (!isAdmin(uid, adminIds)) {
    return tgSend(chatId, "⛔ Только админ.");
  }

  if (data === "adm:menu") {
    ctx.pending?.delete(uid);
    return tgSend(chatId, adminWelcome(), { reply_markup: adminMainKeyboard() });
  }

  if (data === "adm:pick") {
    ctx.pending?.delete(uid);
    return showStaffList(ctx, uid, chatId, tgSend);
  }

  if (data === "adm:termupload") {
    const r = queueDefaultTerminalUpload(ctx.dataDir, uid);
    if (!r.ok) {
      return tgSend(chatId, `⚠️ ${r.error}`, { reply_markup: adminReportsReplyKeyboard() });
    }
    const keys = r.added.length ? r.added.join(", ") : "—";
    const skip = r.skipped.length ? `\n⏭ Navbatda bor: ${r.skipped.join(", ")}` : "";
    return tgSend(
      chatId,
      `📤 <b>Terminalga yuklash</b>\n\n` +
        `Navbatga: <code>${keys}</code>${skip}\n\n` +
        `Terminal LAN: <code>${r.ip}</code>\n${r.message}`,
      { reply_markup: adminReportsReplyKeyboard() }
    );
  }

  if (data === "adm:abspick") {
    ctx.pending?.delete(uid);
    return tgSend(chatId, "⚠️ <b>Нет на работе</b>\nВыберите сотрудника:", {
      reply_markup: absenceTestPickKeyboard(employees),
    });
  }

  if (data.startsWith("adm:abssend:")) {
    const key = data.slice(12);
    const r = await sendAbsenceAlertManual(ctx, chatId, key);
    if (!r.ok) return tgSend(chatId, `⚠️ ${r.error}`);
    return tgSend(chatId, `✅ <b>${r.name}</b> — уведомление отправлено.`, {
      reply_markup: adminMainKeyboard(),
    });
  }

  if (data.startsWith("adm:emp:")) {
    ctx.pending?.delete(uid);
    const key = data.slice(8);
    const s = employees.staff?.[key];
    if (!s) return tgSend(chatId, "Сотрудник не найден.");
    const name = displayName(key, {}, employees);
    const shift = hasShiftTracking(s) ? formatShiftLabel(s, key) : "Смены нет";
    return tgSend(chatId, `😊 <b>${name}</b>\n📋 ${shift}`, { reply_markup: actionKeyboard(key) });
  }

  if (data.startsWith("adm:wt:")) {
    const key = data.slice(7);
    if (!employees.staff?.[key]) return tgSend(chatId, "Сотрудник не найден.");
    ctx.pending?.set(uid, { staffKey: key, mode: "time" });
    const name = displayName(key, {}, employees);
    return tgSend(
      chatId,
      `🕐 <b>${name}</b>\nОтправьте время: <code>14:30</code> (HH:MM)`
    );
  }

  if (data.startsWith("adm:in:")) {
    const key = data.slice(7);
    return sendManual(ctx, chatId, uid, key, "in");
  }

  if (data.startsWith("adm:out:")) {
    const key = data.slice(8);
    return sendManual(ctx, chatId, uid, key, "out");
  }

  if (data.startsWith("adm:win:")) {
    const p = parseTimeCallback(data, "adm:win:");
    if (!p) return tgSend(chatId, "Неверное время.");
    ctx.pending?.delete(uid);
    return sendManual(ctx, chatId, uid, p.key, "in", p.hhmm);
  }

  if (data.startsWith("adm:wout:")) {
    const p = parseTimeCallback(data, "adm:wout:");
    if (!p) return tgSend(chatId, "Неверное время.");
    ctx.pending?.delete(uid);
    return sendManual(ctx, chatId, uid, p.key, "out", p.hhmm);
  }

  if (data.startsWith("abs:e:")) {
    const key = data.slice(6);
    const staff = employees.staff?.[key];
    if (!staff) return tgSend(chatId, "Сотрудник не найден.");
    const dk = dayKey();
    const name = staffReplyLabel(staff);
    applyExcusedAbsence(dk, key, name);
    const text = formatAbsenceResolvedMessage(name, "excused", dk);
    if (ctx.tgEdit && q.message?.message_id) {
      return ctx.tgEdit(chatId, q.message.message_id, text);
    }
    return tgSend(chatId, text);
  }

  if (data.startsWith("abs:u:")) {
    const key = data.slice(6);
    const staff = employees.staff?.[key];
    if (!staff) return tgSend(chatId, "Сотрудник не найден.");
    const dk = dayKey();
    const name = staffReplyLabel(staff);
    applyUnexcusedAbsence(dk, key, name, employees);
    const text = formatAbsenceResolvedMessage(name, "unexcused", dk);
    if (ctx.tgEdit && q.message?.message_id) {
      return ctx.tgEdit(chatId, q.message.message_id, text);
    }
    return tgSend(chatId, text);
  }
}

function adminInbox(ctx, uid, chatId) {
  if (ctx.adminChatId) return ctx.adminChatId;
  return chatId;
}

async function tryImportForwardedKeldiKetdi(msg, employees, adminChat, tgSend) {
  const whenSec = msg.forward_date || msg.date;
  if (!whenSec) return false;
  const caption = String(msg.caption || msg.text || "").trim();
  if (!caption || !/KETDI|ИШДАН КЕТДИ|УШЁЛ|УШЕЛ|УШЛА/i.test(caption)) return false;

  const dk = dayKey(whenSec * 1000);
  const r = importKeldiKetdiCaption(caption, dk, employees);
  if (!r) {
    return tgSend(adminChat, "⚠️ Не удалось прочитать сообщение. Нужен текст об уходе (Пришёл/Пришла, Ушёл/Ушла).");
  }
  return tgSend(
    adminChat,
    `✅ <b>Tiklandi</b>\n👤 ${r.staffName}\n📅 ${fmtDayHuman(dk)}\n` +
      `📥 ${r.keldi} → 📤 ${r.ketdi}\n⏱ ${fmtDurationNorm(r.workedMs)}`,
    { reply_markup: adminReportsReplyKeyboard() }
  );
}

async function handleTelegramExportUpload(msg, ctx, employees, adminChat, tgSend) {
  const doc = msg.document;
  if (!doc) return false;
  const name = String(doc.file_name || "").toLowerCase();
  if (!name.endsWith(".json")) return false;

  await tgSend(adminChat, "⏳ Читаем JSON...");
  const file = await ctx.tg.getFile(doc.file_id);
  const buf = await ctx.tg.downloadFile(file.file_path);
  let parsed;
  try {
    parsed = JSON.parse(buf.toString("utf8"));
  } catch {
    return tgSend(adminChat, "⚠️ Не удалось прочитать JSON.", {
      reply_markup: adminReportsReplyKeyboard(),
    });
  }

  let imported = null;
  if (parsed?.source === "face-id-terminal" || parsed?.days?.[0]?.staff_key) {
    imported = importDeviceBackfillJson(parsed, employees, { force: Boolean(parsed.force) });
  } else {
    imported = backfillFromTelegramExport(parsed, employees);
  }
  const restored = restoreAllAttendanceData(employees);
  return tgSend(adminChat, formatRestoreReport(restored, imported), {
    reply_markup: adminReportsReplyKeyboard(),
  });
}

export async function handleMessage(msg, ctx) {
  const { employees, adminIds, tgSend } = ctx;
  const uid = msg.from?.id;
  const chatId = msg.chat?.id;
  const text = (msg.text || "").trim();
  const adminChat = adminInbox(ctx, uid, chatId);

  if (!chatId) return;

  if (isAdmin(uid, adminIds)) {
    if (msg.forward_date || msg.forward_origin) {
      return tryImportForwardedKeldiKetdi(msg, employees, adminChat, tgSend);
    }
    if (msg.document) {
      return handleTelegramExportUpload(msg, ctx, employees, adminChat, tgSend);
    }
    if (!text) return;
    if (/^\/(start|panel|admin|qo?lda)(@\w+)?$/i.test(text) || text === "🎛 Admin") {
      ctx.pending?.delete(uid);
      return tgSend(chatId, adminWelcome(), {
        reply_markup: adminStaffReplyKeyboard(employees),
      });
    }

    if (isBtn(text, "reports")) {
      return showReportsMenu(ctx, uid, adminChat, tgSend);
    }

    if (isBtn(text, "dataDays")) {
      return sendDaysListReport(ctx, adminChat);
    }

    if (isBtn(text, "deleteData")) {
      return startDeleteDayPick(ctx, uid, adminChat, tgSend);
    }

    if (isBtn(text, "restoreData")) {
      const restored = restoreAllAttendanceData(employees);
      return tgSend(
        adminChat,
        formatRestoreReport(restored) +
          "\n\n<b>Старые дни:</b> перешлите в этого бота сообщения об уходе из группы (<b>forward</b>, можно с телефона).",
        { reply_markup: adminReportsReplyKeyboard() }
      );
    }

    if (isBtn(text, "terminalUpload")) {
      const r = queueDefaultTerminalUpload(ctx.dataDir, uid);
      if (!r.ok) {
        return tgSend(adminChat, `⚠️ ${r.error}`, { reply_markup: adminReportsReplyKeyboard() });
      }
      const keys = r.added.length ? r.added.join(", ") : "—";
      const skip = r.skipped.length ? `\n⏭ Navbatda bor: ${r.skipped.join(", ")}` : "";
      return tgSend(
        adminChat,
        `📤 <b>Terminalga yuklash</b>\n\n` +
          `Davrbek, Asadbek, Shuxrat\nNavbatga: <code>${keys}</code>${skip}\n\n` +
          `Terminal LAN: <code>${r.ip}</code>\n${r.message}`,
        { reply_markup: adminReportsReplyKeyboard() }
      );
    }

    if (isBtn(text, "absent")) {
      return tgSend(adminChat, "⚠️ <b>Нет на работе</b>\nВыберите сотрудника:", {
        reply_markup: absenceTestPickKeyboard(employees),
      });
    }

    if (isBtn(text, "enterDay")) {
      return startFixDayPick(ctx, uid, adminChat, tgSend, employees);
    }

    if (isBtn(text, "backReports")) {
      return showReportsMenu(ctx, uid, adminChat, tgSend);
    }

    if (isBtn(text, "close")) {
      ctx.pending?.delete(uid);
      return tgSend(chatId, "Закрыто.", { reply_markup: removeReplyKeyboard() });
    }

    if (isBtn(text, "tabel") || /tabel|табель/i.test(text)) {
      return startTabelPick(ctx, uid, chatId, tgSend);
    }

    if (REPORT_BUTTONS[text]) {
      const kind = REPORT_BUTTONS[text];
      try {
        const result = await buildAdminReportPhoto(kind, employees);
        if (result?.png) {
          return ctx.tgSendPhoto(adminChat, result.png, result.caption, {
            reply_markup: adminReportsReplyKeyboard(),
          });
        }
      } catch (e) {
        console.warn("report png:", e.message);
      }
      const fallback = buildAdminReportText(kind, employees);
      if (fallback) {
        return tgSend(adminChat, fallback, { reply_markup: adminReportsReplyKeyboard() });
      }
    }

    if (isBtn(text, "staff")) {
      ctx.pending?.delete(uid);
      return showStaffList(ctx, uid, adminChat, tgSend);
    }

    const pending = ctx.pending?.get(uid);

    if (pending?.mode === "tabel_from_month") {
      if (isBtn(text, "cancel")) return showReportsMenu(ctx, uid, adminChat, tgSend);
      const ym = pending.monthMap?.[text];
      if (!ym) return;
      const pick = buildDayPickKeyboard(ym);
      ctx.pending.set(uid, { mode: "tabel_from_day", fromYm: ym, dayMap: pick.dayMap });
      return tgSend(
        chatId,
        `📋 <b>ТАБЕЛЬ</b>\n\n📅 Месяц начала: <b>${monthPickLabel(ym)}</b>\n\n2️⃣ <b>Выберите день начала</b>:`,
        { reply_markup: pickReplyMarkup(pick) }
      );
    }

    if (pending?.mode === "tabel_from_day") {
      if (isBtn(text, "cancel")) return showReportsMenu(ctx, uid, adminChat, tgSend);
      if (isBtn(text, "back")) return startTabelPick(ctx, uid, chatId, tgSend);
      const fromDay = pending.dayMap?.[text];
      if (!fromDay) return;
      const pick = buildMonthPickKeyboard({ withBack: true });
      ctx.pending.set(uid, {
        mode: "tabel_to_month",
        fromYm: pending.fromYm,
        fromDay,
        monthMap: pick.monthMap,
      });
      return tgSend(
        chatId,
        `📋 <b>ТАБЕЛЬ</b>\n\n▶️ Начало: <b>${fromDay}</b> ${monthPickLabel(pending.fromYm)}\n\n3️⃣ <b>Выберите месяц окончания</b>:`,
        { reply_markup: pickReplyMarkup(pick) }
      );
    }

    if (pending?.mode === "tabel_to_month") {
      if (isBtn(text, "cancel")) return showReportsMenu(ctx, uid, adminChat, tgSend);
      if (isBtn(text, "back")) {
        const pick = buildDayPickKeyboard(pending.fromYm);
        ctx.pending.set(uid, { mode: "tabel_from_day", fromYm: pending.fromYm, dayMap: pick.dayMap });
        return tgSend(
          chatId,
          `📋 <b>ТАБЕЛЬ</b>\n\n📅 Месяц начала: <b>${monthPickLabel(pending.fromYm)}</b>\n\n2️⃣ <b>Выберите день начала</b>:`,
          { reply_markup: pickReplyMarkup(pick) }
        );
      }
      const toYm = pending.monthMap?.[text];
      if (!toYm) return;
      const pick = buildDayPickKeyboard(toYm);
      ctx.pending.set(uid, {
        mode: "tabel_to_day",
        fromYm: pending.fromYm,
        fromDay: pending.fromDay,
        toYm,
        dayMap: pick.dayMap,
      });
      return tgSend(
        chatId,
        `📋 <b>ТАБЕЛЬ</b>\n\n▶️ Начало: <b>${pending.fromDay}</b> ${monthPickLabel(pending.fromYm)}\n` +
          `📅 Месяц окончания: <b>${monthPickLabel(toYm)}</b>\n\n4️⃣ <b>Выберите день окончания</b>:`,
        { reply_markup: pickReplyMarkup(pick) }
      );
    }

    if (pending?.mode === "tabel_to_day") {
      if (isBtn(text, "cancel")) return showReportsMenu(ctx, uid, adminChat, tgSend);
      if (isBtn(text, "back")) {
        const pick = buildMonthPickKeyboard({ withBack: true });
        ctx.pending.set(uid, {
          mode: "tabel_to_month",
          fromYm: pending.fromYm,
          fromDay: pending.fromDay,
          monthMap: pick.monthMap,
        });
        return tgSend(
          chatId,
          `📋 <b>ТАБЕЛЬ</b>\n\n▶️ Начало: <b>${pending.fromDay}</b> ${monthPickLabel(pending.fromYm)}\n\n3️⃣ <b>Выберите месяц окончания</b>:`,
          { reply_markup: pickReplyMarkup(pick) }
        );
      }
      const toDay = pending.dayMap?.[text];
      if (!toDay) return;
      const fromKey = dayKeyFromParts(pending.fromYm, pending.fromDay);
      const toKey = dayKeyFromParts(pending.toYm, toDay);
      if (fromKey > toKey) {
        return tgSend(
          chatId,
          `⚠️ Дата окончания раньше даты начала.\n` +
            `Начало: ${pending.fromDay} ${monthPickLabel(pending.fromYm)}\n` +
            `Окончание: ${toDay} ${monthPickLabel(pending.toYm)}`
        );
      }
      await tgSend(chatId, "⏳ Готовим табель...");
      return sendTabelForRange(ctx, chatId, tgSend, employees, fromKey, toKey, uid);
    }

    if (pending?.mode === "fixday_staff") {
      if (isBtn(text, "reports")) return showReportsMenu(ctx, uid, adminChat, tgSend);
      const staffKey = staffKeyByReplyLabel(text, employees);
      if (staffKey) return startFixDayMonth(ctx, uid, adminChat, tgSend, employees, staffKey);
      return;
    }

    if (pending?.mode === "fixday_month") {
      if (isBtn(text, "cancel")) return showReportsMenu(ctx, uid, adminChat, tgSend);
      if (text === TABEL_BACK) return startFixDayPick(ctx, uid, adminChat, tgSend, employees);
      const ym = pending.monthMap?.[text];
      if (!ym) return;
      const pick = buildDayPickKeyboard(ym);
      ctx.pending.set(uid, {
        mode: "fixday_day",
        staffKey: pending.staffKey,
        ym,
        dayMap: pick.dayMap,
      });
      const name = staffReplyLabel(employees.staff?.[pending.staffKey]);
      return tgSend(
        chatId,
        `📝 <b>Ввод дня</b>\n👤 ${name}\n📅 ${monthPickLabel(ym)}\n\n3️⃣ Выберите день:`,
        { reply_markup: pickReplyMarkup(pick) }
      );
    }

    if (pending?.mode === "fixday_day") {
      if (isBtn(text, "cancel")) return showReportsMenu(ctx, uid, adminChat, tgSend);
      if (isBtn(text, "back")) {
        return startFixDayMonth(ctx, uid, adminChat, tgSend, employees, pending.staffKey);
      }
      const dayNum = pending.dayMap?.[text];
      if (!dayNum) return;
      const dk = dayKeyFromParts(pending.ym, dayNum);
      const staffKey = pending.staffKey;
      const name = staffReplyLabel(employees.staff?.[staffKey]);
      const plan = startFixDayTimeState(staffKey, dk);
      if (plan.complete) {
        return tgSend(chatId, buildFixDayCompleteMessage(name, dk, plan.snap), {
          reply_markup: adminReportsReplyKeyboard(),
        });
      }
      ctx.pending.set(uid, {
        mode: "fixday_time",
        staffKey,
        dayKey: dk,
        keldi: plan.keldi,
        ketdi: plan.ketdi,
        ask: plan.ask,
      });
      return tgSend(chatId, buildFixDayTimePrompt(name, dk, plan), {
        reply_markup: adminReportsReplyKeyboard(),
      });
    }

    if (pending?.mode === "fixday_time") {
      const hhmm = normHHMM(text);
      if (!hhmm) {
        const hint = pending.ask === "ketdi" ? "21:00" : "09:15";
        return tgSend(chatId, `⚠️ Format: <code>${hint}</code> (HH:MM)`);
      }
      const staffKey = pending.staffKey;
      const dk = pending.dayKey;
      const staffName = staffReplyLabel(employees.staff?.[staffKey]);

      if (pending.ask === "keldi") {
        pending.keldi = hhmm;
        if (pending.ketdi) {
          const r = saveManualDayKeldiKetdi(staffKey, staffName, dk, pending.keldi, pending.ketdi, employees);
          ctx.pending?.delete(uid);
          if (!r.ok) {
            return tgSend(chatId, `⚠️ ${r.error}`, { reply_markup: adminReportsReplyKeyboard() });
          }
          return tgSend(chatId, formatManualDaySavedMessage(r, staffName, dk), {
            reply_markup: adminReportsReplyKeyboard(),
          });
        }
        ctx.pending.set(uid, { ...pending, ask: "ketdi" });
        return tgSend(
          chatId,
          buildFixDayTimePrompt(staffName, dk, { ...pending, keldi: hhmm, ask: "ketdi" })
        );
      }

      pending.ketdi = hhmm;
      const r = saveManualDayKeldiKetdi(staffKey, staffName, dk, pending.keldi, pending.ketdi, employees);
      ctx.pending?.delete(uid);
      if (!r.ok) {
        return tgSend(chatId, `⚠️ ${r.error}`, { reply_markup: adminReportsReplyKeyboard() });
      }
      return tgSend(chatId, formatManualDaySavedMessage(r, staffName, dk), {
        reply_markup: adminReportsReplyKeyboard(),
      });
    }

    if (pending?.mode === "delete_confirm") {
      if (isBtn(text, "confirmDelete")) {
        const dk = pending.dayKey;
        const r = performDayDelete(dk, employees);
        ctx.pending?.delete(uid);
        return tgSend(
          adminChat,
          `✅ <b>Удалено</b>\n📅 ${fmtDayHuman(dk)}\n` +
            `Записи дня: ${r.dailyRows} · Состояние: ${r.staffRows}`,
          { reply_markup: adminReportsReplyKeyboard() }
        );
      }
      if (isBtn(text, "cancel")) {
        return showReportsMenu(ctx, uid, adminChat, tgSend);
      }
    }

    if (pending?.mode === "delete_pick") {
      const dk = pending.dayMap?.[text];
      if (dk) {
        ctx.pending?.set(uid, { mode: "delete_confirm", dayKey: dk });
        return tgSend(
          adminChat,
          `⚠️ <b>Подтвердите</b>\n\n📅 Все данные за ${fmtDayHuman(dk)} будут удалены.\nПродолжить?`,
          { reply_markup: deleteConfirmKeyboard() }
        );
      }
    }

    if (pending?.mode === "reset_staff_confirm") {
      if (isBtn(text, "confirmReset")) {
        const { staffKey, dayKey } = pending;
        const r = performStaffDayReset(staffKey, dayKey, employees);
        const tg = employees.staff?.[staffKey]?.telegramId;
        if (tg) {
          await pushFaceIdToHub({
            telegramId: tg,
            dayKey,
            breakdown: { day_total: 0, late_penalty: 0, debt_penalty: 0, overtime_bonus: 0 },
          });
        }
        ctx.pending?.set(uid, { mode: "action", staffKey });
        return tgSend(
          chatId,
          `✅ <b>Очищено</b>\n👤 ${r.staffName}\n📅 ${fmtDayHuman(dayKey)}\n` +
            `За день: ${r.dailyRows} · Баллы: ${r.pointsRows} · Состояние: ${r.stateReset ? "1" : "0"}`,
          { reply_markup: adminActionReplyKeyboard() }
        );
      }
      if (isBtn(text, "cancel") && pending.staffKey) {
        return showStaffActions(ctx, uid, chatId, tgSend, pending.staffKey);
      }
    }

    if (pending?.mode === "reset_staff_pick") {
      if (isBtn(text, "cancel") && pending.staffKey) {
        return showStaffActions(ctx, uid, chatId, tgSend, pending.staffKey);
      }
      const dk = pending.dayMap?.[text];
      if (dk && pending.staffKey) {
        ctx.pending?.set(uid, {
          mode: "reset_staff_confirm",
          staffKey: pending.staffKey,
          dayKey: dk,
        });
        return tgSend(chatId, staffResetConfirmText(pending.staffKey, dk, employees), {
          reply_markup: staffResetConfirmKeyboard(),
        });
      }
    }

    if (isBtn(text, "testReset") && pending?.staffKey) {
      return startStaffTestReset(ctx, uid, chatId, tgSend, pending.staffKey);
    }

    if (isBtn(text, "arrived") && pending?.staffKey) {
      return sendManual(ctx, chatId, uid, pending.staffKey, "in");
    }
    if (isBtn(text, "left") && pending?.staffKey) {
      return sendManual(ctx, chatId, uid, pending.staffKey, "out");
    }
    if (isBtn(text, "enterTime") && pending?.staffKey) {
      ctx.pending?.set(uid, { staffKey: pending.staffKey, mode: "time" });
      const name = staffReplyLabel(employees.staff[pending.staffKey]);
      return tgSend(chatId, `🕐 <b>${name}</b>\nОтправьте время: <code>14:30</code> (HH:MM)`, {
        reply_markup: adminActionReplyKeyboard(),
      });
    }

    const staffKey = staffKeyByReplyLabel(text, employees);
    if (staffKey && pending?.mode !== "fixday_staff") {
      return showStaffActions(ctx, uid, chatId, tgSend, staffKey);
    }

    if (pending?.mode === "time" && pending?.staffKey) {
      const m = text.match(/^(\d{1,2}):(\d{2})$/);
      if (!m) {
        return tgSend(chatId, "⚠️ Format: <code>14:30</code>");
      }
      const hhmm = `${Number(m[1])}:${m[2]}`;
      const name = displayName(pending.staffKey, {}, employees);
      ctx.pending.set(uid, { staffKey: pending.staffKey, mode: "confirm", hhmm });
      return tgSend(
        chatId,
        `👤 <b>${name}</b> · 🕐 <b>${hhmm}</b>\nВыберите действие:`,
        { reply_markup: manualTimeKeyboard(pending.staffKey, hhmm) }
      );
    }
    return;
  }

  if (!canUseBot(uid, employees, adminIds)) {
    if (isGroupChat(msg)) return;
    return tgSend(chatId, accessDeniedMessage());
  }

  if (isBtn(text, "myShift") || /^\/smenam/i.test(text)) {
    const info = employeeShiftInfo(uid, employees);
    if (!info) return tgSend(chatId, accessDeniedMessage());
    return tgSend(chatId, info, { reply_markup: employeeMenuKeyboard() });
  }

  if (/^\/start/i.test(text) && canUseBot(uid, employees, adminIds)) {
    const key = staffKeyByTelegramId(uid, employees);
    if (!key) return;
    const name = displayName(key, {}, employees);
    return tgSend(chatId, employeeWelcome(name), { reply_markup: employeeMenuKeyboard() });
  }
}

export function employeeShiftInfo(uid, employees) {
  const key = staffKeyByTelegramId(uid, employees);
  if (!key) return null;
  const s = employees.staff[key];
  const st = getStaffState(key);
  const start = shiftStartFor(s, key);
  const end = shiftEndFor(s, key);
  const norm = fmtDuration(shiftMsFor(s));
  const worked = st ? fmtDuration(st.day_worked_ms || 0) : "0 мин";
  const name = displayName(key, {}, employees);
  if (!hasShiftTracking(s)) {
    return `📋 <b>${name}</b>\n📊 Сегодня: <b>${worked}</b>`;
  }
  const shift = formatShiftLabel(s, key) || `${start} — ${end}`;
  return `📋 <b>${name}</b>\n🕐 Смена: <b>${shift}</b>\n⏱ Норма: <b>${norm}</b>\n📊 Сегодня: <b>${worked}</b>`;
}

export function accessDeniedMessage() {
  return "⛔ Этот бот только для зарегистрированных сотрудников.";
}

export function adminWelcome() {
  return (
    "🎛 <b>Админ-панель</b>\n\n" +
    "👤 Сотрудник — приход/уход вручную\n" +
    "⚠️ Нет на работе — уведомление отсутствующему (Входной / Без причины)\n" +
    "🧪 Тестовая очистка — удалить только день этого сотрудника\n" +
    "📊 Отчёты — кто на работе, долг, управление данными"
  );
}

export function reportsWelcome() {
  return reportsMenuIntro();
}

export function employeeWelcome(name) {
  return `👋 Здравствуйте, <b>${name}</b>!\n\n📋 Моя смена — посмотрите время своей смены.`;
}

export { canUseBot, isRegisteredEmployee, adminMainKeyboard, employeeMenuKeyboard, employeePickKeyboard };
