/** Dilnoza — единственная сотрудница в команде. */
import { resolveStaffKey } from "./legacy-staff.mjs";

export const FEMALE_STAFF_KEYS = new Set(["1174833646", "8547365654"]);
const FEMALE_NAME_RE = /dilnoza|дильноза|азатова|sindor/i;

export function isFemaleStaff(staffKey, name = "") {
  const key = String(resolveStaffKey(staffKey) || staffKey || "").trim();
  if (FEMALE_STAFF_KEYS.has(key) || FEMALE_STAFF_KEYS.has(String(staffKey || "").trim())) {
    return true;
  }
  return FEMALE_NAME_RE.test(String(name || ""));
}

export function ruPerson(staffKey, name = "") {
  const f = isFemaleStaff(staffKey, name);
  return {
    female: f,
    arrived: f ? "ПРИШЛА" : "ПРИШЁЛ",
    arrivedCap: f ? "Пришла" : "Пришёл",
    left: f ? "УШЛА" : "УШЁЛ",
    leftCap: f ? "Ушла" : "Ушёл",
    returned: f ? "ВЕРНУЛАСЬ" : "ВЕРНУЛСЯ",
    late: f ? "Опоздала" : "Опоздал",
    early: f ? "Пришла рано" : "Пришёл рано",
    started: f ? "начала" : "начал",
    finished: f ? "завершила" : "завершил",
    resumed: f ? "Продолжила" : "Продолжил",
    absent: f ? "НЕ ПРИШЛА" : "НЕ ПРИШЁЛ",
    absentCap: f ? "Не пришла" : "Не пришёл",
  };
}
