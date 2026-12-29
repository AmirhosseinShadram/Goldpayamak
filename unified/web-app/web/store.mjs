import { cleanNumericText, localDigits } from "./messages.mjs";

export const keys = {
  entries: "goldpayamak-web-history-v1",
  contacts: "goldpayamak-web-contacts-v1",
  preferences: "goldpayamak-web-preferences-v1",
};

export function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}

export function loadEntries(input) {
  if (!Array.isArray(input)) return [];
  return input.filter((entry) => entry && Number.isFinite(entry.at) && ["transfer", "gold"].includes(entry.mode) &&
    Array.isArray(entry.messages) && entry.messages.every((message) => message && typeof message.body === "string" &&
      typeof message.name === "string" && typeof message.phone === "string" && /^(?:09\d{9})?$/.test(message.phone)))
    .map((entry, index) => ({ ...entry, id: entry.id || `legacy-${entry.at}-${index}`, revisions: entry.revisions ?? [] }));
}

const dayFormat = new Intl.DateTimeFormat("en-US-u-ca-persian-nu-latn", {
  year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Tehran",
});
const clockFormat = new Intl.DateTimeFormat("en-GB-u-nu-latn", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Tehran",
});

export function dayKey(time) {
  const parts = Object.fromEntries(dayFormat.formatToParts(new Date(time)).map(({ type, value }) => [type, value]));
  return `${parts.year.padStart(4, "0")}/${parts.month}/${parts.day}`;
}

export function dateLabel(time) {
  return localDigits(clockFormat.format(time) + " " + dayKey(time));
}

export function dateRange(preset, time = Date.now()) {
  const day = dayKey(time);
  if (preset === "month") return [localDigits(day.slice(0, 8) + "01"), localDigits(day)];
  const count = { today: 1, week: 7, thirty: 30 }[preset] ?? 1;
  return [localDigits(dayKey(time - (count - 1) * 86400000)), localDigits(day)];
}

export function normalizeDate(text) {
  const input = cleanNumericText(text).replace(/⁄/g, "/");
  const match = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/.exec(input) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(input);
  if (!match) return "";
  const [, year, month, day] = match;
  const m = Number(month);
  const d = Number(day);
  if (Number(year) < 1200 || Number(year) > 1600 || m < 1 || m > 12 || d < 1 || d > (m <= 6 ? 31 : 30)) return "";
  const key = `${year}/${month.padStart(2, "0")}/${day.padStart(2, "0")}`;
  if (m === 12 && d === 30) {
    const nextYear = Number(year) + 1;
    const days = [18, 19, 20, 21, 22, 23].map((n) => dayKey(Date.UTC(nextYear + 621, 2, n, 12)));
    if (!days.includes(key)) return "";
  }
  return key;
}

export function filterReport(entries, mode, from, to) {
  if (!from || !to || from > to) return [];
  return entries.filter((entry) => entry.mode === mode && dayKey(entry.at) >= from && dayKey(entry.at) <= to);
}

export function searchText(text) {
  return cleanNumericText(String(text)).replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/[,،٬\s\u200c\u200e\u200f]/g,"").toLowerCase();
}

export function lastVersion(entry) {
  return entry.revisions.at(-1) ?? entry;
}

export function statusLabel(message) {
  return {
    queued: "در صف ارسال",
    sending: "در حال ارسال",
    delivered: message.statusSource === "native" ? "تحویل شد" : "تحویل شد (دستی)",
    sent: message.statusSource === "native" ? "ارسال شد" : "ارسال شد (دستی)",
    opened: "ارسال تأیید نشده",
    failed: message.statusSource === "native" ? "ارسال ناموفق" : "ارسال ناموفق (دستی)",
  }[message.status] ?? "آمادهٔ ارسال";
}
