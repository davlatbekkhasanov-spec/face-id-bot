/** Ombor xodimlari — keldi/ketdi postida «Камуфляж форма» qatori (peerlar bilan bir xil). */

export const DEFAULT_WAREHOUSE_UNIFORM_LABEL = "Камуфляж форма";

/** `employees.json` da `uniformCategory` bo'lmasa ham ko'rsatiladigan staff kalitlari */
export const KAMUFLYAJ_STAFF_KEYS = new Set([
  "5732350707",
  "8663341753",
  "5465963344",
  "8440127425",
  "1800401851",
  "6510829704",
  "2051507685",
  "2053863653",
  "8922128075",
  "6991673998",
]);

export function uniformCategoryLabel(staffKey, staff) {
  const explicit = String(staff?.uniformCategory || staff?.forma || "").trim();
  if (explicit) return explicit;
  const key = String(staffKey || "").trim();
  if (KAMUFLYAJ_STAFF_KEYS.has(key)) return DEFAULT_WAREHOUSE_UNIFORM_LABEL;
  return null;
}