/** Har bir hodim: KETDI oylik balans = tabel Balans SUM (ms va so'm). */

import { periodKey, periodDayKeys } from "./period.mjs";
import { hasShiftTracking, shiftMsFor } from "./shifts.mjs";
import { dayKeysInRange } from "./period.mjs";
import { calcBalansSum, staffMonthlySalary } from "./timesheet-salary.mjs";
import {
  computePeriodBalanceMs,
  computeStaffBalanceMs,
} from "./timesheet-balance.mjs";
import { getDb } from "./db.mjs";
import { LEGACY_STAFF_KEY_MAP } from "./legacy-staff.mjs";

function formatMs(ms) {
  const sign = ms < 0 ? "-" : "+";
  const t = Math.abs(ms);
  const h = Math.floor(t / 3_600_000);
  const m = Math.floor((t % 3_600_000) / 60_000);
  return `${sign}${h}:${String(m).padStart(2, "0")}`;
}

function formatSom(n) {
  const sign = n < 0 ? "−" : "+";
  return `${sign}${Math.abs(n).toLocaleString("ru-RU")}`;
}

/** @returns {{ pk, fromKey, toKey, ok, skip, fail, legacyOrphans, lines: string[] }} */
export function auditAllStaffBalances(employees) {
  const pk = periodKey();
  const keys = periodDayKeys(pk);
  const lines = [];
  let ok = 0;
  let skip = 0;
  let fail = 0;

  if (!keys.length) {
    return { pk, fromKey: "", toKey: "", ok: 0, skip: 0, fail: 1, legacyOrphans: [], lines: ["Davr kunlari topilmadi"] };
  }

  const fromKey = keys[0];
  const toKey = keys[keys.length - 1];
  lines.push(`Davr: ${pk} (${fromKey} — ${toKey})`);

  const legacyOrphans = [];
  try {
    const db = getDb();
    for (const oldKey of Object.keys(LEGACY_STAFF_KEY_MAP)) {
      const n = db.prepare("SELECT COUNT(*) AS c FROM daily_stats WHERE staff_key=?").get(oldKey)?.c || 0;
      if (n > 0) legacyOrphans.push({ oldKey, days: n });
    }
  } catch {
    /* DB yo'q */
  }
  if (legacyOrphans.length) {
    for (const o of legacyOrphans) {
      lines.push(`⚠ Legacy ID ${o.oldKey}: ${o.days} kun hali eski kalitda`);
      fail += 1;
    }
  }

  for (const [key, s] of Object.entries(employees.staff || {})) {
    const name = `${s.firstName || ""} ${s.lastName || ""}`.trim() || key;
    if (!hasShiftTracking(s)) {
      lines.push(`⏭ ${name}: smenasiz`);
      skip += 1;
      continue;
    }
    const salary = staffMonthlySalary(s);
    if (!salary) {
      lines.push(`⏭ ${name}: oylik maosh yo'q`);
      skip += 1;
      continue;
    }

    const viaKetdi = computePeriodBalanceMs(employees, key, pk);
    const viaTabel = computeStaffBalanceMs(employees, key, fromKey, toKey);

    if (viaKetdi !== viaTabel) {
      lines.push(`❌ ${name}: KETDI ${viaKetdi} ms ≠ tabel ${viaTabel} ms`);
      fail += 1;
      continue;
    }

    const som = calcBalansSum(salary, viaKetdi);
    const dayCount = dayKeysInRange(fromKey, toKey).length;
    const maxReasonableMs = dayCount * (shiftMsFor(s) + 6 * 3_600_000);
    if (Math.abs(viaKetdi) > maxReasonableMs) {
      lines.push(
        `❌ ${name}: balans ${formatMs(viaKetdi)} — ${dayCount} kun uchun juda katta (ma'lumot xato)`
      );
      fail += 1;
      continue;
    }
    lines.push(
      `✅ ${name} | ${formatMs(viaKetdi)} | ${formatSom(som)} so'm`
    );
    ok += 1;
  }

  lines.push(`Natija: ${ok} OK, ${skip} o'tkazildi, ${fail} xato`);
  return { pk, fromKey, toKey, ok, skip, fail, legacyOrphans, lines };
}

export function logBalanceAudit(employees) {
  const r = auditAllStaffBalances(employees);
  console.log("=== Oylik balans audit (har bir hodim) ===");
  for (const line of r.lines) console.log(line);
  if (r.fail > 0) {
    console.warn(`Oylik balans audit: ${r.fail} muammo`);
  } else {
    console.log(`Oylik balans audit: hammasi OK (${r.ok} hodim)`);
  }
  return r;
}
