// Page lines the change judge (judge.js) may send, as accepted on 2026-12-28 (any edit needs a new acceptance run): a
// line that may carry a card number, a verification code, a password, an ID, a phone or an order number is left out. Full-width digits count as digits (NFKC); spaces, hyphens and dots between
// digits are ignored, so "4242 4242 4242 4242", "138-1234-5678" and "138.1234.5678" are one number; a masked number
// ("**** 4242", "•••• 4242") is left out too. Amounts, dates and times stay.
const SECRET = /尾号|尾號|末四码|末四碼|card ending|ending in \d|卡号|卡號|银行卡|銀行卡|信用卡|储蓄卡|驗證碼|验证码|校验码|校驗碼|動態碼|动态码|密码|密碼|安全码|安全碼|身份证|身分證|card ?(?:number|no)|cvv|cvc|security code|verification|one[- ]time|otp|passcode|password|\bpin\b|\bssn\b|\bid (?:number|no)/i;
const MASKED = /[*•●·xX×]{2,}[\s\-]*\d{2,}/;
const AMOUNT = /^(?:\d{1,3}(?:,\d{3})+|\d{1,7})(?:\.\d{1,2})?$/;
const DATE = /^(?:19|20)\d\d[-/.年]\d{1,2}[-/.月]\d{1,2}日?$/;
const TIME = /^\d{1,2}:\d{2}(?::\d{2})?$/;
/** A number the line may show: each run of digits joined across single spaces, hyphens and dots. */
const runs = (line) => line.match(/\d(?:[\s\-–—.]?\d)*/g) ?? [];
const harmless = (r) => AMOUNT.test(r) || DATE.test(r) || TIME.test(r);
export function safeLine(raw) {
  const l = String(raw ?? "").normalize("NFKC").trim();
  if (!l || SECRET.test(l) || MASKED.test(l)) return false;
  return !runs(l).some((r) => r.replace(/\D/g, "").length >= 6 && !harmless(r.trim()));
}
export const safeLines = (lines) => String(lines ?? "").split(/\n+/).map((l) => l.trim()).filter(safeLine);
