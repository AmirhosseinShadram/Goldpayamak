const persian = "۰۱۲۳۴۵۶۷۸۹";
const arabic = "٠١٢٣٤٥٦٧٨٩";
export function localDigits(text) {
  return latinDigits(String(text)).replace(/[0-9]/g, (digit) => persian[Number(digit)]);
}
export const latinDigits = (text) => text.replace(/[۰-۹]/g, (digit) => persian.indexOf(digit)).replace(/[٠-٩]/g, (digit) => arabic.indexOf(digit));

export function cleanNumericText(text) {
  return latinDigits(text).replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "").trim();
}

export function phoneNumber(text) {
  let phone = cleanNumericText(text).replace(/[\s()-]/g, "");
  phone = phone.replace(/^(?:\+98|0098|98)(?=9\d{9}$)/, "");
  if (/^9\d{9}$/.test(phone)) phone = "0" + phone;
  return /^09\d{9}$/.test(phone) ? phone : "";
}

export function currency(input) {
  const digits = cleanNumericText(input).replace(/[,٬،\s]/g, "");
  if (!/^\d{1,12}$/.test(digits) || Number(digits) === 0) return "";
  return localDigits(String(Number(digits)).replace(/\B(?=(\d{3})+(?!\d))/g, ",")) + " تومان";
}

export function weight(input) {
  const number = cleanNumericText(input).replace("٫", ".");
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(number) || !/[1-9]/.test(number)) return "";
  const [whole, fraction = ""] = number.split(".");
  const trimmedFraction = fraction.replace(/0+$/, "");
  return localDigits(whole.replace(/^0+/, "") || "0") + (trimmedFraction ? "٫" + localDigits(trimmedFraction) : "") + " گرم طلا";
}

function recipient(name, phone) {
  if (!name.trim()) throw new Error("نام همهٔ گیرنده‌ها را وارد کنید.");
  const number = phoneNumber(phone);
  if (!number) throw new Error("شمارهٔ موبایل گیرنده را بررسی کنید.");
  return { name: name.trim(), phone: number };
}

export function prepare(request, kind = "original", previous = null) {
  const prefix = kind === "correction" ? "اصلاحیه" : kind === "cancel" ? "کنسلی" : "";
  const sender = request.sender.trim();
  const note = request.note.trim();
  if (!sender) throw new Error("نام فرستنده را وارد کنید.");
  if (request.mode === "gold") {
    const party = recipient(request.name, request.phone);
    const amount = currency(request.amount);
    const rate = currency(request.rate);
    if (!amount || !rate) throw new Error("مبلغ و فی طلایی را به تومان و بیشتر از صفر وارد کنید.");
    const operation = request.side === "buy" ? "خریدم از" : "فروختم به";
    const line = `بابت ${sender} ${operation} ${party.name} ${amount} در فی طلایی ${rate}`;
    const text = note ? `${line}\n\nتوضیحات : ${note}` : line;
    const label = kind === "correction" ? "❗❗ اصلاحیه" : kind === "cancel" ? "❌❌ کنسلی" : "";
    return [{ ...party, body: label ? `${label}\n${text}` : text }];
  }

  if (request.parties.length < 2 || request.parties.length > 9) {
    throw new Error("در حواله بین ۲ تا ۹ طرف دیگر وارد کنید.");
  }
  const parties = request.parties.map(({ name, phone }) => recipient(name, phone));
  const ring = [parties[0], { name: sender, phone: "" }, ...parties.slice(1)];
  const amount = request.unit === "grams" ? weight(request.amount) : currency(request.amount);
  if (!amount) throw new Error(request.unit === "grams" ? "وزن طلا را بیشتر از صفر وارد کنید." : "مبلغ را به تومان و بیشتر از صفر وارد کنید.");

  const sameUnit = previous?.unit === request.unit;
  const previousAmount = previous ? (previous.unit === "grams" ? weight(previous.amount) : currency(previous.amount)) : "";
  const updated = kind === "correction" && previous && (!sameUnit || previousAmount !== amount);
  const displayAmount = updated ? (request.unit === "grams"
    ? `گرم صحیح : ${amount.replace(/ گرم طلا$/, "")} ✅️`
    : `مبلغ صحیح : ${amount.replace(/ تومان$/, "")} ✅️`) : amount;
  const label = prefix && (kind === "correction" ? "حواله زیر اصلاح شد ⚠️" : "حواله زیر کنسل شد ❌️");
  return ring.map((party, index) => {
    const from = ring[(index + ring.length - 1) % ring.length].name;
    const to = ring[(index + 1) % ring.length].name;
    const others = Array.from({ length: ring.length - 3 }, (_, offset) => ring[(index + offset + 2) % ring.length].name);
    const sentence = index === 1 ? `از ${from} گرفتم دادم به ${to}` : `از ${from} بگیر بده به ${to}`;
    const washers = others.length ? " با واشر " + others.join(" و ") : "";
    const details = note ? `توضیحات : ${note}\n` : "";
    return { ...party, body: `${label ? label + "\n" : ""}${party.name}\n${sentence}${washers}\n\n${details}${displayAmount}` };
  });
}

export function isAppleMobile({ userAgent = "", platform = "", maxTouchPoints = 0 } = {}) {
  return /iPhone|iPad|iPod/i.test(userAgent) || (platform === "MacIntel" && maxTouchPoints > 1);
}

// The second transfer party is our own record, never a destination, even in imported history.
export function isSmsRecipient(mode, message, index) {
  return !!message?.phone && !(mode === "transfer" && index === 1);
}

export function smsUrl(phone, body, platform = "", { includeBody = true } = {}) {
  const number = phoneNumber(phone);
  if (!number) throw new Error("شمارهٔ موبایل معتبر نیست.");
  const apple = isAppleMobile(typeof platform === "string" ? { userAgent: platform } : platform);
  if (!includeBody) return `sms:${number}`;
  return `sms:${number}${apple ? "&" : "?"}body=${encodeURIComponent(body)}`;
}

