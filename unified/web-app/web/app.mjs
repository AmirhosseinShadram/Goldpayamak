import { native } from "./native.mjs";
import { currency, weight, localDigits, latinDigits, phoneNumber, prepare, smsUrl, isAppleMobile, isSmsRecipient } from "./messages.mjs?v=20270101-native-only";
import { keys, read, loadEntries, dayKey, dateLabel, dateRange, normalizeDate, filterReport, searchText, lastVersion, statusLabel } from "./store.mjs?v=20261229-unified";

const account = globalThis.gpAccount;
const appleMobile = isAppleMobile(navigator);
document.documentElement.classList.toggle("gp-apple-mobile", appleMobile);
const get = (id) => document.getElementById(id);
const value = (id) => get(id).value;
const form = get("request");
const requestPage = get("request-page");
const partyList = get("parties");
const senderCard = get("sender-card");
const dialog = get("dialog");
const versions = (entry) => [entry, ...entry.revisions];
const captions = { home: "گلدپیامک", transfer: "حواله‌ها", gold: "طلایی", report: "گزارش", more: "بیشتر",
  contacts: "مخاطبین", settings: "تنظیمات", order: "درباره ما و پشتیبانی", preview: "پیش‌نمایش پیامک", detail: "جزئیات درخواست", admin: "پنل سوپرادمین" };
const primaryViews = ["home", "transfer", "gold", "report", "more"];
const moreViews = ["contacts", "settings", "order", "admin"];
const initial = location.hash.slice(1);
let route = { page: (primaryViews.includes(initial) || initial === "order") ? initial : "home", back: initial === "order" ? "more" : "" };
let entries = loadEntries(account ? account.data.entries : read(keys.entries, []));
let contacts = account ? account.data.contacts : read(keys.contacts, []);
if (!Array.isArray(contacts)) contacts = [];
let preferences = { dark: false, size: "normal", names: [], ...(account ? account.data.preferences : read(keys.preferences, {})) };
if (!Array.isArray(preferences.names)) preferences.names = [];
let active = { mode: "transfer", kind: "original", unit: "toman", side: "sell", parent: null };
let draft = null;
let previewExit = null;
const retiredPreviewFlows = new Map();
let reportMode = "transfer";
let period = "month";
let toastTimer;
let formScroll = 0;
let homeEntriesKey;
let requestViewportFrame = 0;
let revealRequestFocus = false;
let requestErrorId = 0;
const goldRow = partyRow("گیرندهٔ پیامک");
get("gold-recipient").append(goldRow);

function el(tag, text = "", cls = "") {
  const node = document.createElement(tag);
  node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

function button(text, cls, click) {
  const node = el("button", text, "button " + cls);
  node.type = "button";
  node.addEventListener("click", click);
  return node;
}

function notify(text) {
  const status = get("status");
  clearTimeout(toastTimer);
  status.textContent = text;
  status.hidden = !text;
  if (text) toastTimer = setTimeout(() => { status.hidden = true; }, 5200);
}

function write(key, data) {
  if (account) return account.write(key, data);
  try {
    localStorage.setItem(key, JSON.stringify(data));
    return true;
  } catch {
    notify("ذخیره‌سازی در این مرورگر در دسترس نیست.");
    return false;
  }
}

function updateEntries(next) {
  if (!write(keys.entries, next)) return false;
  entries = next;
  return true;
}

function savePreferences(next) {
  if (write(keys.preferences, next)) preferences = next;
  applyPreferences();
}

function applyPreferences() {
  const root = document.documentElement;
  root.dataset.theme = preferences.dark ? "dark" : "light";
  root.dataset.size = preferences.size;
  document.querySelector('meta[name="theme-color"]').content = preferences.dark ? "#21201a" : "#f7f6f1";
  get("night").checked = preferences.dark;
  const themeLabel = preferences.dark ? "فعال کردن حالت روز" : "فعال کردن حالت شب";
  const themeToggle = get("theme-toggle");
  themeToggle.setAttribute("aria-label", themeLabel);
  themeToggle.title = themeLabel;
  get("theme-moon").toggleAttribute("hidden", preferences.dark);
  get("theme-sun").toggleAttribute("hidden", !preferences.dark);
  setPressed("[data-size]", "size", preferences.size);
}

function openDialog(title, body, actions, variant = "") {
  if (dialog.open) dialog.close();
  dialog.className = variant;
  get("dialog-title").textContent = title;
  get("dialog-body").replaceChildren(...body);
  get("dialog-actions").replaceChildren(...actions);
  dialog.showModal();
}

function closeButton(text = "بستن") {
  return button(text, "text", () => dialog.close());
}

function setPressed(selector, key, selected) {
  document.querySelectorAll(selector).forEach((node) => {
    node.setAttribute("aria-pressed", String(node.dataset[key] === selected));
  });
}

function go(page, extra = {}) {
  if (previewExit) return;
  if (route.page === page && !Object.keys(extra).length) return;
  route = { page, back: route.page, depth: (route.depth ?? 0) + 1, ...extra };
  history.pushState({ gp: route }, "", "#" + page);
  render();
  window.scrollTo(0, 0);
}

// A saved preview is a completed navigation flow, not another back-stack page.
// Rewind to its origin, then create the list -> detail path. Pushing the
// destination after the rewind also discards the old form/preview forward entries.
function leaveSavedPreview(destination = "detail") {
  if (!draft?.saved || previewExit) return;
  const origin = draft.origin ?? route;
  let depth = origin.depth ?? 0;
  if (origin.page === "detail" && origin.back === draft.mode && depth > 0) depth--;
  const exit = { mode: draft.mode, id: draft.parent || draft.id, destination, depth, flowId: draft.flowId };
  const distance = (route.depth ?? 0) - depth;
  if (distance > 0) {
    previewExit = exit;
    history.go(-distance);
  } else finishPreviewExit(exit);
}

function finishPreviewExit(exit) {
  previewExit = null;
  if (exit.flowId) retiredPreviewFlows.set(exit.flowId, exit.mode);
  draft = null;
  // A correction or cancellation opened directly from details may not have
  // its list underneath. Replace that anchor instead of leaving a duplicate detail.
  if (route.page === "detail") {
    route = { page: exit.mode, back: route.back, depth: route.depth ?? 0 };
    history.replaceState({ gp: route }, "", "#" + route.page);
  }
  if (route.page !== exit.mode) go(exit.mode);
  else { render(); window.scrollTo(0, 0); }
  if (exit.destination === "detail") go("detail", { id: exit.id });
}

function handleRoutePop(event) {
  const previous = route;
  const next = event.state?.gp;
  route = next && (next.page !== "preview" || draft) ? next : { page: "home", back: "" };
  if (previewExit) {
    const exit = previewExit;
    finishPreviewExit(exit);
    return;
  }
  // If the user navigates forward after backing directly out of a saved
  // preview, never revive an editable form for the retired registration.
  if (next?.flowId && retiredPreviewFlows.has(next.flowId)) {
    route = { page: retiredPreviewFlows.get(next.flowId), back: next.back, depth: next.depth ?? 0 };
    history.replaceState({ gp: route }, "", "#" + route.page);
    render();
    window.scrollTo(0, 0);
    return;
  }
  // System/browser back directly from a saved preview: do not reopen its
  // editable form. Pending recipients remain accessible from request details.
  if (previous.page === "preview" && draft?.saved &&
      (route.depth ?? 0) < (previous.depth ?? 0)) {
    syncPreviewMessages();
    const remaining = previewRecipients().some(i => !draft.messages[i].status);
    leaveSavedPreview(remaining ? "detail" : "list");
    return;
  }
  render();
  window.scrollTo(0, route.page === "form" ? formScroll : 0);
}

function render() {
  const page = route.page;
  document.documentElement.classList.toggle("gp-request-active", page === "form");
  const section = ["transfer", "gold"].includes(page) ? "list" : page === "form" ? "request-page" : page;
  document.querySelectorAll(".page").forEach((node) => { node.hidden = node.id !== section; });
  get("page-title").textContent = page === "form"
    ? (active.kind === "correction" ? (active.mode === "transfer" ? "اصلاحیه حواله" : "اصلاحیه طلایی") : (active.mode === "transfer" ? "حواله جدید" : "طلایی جدید"))
    : captions[page];
  get("app-header").hidden = page === "order";
  get("brand-mark").hidden = page !== "home";
  get("back").hidden = primaryViews.includes(page);
  get("nav").hidden = !primaryViews.includes(page) && !moreViews.includes(page);
  const tab = moreViews.includes(page) ? "more" : page;
  document.querySelectorAll("#nav button").forEach((node) => {
    if (node.dataset.go === tab) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  });
  if (page === "home") renderHome();
  if (page === "form") updateRequestViewport();
  if (section === "list") renderList(page);
  if (page === "contacts") renderContacts();
  if (page === "report") renderReport();
  if (page === "preview") renderPreview();
  if (page === "detail") renderDetail();
  if (page === "settings") applyPreferences();
  if (page === "admin") account?.renderAdmin();
}

function updateRequestViewport(revealFocus = false) {
  if (appleMobile || route.page !== "form") return;
  revealRequestFocus ||= revealFocus;
  if (requestViewportFrame) return;
  requestViewportFrame = requestAnimationFrame(() => {
    requestViewportFrame = 0;
    const reveal = revealRequestFocus;
    revealRequestFocus = false;
    if (route.page !== "form") return;
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const bottom = top + (viewport?.height ?? window.innerHeight);
    const inset = viewport && viewport.scale <= 1.05
      ? Math.max(0, document.documentElement.clientHeight - bottom) : 0;
    requestPage.style.setProperty("--request-keyboard-gap", inset + "px");
    const focused = document.activeElement;
    if (!reveal || !form.contains(focused) || focused.closest("#request-actions")) return;
    const rect = focused.getBoundingClientRect();
    const visibleTop = Math.max(top, get("app-header").getBoundingClientRect().bottom) + 8;
    const visibleBottom = Math.min(bottom, get("request-actions").getBoundingClientRect().top) - 8;
    if (rect.top < visibleTop) window.scrollBy(0, rect.top - visibleTop);
    else if (rect.bottom > visibleBottom) window.scrollBy(0, rect.bottom - visibleBottom);
  });
}

function showRequestFieldError(field, message) {
  const wrapper = field.closest(".field");
  let feedback = wrapper.querySelector(".request-field-error");
  if (message && !feedback) {
    feedback = el("small", "", "request-field-error");
    feedback.id = "request-field-error-" + ++requestErrorId;
    wrapper.append(feedback);
    field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"), feedback.id].filter(Boolean).join(" "));
  }
  if (feedback) {
    feedback.textContent = message;
    feedback.hidden = !message;
  }
  if (message) field.setAttribute("aria-invalid", "true");
  else field.removeAttribute("aria-invalid");
  return !message;
}

function validateRequestField(field) {
  const text = field.value.trim();
  let message = "";
  if (field.id === "sender") {
    if (!text) message = "نام خودتان را وارد یا انتخاب کنید.";
    else if (account && account.user.role !== "superadmin" && !account.user.names.includes(text.normalize("NFC"))) {
      message = "نام خودتان را از فهرست مجاز انتخاب کنید.";
    }
  } else if (field.matches(".party-name")) {
    if (!text) message = "نام طرف معامله را وارد کنید.";
  } else if (field.matches(".party-phone")) {
    if (!phoneNumber(text)) message = "شماره موبایل معتبر وارد کنید.";
  } else if (field.id === "transfer-amount") {
    if (active.unit === "grams" && !weight(text)) message = "وزن طلا را بیشتر از صفر وارد کنید.";
    if (active.unit === "toman" && !currency(text)) message = "مبلغ را به تومان و بیشتر از صفر وارد کنید.";
  } else if (field.id === "gold-amount" && !currency(text)) {
    message = "مبلغ معامله را به تومان و بیشتر از صفر وارد کنید.";
  } else if (field.id === "gold-rate" && !currency(text)) {
    message = "فی طلایی را به تومان و بیشتر از صفر وارد کنید.";
  }
  return showRequestFieldError(field, message);
}

function localizeInput(input) {
  const normalized = input.type === "tel" ? latinDigits(input.value) : localDigits(input.value);
  if (normalized === input.value) return;
  const { selectionStart, selectionEnd, selectionDirection } = input;
  input.value = normalized;
  if (selectionStart !== null && selectionEnd !== null) {
    input.setSelectionRange(selectionStart, selectionEnd, selectionDirection);
  }
}

function displayPhone(phone, className = "") {
  const node = el("bdi", latinDigits(phone), ("phone-number " + className).trim());
  node.dir = "ltr";
  return node;
}

function partyRow(title, party = {}) {
  const row = get("party-template").content.firstElementChild.cloneNode(true);
  row.querySelector(".party-label").textContent = title;
  const name = row.querySelector(".party-name");
  const phone = row.querySelector(".party-phone");
  name.value = party.name ?? "";
  phone.value = latinDigits(party.phone ?? "");
  row.querySelector(".remove").hidden = true;
  row.querySelector(".remove").addEventListener("click", () => {
    row.remove();
    labelParties();
  });
  const put = (selected) => {
    name.value = selected.name;
    phone.value = latinDigits(selected.phone);
    for (const field of [name, phone]) {
      if (field.hasAttribute("aria-invalid")) validateRequestField(field);
    }
  };
  row.querySelector(".app-contacts").addEventListener("click", () => chooseContact(put));
  row.querySelector(".device-contacts").addEventListener("click", async () => {
    if (native.available) {
      try { const selected=await native.call("contact"); if(selected)put(selected); } catch(error){notify(error.message);}
      return;
    }
    if (!navigator.contacts?.select) {
      notify("انتخاب مخاطب گوشی در این مرورگر در دسترس نیست. از مخاطبین برنامه یا ورود دستی استفاده کنید.");
      return;
    }
    try {
      const [selected] = await navigator.contacts.select(["name", "tel"], { multiple: false });
      if (selected) put({ name: selected.name?.[0] ?? "", phone: selected.tel?.find((tel) => phoneNumber(tel)) ?? selected.tel?.[0] ?? "" });
    } catch (error) {
      if (error.name !== "AbortError") notify("دسترسی به مخاطبین گوشی ممکن نشد.");
    }
  });
  return row;
}

function labelParties() {
  const rows = [...partyList.querySelectorAll(".party")];
  rows.forEach((row, i) => {
    row.querySelector(".party-label").textContent = "طرف " + localDigits(i ? i + 2 : 1);
    row.querySelector(".remove").hidden = i < 2;
  });
  get("add-party").disabled = rows.length >= 9;
}

function setUnit(next, clear = false) {
  const amount = get("transfer-amount");
  if (clear && active.unit !== next) {
    amount.value = "";
    showRequestFieldError(amount, "");
  }
  active.unit = next;
  setPressed("[data-unit]", "unit", next);
  get("amount-label").textContent = next === "grams" ? "وزن طلا (گرم)" : "مبلغ به تومان";
  amount.inputMode = next === "grams" ? "decimal" : "numeric";
  updateAmounts();
}

function updateAmounts() {
  get("transfer-value").textContent = (active.unit === "grams" ? weight : currency)(value("transfer-amount"));
  get("gold-value").textContent = currency(value("gold-amount"));
  get("rate-value").textContent = currency(value("gold-rate"));
}

function startForm(mode, parent = null) {
  if (account?.subscriptionExpired?.()) return notify("دوره آزمایشی پایان یافته است.");
  if (account && account.user.role !== "superadmin" && !account.user.names.length) { notify("مدیر هنوز نام مجازی برای حساب شما تعیین نکرده است."); return; }
  const base = parent && lastVersion(parent).request;
  active = { mode, kind: parent ? "correction" : "original", unit: base?.unit ?? "toman", side: base?.side ?? "sell", parent: parent?.id ?? null, origin: { ...route }, flowId: crypto.randomUUID() };
  form.reset();
  form.querySelectorAll("input[aria-invalid]").forEach(field => showRequestFieldError(field, ""));
  get("error").hidden = true;
  get("correction-note").hidden = !parent || mode !== "transfer";
  get("note-label").textContent = parent ? "توضیحات اصلاحیه (در پیامک هم می‌رود)" : "توضیحات (اختیاری)";
  get("note").value = "";
  const limited = account && account.user.role !== "superadmin";
  const names = limited ? account.user.names : preferences.names;
  get("sender").readOnly = !!limited;
  get("sender").value = limited ? (base?.sender && names.includes(base.sender) ? base.sender : names.length===1 ? names[0] : "") : base?.sender ?? names[0] ?? "";
  get("sender-names").hidden = !!limited && names.length < 2;
  get("sender-names").textContent = limited ? "انتخاب نام مجاز" : "انتخاب از نام‌های قبلی";
  get("transfer-fields").hidden = mode !== "transfer";
  get("gold-fields").hidden = mode !== "gold";
  if (mode === "transfer") {
    partyList.replaceChildren();
    const parties = base?.parties ?? [{}, {}];
    partyList.append(...parties.map((party) => partyRow("", party)));
    partyList.firstElementChild.after(senderCard);
    get("transfer-amount").value = localDigits(base?.amount ?? "");
    labelParties();
  } else {
    form.insertBefore(senderCard, get("transfer-fields"));
    goldRow.querySelector(".party-name").value = base?.name ?? "";
    goldRow.querySelector(".party-phone").value = latinDigits(base?.phone ?? "");
    get("gold-amount").value = localDigits(base?.amount ?? "");
    get("gold-rate").value = localDigits(base?.rate ?? "");
  }
  get("sender-heading").textContent = mode === "transfer" ? "طرف ۲ (شما)" : "نام شما در معامله";
  senderCard.classList.toggle("in-party", mode === "transfer");
  setUnit(active.unit);
  setPressed("[data-side]", "side", active.side);
  go("form", { flowId: active.flowId });
}

function formRequest() {
  const request = { mode: active.mode, sender: value("sender"), note: value("note") };
  if (active.mode === "gold") return { ...request, side: active.side, name: goldRow.querySelector(".party-name").value,
    phone: goldRow.querySelector(".party-phone").value, amount: value("gold-amount"), rate: value("gold-rate") };
  return { ...request, unit: active.unit, amount: value("transfer-amount"), parties: [...partyList.querySelectorAll(".party")].map((row) =>
    ({ name: row.querySelector(".party-name").value, phone: row.querySelector(".party-phone").value })) };
}

function preview(request, kind, parent = null) {
  if (!(account?.user.phone && kind === "cancel") && account && account.user.role !== "superadmin" &&
      !account.user.names.includes(request.sender.trim().normalize("NFC"))) {
    throw new Error("نام خودتان را از فهرست مجاز انتخاب کنید.");
  }
  const previous = parent && lastVersion(entries.find(({ id }) => id === parent)).request;
  const messages = prepare(request, kind, previous);
  draft = { id: crypto.randomUUID(), mode: request.mode, kind, parent, request, messages, saved: false,
    origin: route.page === "form" ? (active.origin ?? { ...route }) : { ...route },
    flowId: route.page === "form" ? active.flowId : crypto.randomUUID(),
    selected: Math.max(0, messages.findIndex(({ phone }) => phone)), showAll: false };
  go("preview", { flowId: draft.flowId });
}

function storeDraft() {
  if (account?.subscriptionExpired?.()) { notify("دوره آزمایشی پایان یافته است."); return false; }
  if (draft.saved) return true;
  const node = { id: draft.id, at: Date.now(), mode: draft.mode, kind: draft.kind, request: draft.request, messages: draft.messages };
  const entry = draft.parent && entries.find(({ id }) => id === draft.parent);
  if (draft.parent && (!entry || lastVersion(entry).kind === "cancel")) {
    notify("درخواست دیگر قابل ویرایش نیست.");
    return false;
  }
  const next = entry ? entries.map((item) => item.id === entry.id
    ? { ...item, revisions: [...item.revisions, node] } : item)
    : [{ ...node, revisions: [] }, ...entries];
  if (!updateEntries(next)) return false;
  draft.saved = true;
  const name = draft.request.sender.trim();
  if (name && (!account || account.user.role === "superadmin")) savePreferences({ ...preferences, names: [name, ...preferences.names.filter((saved) => saved !== name)].slice(0, 50) });
  return true;
}

function messageLink(message, onOpen, label = appleMobile ? "باز کردن Messages" : "باز کردن پیامک") {
  const link = el("a", label, "button outline");
  link.href = smsUrl(message.phone, message.body, navigator);
  link.addEventListener("click", (event) => {
    if (!onOpen()) event.preventDefault();
  });
  return link;
}

function setMessageStatus(entryId, versionId, i, update) {
  if(Object.hasOwn(update,"status")) update={...update,statusSource:"manual",nativeAttempt:null};
  return updateEntries(entries.map((entry) => {
    if (entry.id !== entryId) return entry;
    const change = (record) => ({ ...record, messages: record.messages.map((message, index) => index === i ? { ...message, ...update } : message) });
    return versionId === entryId ? change(entry) : {
      ...entry, revisions: entry.revisions.map((revision) => revision.id === versionId ? change(revision) : revision),
    };
  }));
}

function markDraftOpened(index) {
  if (!isSmsRecipient(draft.request.mode,draft.messages[index],index) || native.available || native.expected) return false;
  if (account && account.pending()) { notify("ابتدا منتظر ذخیره اطلاعات بمانید."); return false; }
  if (!storeDraft()) return false;
  const current = draft.messages[index];
  if (current.status !== "sent" && current.status !== "delivered") {
    if (!setMessageStatus(draft.parent || draft.id, draft.id, index, { status: "opened" })) return false;
    draft.messages = draft.messages.map((message, i) => i === index ? { ...message, status: "opened" } : message);
  }
  setTimeout(renderPreview, 0);
  return true;
}

function previewRecipients() {
  return draft.messages.flatMap((message, index) => isSmsRecipient(draft.request.mode,message,index) ? [index] : []);
}

function syncPreviewMessages() {
  if (!draft.saved) return;
  const entry = entries.find(({ id }) => id === (draft.parent || draft.id));
  const version = entry && versions(entry).find(({ id }) => id === draft.id);
  if (version) draft.messages = version.messages;
}

function nextPreviewRecipient() {
  const selected = draft.messages[draft.selected];
  if (isSmsRecipient(draft.request.mode,selected,draft.selected) && !selected.status) return draft.selected;
  return previewRecipients().find((index) => !draft.messages[index].status) ?? -1;
}

function selectPreview(index) {
  draft.selected = index;
  draft.showAll = false;
  renderPreview();
}

function previewPartyLabel(index) {
  return "طرف " + localDigits(index + 1) + (isSmsRecipient(draft.request.mode,draft.messages[index],index) ? "" : " (شما)");
}

function previewCard(index, all) {
  const message = draft.messages[index];
  const self = !isSmsRecipient(draft.request.mode,message,index);
  const card = el("article", "", "message preview-card" + (self ? " self-version" : ""));
  const head = el("div", "", "preview-card-head");
  const identity = el("div", "", "preview-identity");
  identity.append(el("h2", self ? previewPartyLabel(index) : message.name, "preview-name"));
  identity.append(self ? el("span", message.name, "preview-self-name") : displayPhone(message.phone, "message-number"));
  const status = self
    ? (draft.saved ? "فقط ثبت شد" : "فقط ثبت می‌شود")
    : statusLabel(message);
  const tone = self ? "neutral" : deliveryTone(message);
  head.append(identity, el("span", status, "badge " + tone));
  const body = el("p", message.body, "preview-body");
  const actions = el("div", "", "actions");
  const copyButton = button("کپی متن", "text copy-action", () => copy(message.body));
  copyButton.setAttribute("aria-label", "کپی متن " + (self ? previewPartyLabel(index) : message.name));
  actions.append(copyButton);
  if (!self && all) {
    const choose = button("انتخاب " + previewPartyLabel(index), "text", () => selectPreview(index));
    choose.setAttribute("aria-label", "انتخاب " + previewPartyLabel(index) + "، " + message.name);
    actions.append(choose);
  } else if (!native.available && !native.expected && !self && message.status && !["delivered","sent","queued","sending"].includes(message.status)) {
    const link = messageLink(message, () => markDraftOpened(index));
    link.textContent = appleMobile ? "باز کردن دوبارهٔ Messages" : "باز کردن مجدد";
    link.className = "button text";
    actions.append(link);
  }
  card.append(head, body, actions);
  return card;
}

function renderPreview() {
  if (!draft) return;
  syncPreviewMessages();
  const recipients = previewRecipients();
  const selfIndices = draft.messages.flatMap((message, index) => isSmsRecipient(draft.request.mode,message,index) ? [] : [index]);
  const order = [...recipients, ...selfIndices];
  if (!order.includes(draft.selected)) draft.selected = order[0];
  const attempted = recipients.filter((index) => !!draft.messages[index].status).length;
  get("preview-count").textContent = `${localDigits(recipients.length)} پیامک آماده`;
  get("preview-progress-text").textContent = `درخواست باز کردن ${localDigits(attempted)} از ${localDigits(recipients.length)} پیامک`;
  get("preview-progress").max = Math.max(1, recipients.length);
  get("preview-progress").value = attempted;
  const toggle = get("preview-all");
  toggle.hidden = order.length <= 1;
  toggle.textContent = draft.showAll ? "نمایش مرحله‌ای" : "نمایش همه";
  toggle.setAttribute("aria-pressed", String(draft.showAll));
  const tabs = get("preview-tabs");
  tabs.hidden = order.length <= 1 || draft.showAll;
  tabs.replaceChildren(...order.map((index) => {
    const message = draft.messages[index];
    const tab = button("", "preview-tab", () => selectPreview(index));
    tab.dataset.previewIndex = String(index);
    tab.setAttribute("aria-pressed", String(!draft.showAll && index === draft.selected));
    tab.append(el("span", previewPartyLabel(index), "preview-tab-label"),
      el("span", message.name, "preview-tab-name"));
    return tab;
  }));
  const visible = draft.showAll ? order : [draft.selected];
  get("messages").replaceChildren(...visible.map((index) => previewCard(index, draft.showAll)));
  if (!appleMobile && !tabs.hidden) tabs.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  const target = nextPreviewRecipient();
  if(native.available||native.expected){
    const candidates=recipients.filter(i=>!draft.messages[i].status);
    saveNativeText(candidates.length);
    return;
  }
  const save = get("save");
  save.removeAttribute("aria-disabled");
  if (appleMobile) {
    document.querySelector(".preview-instruction").textContent =
      "اگر متن در Messages وارد نشد، از «کپی متن» استفاده کنید و آن را در پیام بچسبانید.";
  }
  if (draft.saved && account?.pending()) {
    save.textContent = account.syncFailed() ? "ثبت کامل نشده است" : "در حال ذخیرهٔ درخواست…";
    save.href = "#preview";
    delete save.dataset.previewTarget;
    save.removeAttribute("aria-label");
    save.setAttribute("aria-disabled", "true");
    return;
  }
  if (target >= 0) {
    const message = draft.messages[target];
    save.textContent = draft.saved ? (appleMobile ? "باز کردن Messages" : "باز کردن پیامک بعدی")
      : account ? "ثبت درخواست" : (appleMobile ? "ثبت و باز کردن Messages" : "ثبت و باز کردن پیامک");
    save.href = !draft.saved && account ? "#preview" : smsUrl(message.phone, message.body, navigator);
    save.dataset.previewTarget = String(target);
    save.setAttribute("aria-label", save.textContent + " برای " + message.name);
  } else {
    save.textContent = "مشاهدهٔ جزئیات درخواست";
    save.href = "#detail";
    delete save.dataset.previewTarget;
    save.removeAttribute("aria-label");
  }
}


let nativeSending=false;
function saveNativeText(count){
 const save=get("save");
 save.href="#detail";delete save.dataset.previewTarget;
 save.textContent=count?"ارسال و ثبت":"مشاهدهٔ جزئیات درخواست";
 save.removeAttribute("aria-disabled");save.removeAttribute("aria-label");
 get("preview-progress-text").textContent="با زدن دکمه ارسال، پیامک‌ها از سیم‌کارت ارسال می‌شوند.";
}
function showSmsPermissionGuide(entryId, info) {
  const supported = info?.requestAfterSettings === true;
  const intro = el("p", supported
    ? "برای فعال‌سازی ارسال مستقیم، اگر اندروید دسترسی پیامک را مسدود کرده است، اجازهٔ تنظیمات محدودشده را فقط برای نسخهٔ مورد اعتماد گلدپیامک فعال کنید. پس از بازگشت، برنامه از شما مجوز پیامک را درخواست می‌کند."
    : "برای فعال‌سازی مجوز پیامک از داخل برنامه، نسخهٔ جدید اندروید گلدپیامک را نصب کنید.", "sms-guide-intro");
  const steps = supported ? [
    ["۱. وارد تنظیمات برنامه شوید.", "روی دکمهٔ زیر بزنید تا اطلاعات همین برنامه باز شود.", []],
    ["۲. اجازهٔ تنظیمات محدودشده", "از منوی سه‌نقطه گزینهٔ Allow restricted settings را فعال کنید و به گلدپیامک برگردید. اگر این گزینه وجود ندارد، تنظیمات را تغییر ندهید.", [["sms_guide_app_info.jpg", "منوی سه‌نقطه در اطلاعات برنامه"], ["sms_guide_menu.jpg", "گزینهٔ Allow restricted settings"]]],
  ] : [];
  const cards = steps.map(([title,description,images]) => {
    const card = el("section", "", "sms-guide-step");
    card.append(el("h3",title), el("p",description));
    if(images.length) {
      const gallery = el("details", "", "sms-guide-images");
      gallery.append(el("summary", "نمایش تصاویر راهنما"));
      for(const [file,caption] of images) {
        const figure = el("figure");
        const img = el("img");
        img.src = "./assets/" + file;
        img.alt = caption; img.loading = "lazy";
        figure.append(img, el("figcaption",caption)); gallery.append(figure);
      }
      card.append(gallery);
    }
    return card;
  });
  const settings = button("باز کردن تنظیمات برنامه", "primary", async () => {
    settings.disabled=true;
    try {
      const result=await native.call("openSmsSettings",{requestPermission:true});
      if(result?.granted){dialog.close();notify("مجوز پیامک فعال شد. دوباره روی ارسال بزنید.");}
      else notify("مجوز پیامک فعال نشد. در صورت نیاز دوباره تنظیمات را بررسی کنید.");
    } catch { notify("تنظیمات برنامه باز نشد؛ دوباره تلاش کنید."); }
    finally {settings.disabled=false;}
  });
  settings.hidden = !supported;
  openDialog("راهنمای فعال‌سازی ارسال پیامک", [intro, ...cards], [settings, closeButton("بستن")], "sms-permission-guide");
}

async function sendNative(entryId,versionId,indices){
  if (account?.subscriptionExpired?.()) return notify("دوره آزمایشی پایان یافته است.");
 if(nativeSending||!native.available||!account||account.pending())return notify("ابتدا منتظر ذخیره اطلاعات بمانید.");
 nativeSending=true;
 const sendRoute=route;
 let info=null;
 try{
  // First request the standard Android permission only from this explicit send action.
  try { info=await native.call("smsPermissionInfo"); } catch {}
  if(route!==sendRoute)return;
  if(info?.granted!==true && info?.canRequestInitial===true){
    const result=await native.call("requestInitialSmsPermission");
    if(route!==sendRoute)return;
    if(result?.granted===true)info={...info,granted:true};
    else if(result?.rationale===true){notify("مجوز پیامک فعال نشد. در صورت تمایل دوباره روی ارسال بزنید.");return;}
  }
  if(info?.granted!==true){showSmsPermissionGuide(entryId,info);return;}
  const plan=await native.call("prepare",{count:indices.length});
  if(!plan||route!==sendRoute)return;
  const claimed=await account.nativePatch("/api/native-sms/claim",{entryId,versionId,indices});
  try{
   await native.call("enqueue",{user:account.user.id,plan:plan.token,jobs:claimed.jobs});
   notify("پیامک‌ها در صف سیم‌کارت قرار گرفتند.");
  }catch(error){
   // The claim remains unknown if the device did not acknowledge. Never auto-resend.
   notify("وضعیت صف نامشخص است. قبل از تلاش مجدد، وضعیت پیامک را بررسی کنید. "+error.message);
  }
 }catch(error){
  if(error.message==="اجازه ارسال پیامک داده نشد.")showSmsPermissionGuide(entryId,info);
  else notify(error.message);
 }
 finally{nativeSending=false;if(route.page==="preview")renderPreview();if(route.page==="detail")renderDetail();}
}
window.addEventListener("gp-native-ready",()=>{
 const note=document.querySelector(".preview-instruction");if(note)note.textContent="ارسال مستقیم از سیم‌کارت؛ وضعیت ارسال و تحویل به حساب شما منتقل می‌شود.";
 if(route.page==="preview")renderPreview();if(route.page==="detail")renderDetail();
});
window.addEventListener("gp-entries",event=>{
 entries=loadEntries(event.detail);
 if(dialog.open)return;
 if(route.page==="preview")renderPreview();
 else if(route.page==="detail")renderDetail();
 else if(route.page==="transfer"||route.page==="gold")renderList(route.page);
 else if(route.page==="report")renderReport();
 else if(route.page==="home")renderHome();
});
window.addEventListener("gp-sync-settled", () => {
  if (route.page === "preview" && !native.available) renderPreview();
});


function copy(text) {
  if (!navigator.clipboard) {
    notify("متن را انتخاب و کپی کنید.");
    return;
  }
  navigator.clipboard.writeText(text).then(() => notify("متن کپی شد."), () => notify("کپی خودکار ممکن نبود. متن را انتخاب کنید."));
}

function entryState(entry) {
  const end = lastVersion(entry);
  if (end.kind === "cancel") return ["کنسل شده", "cancelled"];
  if (end.kind === "correction") return ["اصلاح شده", ""];
  return ["فعال", "neutral"];
}

function renderHome() {
  const name = account?.user.label?.trim();
  get("home-greeting").textContent = name ? "سلام، " + name : "سلام";

  const recent = entries.filter(({ at }) => Math.abs(at) <= 8640000000000000)
    .sort((a, b) => b.at - a.at).slice(0, 3).map(entry => {
      const [label, tone] = entryState(entry);
      return { id: entry.id, mode: entry.mode, at: entry.at, label, tone };
    });
  const key = JSON.stringify(recent);
  if (homeEntriesKey === key) return;
  homeEntriesKey = key;

  const list = get("home-recent-list");
  const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.entryId : undefined;
  let nextFocus;
  list.replaceChildren(...recent.map(({ id, mode, at, label, tone }) => {
    const title = mode === "gold" ? "معامله طلا" : "حواله";
    const item = el("li");
    const card = button("", "home-recent-button", () => go("detail", { id }));
    card.dataset.entryId = id;
    const icon = el("span", "", "icon " + (mode === "gold" ? "icon-gold" : "icon-transfer"));
    icon.setAttribute("aria-hidden", "true");
    const text = el("span", "", "home-recent-text");
    const time = el("time", dateLabel(at));
    time.dateTime = new Date(at).toISOString();
    time.dir = "ltr";
    text.append(el("strong", title), time);
    const arrow = el("span", "", "home-recent-arrow");
    arrow.setAttribute("aria-hidden", "true");
    card.append(icon, text, el("span", label, "badge " + tone), arrow);
    item.append(card);
    if (id === focusedId) nextFocus = card;
    return item;
  }));
  list.hidden = !recent.length;
  get("home-recent-empty").hidden = !!recent.length;
  nextFocus?.focus({ preventScroll: true });
}

function entryText(version) {
  return (version.mode === "transfer" ? (version.messages[1] ?? version.messages[0]) : (version.messages.find(({ phone }) => !phone) ?? version.messages[0]))?.body ?? "";
}

function versionTitle(version, index) {
  if (!index) return "پیام اصلی";
  return version.kind === "cancel" ? "کنسلی" : "اصلاحیهٔ " + localDigits(index);
}

function header(entry, version, i) {
  const container = el("div", "", "record-head");
  const title = el("h2", versionTitle(version, i), version.kind === "cancel" || (!i && lastVersion(entry).kind === "cancel") ? "cancelled" : "");
  const meta = el("div");
  const time = el("time", dateLabel(version.at));
  time.dateTime = new Date(version.at).toISOString();
  time.dir = "ltr";
  meta.append(time);
  if (!i) {
    const [label, tone] = entryState(entry);
    meta.append(document.createElement("br"), el("span", label, "badge " + tone));
  }
  container.append(title, meta);
  return container;
}

function highlightedText(text, query, snippet = false) {
  const offsets = [];
  let offset = 0;
  for (const character of text) {
    const end = offset + character.length;
    const length = searchText(character).length;
    for (let i = 0; i < length; i++) offsets.push([offset, end]);
    offset = end;
  }
  const normalized = searchText(text);
  const first = normalized.indexOf(query);
  const start = snippet ? Math.max(0, offsets[first][0] - 32) : 0;
  const end = snippet ? Math.min(text.length, offsets[first + query.length - 1][1] + 32) : text.length;
  const content = document.createDocumentFragment();
  if (start) content.append("…");
  let cursor = start;
  for (let index = first; index !== -1; index = normalized.indexOf(query, index + query.length)) {
    const from = offsets[index][0], to = offsets[index + query.length - 1][1];
    if (to > end) break;
    if (from < cursor) continue;
    content.append(text.slice(cursor, from), el("mark", text.slice(from, to)));
    cursor = to;
  }
  content.append(text.slice(cursor, end));
  if (end < text.length) content.append("…");
  return content;
}

function matchingMessage(entry, search) {
  for (const { messages } of versions(entry)) {
    for (const { name, phone, body } of messages) {
      const fields = [name, phone, body];
      const combined = fields.join(" ");
      if (searchText(combined).includes(search)) {
        return fields.find(field => searchText(field).includes(search)) ?? combined;
      }
    }
  }
}

function renderList(mode) {
  const search = searchText(value("list-search"));
  const results = entries.filter(entry => entry.mode === mode).flatMap(entry => {
    if (!search) return [{ entry }];
    const match = matchingMessage(entry, search);
    return match === undefined ? [] : [{ entry, match }];
  });
  const root = get("entry-list");
  root.replaceChildren();
  get("list-new").textContent = mode === "transfer" ? "ثبت حواله جدید" : "ثبت طلایی جدید";
  if (!results.length) {
    root.append(el("p", search ? "نتیجه‌ای پیدا نشد." : mode === "transfer" ? "هنوز حواله‌ای ثبت نشده است." : "هنوز طلایی‌ای ثبت نشده است.", "empty"));
    return;
  }
  if (mode === "gold") root.append(el("h2", "آخرین طلایی‌ها"));
  for (const { entry, match } of results) {
    const [label, tone] = entryState(entry);
    const card = button("", "record entry-card", () => go("detail", { id: entry.id }));
    const meta = el("span", "", "record-head");
    const time = el("time", dateLabel(entry.at));
    time.dir = "ltr";
    meta.append(time, el("span", label, "badge " + tone));
    const text = entryText(entry);
    const inBody = search && searchText(text).includes(search);
    const body = el("span", "", "entry-body");
    body.append(inBody ? highlightedText(text, search) : text);
    card.append(meta, body);
    if (search && !inBody) {
      const excerpt = el("span", "", "entry-match");
      excerpt.dir = "auto";
      excerpt.append(highlightedText(match, search, true));
      card.append(excerpt);
    }
    root.append(card);
  }
}

function openSavedMessage(entry, version, index) {
  if (account?.subscriptionExpired?.()) { notify("دوره آزمایشی پایان یافته است."); return false; }
  if (account && account.pending()) { notify("ابتدا منتظر ذخیره اطلاعات بمانید."); return false; }
  const message = version.messages[index];
  if (native.available || native.expected || !isSmsRecipient(entry.mode,message,index)) return false;
  if (nativeSending || ["queued", "sending"].includes(message.status)) { notify("ابتدا منتظر پایان صف ارسال بمانید."); return false; }
  if (message.status === "sent" || message.status === "delivered") return true;
  if (!setMessageStatus(entry.id, version.id, index, { status: "opened" })) return false;
  setTimeout(renderDetail, 0);
  return true;
}

function partyLabel(entry, index) {
  return entry.mode === "transfer" ? "طرف " + localDigits(index + 1) : "طرف معامله";
}

function deliveryTone(message) {
  return ["sent", "delivered"].includes(message.status) ? "confirmed" :
    message.status === "failed" ? "cancelled" : message.status === "opened" ? "pending-status" : "neutral";
}

function statusDialog(entry, version, index) {
  if (account?.subscriptionExpired?.()) return notify("دوره آزمایشی پایان یافته است.");
  const message = version.messages[index];
  const initialStatus = message.status ?? null;
  // A delivered message counts as sent in the three-option UI, without changing stored delivery information.
  const initialChoice = initialStatus === "delivered" ? "sent" : initialStatus;
  let status = initialChoice;
  const identity = el("div", "", "status-sheet-identity");
  identity.append(el("strong", message.name), displayPhone(message.phone));
  const explanation = el("p", native.available ? "وضعیت سیم‌کارت خودکار ثبت می‌شود. فقط در صورت نیاز دستی تغییر دهید." : "وضعیتی را که در برنامه پیامک دیده‌اید انتخاب کنید.", "muted status-sheet-note");
  const current = el("p", "", "status-sheet-current");
  current.append(el("span", "وضعیت فعلی", "status-sheet-label"),el("span",statusLabel(message),"badge "+deliveryTone(message)));
  const delivery = el("div", "", "status-choices");
  delivery.setAttribute("role", "group");
  delivery.setAttribute("aria-label", "وضعیت ارسال پیامک");
  const error = el("p", "", "error");
  error.setAttribute("role", "alert");
  error.hidden = true;
  const save = button("ذخیره وضعیت", "primary", () => {
    const update = {};
    if (status !== initialChoice) {
      if(["queued","sending"].includes(initialStatus)&&!confirm("پیامک ممکن است هنوز از سیم‌کارت ارسال شود. تغییر دستی وضعیت، صف دستگاه را متوقف نمی‌کند. ادامه می‌دهید؟"))return;
      update.status = status;
    }
    if (Object.keys(update).length && !setMessageStatus(entry.id, version.id, index, update)) {
      error.textContent = "ذخیره نشد. دسترسی مرورگر به حافظه را بررسی کنید.";
      error.hidden = false;
      return;
    }
    dialog.close();
    renderDetail();
    [...get("detail").querySelectorAll("[data-status-key]")].find(node => node.dataset.statusKey === version.id + ":" + index + ":status")?.focus({ preventScroll: true });
    notify(account ? "وضعیت در حال ذخیره است." : "وضعیت ثبت شد.");
  });
  const refresh = () => {
    for (const choice of delivery.querySelectorAll("[data-choice]")) choice.setAttribute("aria-pressed", String(choice.dataset.choice === (status ?? "")));
    save.disabled = status === initialChoice;
    error.hidden = true;
  };
  const deliveryOptions = [
    ["ارسال شد", "sent", "confirmed", "✓"],
    ["ارسال ناموفق", "failed", "cancelled", "×"],
    ["آماده ارسال", null, "neutral", "○"],
  ];
  const createChoice = ([label, value, tone, symbol]) => {
    const choice = button("", "sheet-choice " + tone, () => { status = value; refresh(); });
    choice.dataset.choice = value ?? "";
    const icon = el("span", symbol, "choice-symbol");
    icon.setAttribute("aria-hidden", "true");
    choice.append(icon, el("span", label), el("span", "", "choice-indicator"));
    return choice;
  };
  delivery.append(...deliveryOptions.map(createChoice));
  refresh();
  openDialog("وضعیت ارسال " + partyLabel(entry, index), [identity, current, explanation, delivery, error], [save, closeButton("انصراف")], "status-sheet");
}

function personRows(entry, version, readOnly = false) {
  readOnly = readOnly || !!account?.subscriptionExpired?.();
  const area = el("div", "", "recipient-list" + (readOnly ? "" : " compact-recipients"));
  version.messages.forEach((message, index) => {
    if (!isSmsRecipient(entry.mode,message,index)) return;
    const row = el("div", "", "person-row recipient-row");
    const person = el("span", "", "recipient-identity");
    const name = el("span", message.name, "recipient-name");
    name.title = partyLabel(entry, index);
    person.append(name, displayPhone(message.phone));
    const actions = el("div", "", "person-actions");
    if (readOnly) {
      actions.append(el("span", statusLabel(message), "badge " + deliveryTone(message)));
    } else {
      if (!native.available && !native.expected && !["queued", "sending"].includes(message.status)) {
        const link = messageLink(message, () => openSavedMessage(entry, version, index), "باز کردن پیامک");
        link.classList.add("badge", "sms-open-control");
        link.setAttribute("aria-label", link.textContent + " برای " + message.name);
        actions.append(link);
      }
      const label = ({ delivered: "تحویل شد", sent: "ارسال شد", opened: "ارسال نامشخص", queued:"در صف ارسال",sending:"در حال ارسال", failed: "ارسال ناموفق" })[message.status] ?? "آمادهٔ ارسال";
      const tone = deliveryTone(message);
      const status = button(label, "badge status-control " + tone, () => statusDialog(entry, version, index));
      status.title = statusLabel(message) + " — تغییر وضعیت ارسال";
      status.setAttribute("aria-label", "تغییر وضعیت ارسال " + partyLabel(entry, index) + "، " + message.name + "، " + statusLabel(message));
      status.dataset.statusKey = version.id + ":" + index + ":status";
      actions.append(status);
      if(native.available&&version.id===lastVersion(entry).id&&[undefined,null,"failed","opened"].includes(message.status))actions.append(button("ارسال پیامک","badge outline",()=>sendNative(entry.id,version.id,[index])));
    }
    row.append(person, actions);
    area.append(row);
  });
  return area;
}

function requestCard(entry, version, index, showPeople = true, readOnly = false) {
  const card = el("article", "", "record");
  card.append(header(entry, version, index), el("p", index ? entryText(version) : entryText(version).replace(/\n\n(?=(?:توضیحات|[۰-۹]))/g, "\n")));
  if (showPeople) card.append(el("hr"), personRows(entry, version, readOnly));
  return card;
}

function cancelDialog(entry) {
  if (account?.subscriptionExpired?.()) return notify("دوره آزمایشی پایان یافته است.");
  const previous = lastVersion(entry).request;
  if (!previous) return;
  const note = el("textarea");
  note.rows = 2;
  note.maxLength = 500;
  note.placeholder = " ";
  const field = el("label", "", "field");
  field.append(note, el("span", "توضیحات کنسلی (در پیامک هم می‌رود)"));
  const prompt = el("p", "متن پیامک کنسلی برای طرف‌های فعلی آماده می‌شود. ادامه می‌دهید؟");
  const confirm = button("پیش‌نمایش کنسلی", "text", () => {
    try {
      preview({ ...previous, note: note.value }, "cancel", entry.id);
      dialog.close();
    } catch (error) {
      notify(error.message);
    }
  });
  const amount = previous.mode === "transfer" && previous.unit === "grams" ? weight(previous.amount) : currency(previous.amount);
  openDialog("کنسلی", [prompt, el("p", amount, "muted"), field], [closeButton("انصراف"), confirm]);
}

function renderDetail() {
  const root = get("detail");
  const entry = entries.find(({ id }) => id === route.id);
  if (!entry) {
    root.replaceChildren(el("p", "درخواست در سوابق این مرورگر پیدا نشد.", "empty"));
    return;
  }
  const latest = lastVersion(entry);
  const focusKey = root.dataset.entryId === entry.id && root.contains(document.activeElement)
    ? document.activeElement.dataset.statusKey : null;
  const main = requestCard(entry, entry, 0, false);
  if (!account?.subscriptionExpired?.() && latest.kind !== "cancel" && latest.request && !latest.messages.some(({ status }) => ["queued", "sending"].includes(status))) {
    const actions = el("div", "", "record-actions");
    actions.append(button("اصلاحیه", "primary", () => startForm(entry.mode, entry)), button("کنسلی", "danger solid", () => cancelDialog(entry)));
    main.append(actions);
  }
  main.append(el("hr"), personRows(entry, entry));
  const historyArea = el("div", "", "stack");
  historyArea.append(main);
  if (entry.revisions.length) {
    historyArea.append(el("h2", "کارهای انجام‌شده"), ...entry.revisions.map((revision, i) => requestCard(entry, revision, i + 1)));
  }
  root.dataset.entryId = entry.id;
  root.replaceChildren(historyArea);
  if (focusKey) {
    [...root.querySelectorAll("[data-status-key]")].find(node => node.dataset.statusKey === focusKey)?.focus({ preventScroll: true });
  }
}

function contactItem(contact, actions) {
  const row = el("div", "", "record contact-record");
  const identity = el("div", contact.name);
  identity.append(document.createElement("br"), displayPhone(contact.phone));
  const group = el("div");
  group.append(...actions);
  row.append(identity, group);
  return row;
}

function contactSearch(list, text) {
  const query = searchText(text);
  return list.filter(({ name, phone }) => searchText(`${name} ${phone}`).includes(query));
}

function saveContacts(next) {
  if (!write(keys.contacts, next)) return false;
  contacts = next;
  renderContacts();
  return true;
}

function renderContacts() {
  const result = contactSearch(contacts, value("contact-search"));
  get("contact-add").hidden=!!account?.subscriptionExpired?.();
  get("contact-list").replaceChildren(...(result.length ? result.map((contact) => contactItem(contact, account?.subscriptionExpired?.() ? [] : [
    button("ویرایش", "text", () => contactDialog(contact)),
    button("حذف", "text danger", () => openDialog("حذف مخاطب", [el("p", `مخاطب «${contact.name}» حذف شود؟`)], [
      closeButton("انصراف"), button("حذف", "text danger", () => {
        if (saveContacts(contacts.filter(({ id }) => id !== contact.id))) dialog.close();
      }),
    ])),
  ])) : [el("p", value("contact-search") ? "مخاطبی پیدا نشد." : "مخاطبی وجود ندارد.", "empty")]));
}

function contactDialog(contact = null) {
  if (account?.subscriptionExpired?.()) return notify("دوره آزمایشی پایان یافته است.");
  const name = el("input");
  const phone = el("input");
  for (const input of [name, phone]) input.placeholder = " ";
  name.maxLength = 80;
  name.value = contact?.name ?? "";
  phone.type = "tel";
  phone.dir = "ltr";
  phone.className = "number";
  phone.maxLength = 26;
  phone.value = latinDigits(contact?.phone ?? "");
  phone.dataset.numeric = "";
  const fields = [name, phone].map((input, i) => {
    const field = el("label", "", "field");
    field.append(input, el("span", i ? "شمارهٔ موبایل" : "نام"));
    return field;
  });
  const error = el("p", "", "error");
  error.setAttribute("role", "alert");
  const save = button("ذخیره", "text", () => {
    const number = phoneNumber(phone.value);
    const label = name.value.trim();
    if (!number || !label) {
      error.textContent = "نام و شمارهٔ موبایل معتبر وارد کنید.";
      return;
    }
    const updated = { id: contact?.id ?? crypto.randomUUID(), name: label, phone: number };
    const next = contact ? contacts.map((item) => item.id === contact.id ? updated : item) : [...contacts, updated];
    if (saveContacts(next)) dialog.close();
  });
  openDialog(contact ? "ویرایش مخاطب" : "مخاطب جدید", [...fields, error], [closeButton("انصراف"), save]);
}

function chooseContact(put) {
  const search = el("input", "", "search");
  search.type = "search";
  search.placeholder = "جستجوی نام یا شماره";
  search.setAttribute("aria-label", search.placeholder);
  const items = el("div");
  const show = () => {
    const result = contactSearch(contacts, search.value);
    items.replaceChildren(...(result.length ? result.map((contact) =>
      button(`${contact.name} · ${latinDigits(contact.phone)}`, "text wide", () => {
        put(contact);
        dialog.close();
      })) : [el("p", "مخاطبی پیدا نشد.", "empty")]));
  };
  search.addEventListener("input", show);
  show();
  openDialog("انتخاب از مخاطبین برنامه", [search, items], [closeButton()]);
}

function senderDialog() {
  const selectName = name => {
    const sender = get("sender");
    sender.value = name;
    showRequestFieldError(sender, "");
    dialog.close();
  };
  if (account && account.user.role !== "superadmin") {
    openDialog("انتخاب نام مجاز", account.user.names.map(name => button(name, "outline wide", () => selectName(name))),[closeButton()]);
    return;
  }
  const results = el("div", "", "stack");
  const draw = () => {
    results.replaceChildren(...(preferences.names.length ? preferences.names.map((name) => {
      const row = el("div", "", "person-row");
      row.append(button(name, "text", () => selectName(name)),
        button("حذف", "text danger", () => {
          savePreferences({ ...preferences, names: preferences.names.filter((saved) => saved !== name) });
          draw();
        }));
      return row;
    }) : [el("p", "نامی ذخیره نشده است.", "empty")]));
  };
  draw();
  openDialog("انتخاب از نام‌های قبلی", [results], [closeButton()]);
}

function changePeriod(next) {
  period = next;
  const [from, to] = dateRange(period);
  get("date-from").value = from;
  get("date-to").value = to;
  setPressed("[data-period]", "period", period);
  renderReport();
}

function selectedReport() {
  const from = normalizeDate(value("date-from"));
  const to = normalizeDate(value("date-to"));
  return { from, to, matches: filterReport(entries, reportMode, from, to) };
}

function renderReport() {
  const { from, to, matches } = selectedReport();
  get("export").disabled = !matches.length;
  const list = get("report-list");
  list.replaceChildren();
  if (!matches.length) {
    list.append(el("p", !from || !to || from > to ? "بازهٔ تاریخ شمسی را بررسی کنید." : "در این بازه موردی ثبت نشده است.", "empty"));
    return;
  }
  for (const entry of matches) {
    const card = requestCard(entry, entry, 0, false, true);
    const details = el("details");
    const summary = el("summary", "نمایش سابقه");
    details.addEventListener("toggle", () => { summary.textContent = details.open ? "بستن سابقه" : "نمایش سابقه"; });
    const blocks = el("div", "", "stack");
    blocks.append(el("hr"), personRows(entry, entry, true),
      ...entry.revisions.map((revision, i) => requestCard(entry, revision, i + 1, true, true)));
    details.append(summary, blocks);
    card.append(details);
    list.append(card);
  }
}

function printReport() {
  const { from, to, matches } = selectedReport();
  if (!matches.length) return;
  const print = get("print");
  const heading = el("div", "", "print-head");
  const title = reportMode === "transfer" ? "گزارش حواله" : "گزارش طلایی";
  heading.append(el("strong", title), el("p", `بازهٔ گزارش: ${localDigits(from)} تا ${localDigits(to)}`));
  // Keep the same pagination rules in Safari/Chrome and the existing Android
  // print WebView, which receives only this markup (not the app stylesheet).
  const keepTogether = "page-break-inside: avoid; break-inside: avoid;";
  const keepNext = "page-break-after: avoid; break-after: avoid;";
  heading.setAttribute("style", keepTogether + keepNext);
  print.replaceChildren(heading);
  for (const entry of matches) {
    const group = el("section", "", "print-request");
    // Prefer keeping the entire request together. If its history is too tall
    // for one page, the individual message blocks remain the break boundaries.
    group.setAttribute("style", keepTogether + (print.childElementCount > 1
      ? "margin-top: 14pt; padding-top: 12pt; border-top: 1px solid #aaa;" : ""));
    versions(entry).forEach((version, i) => {
      const area = el("section", "", "print-entry");
      area.setAttribute("style", keepTogether);
      const heading = el("h2", versionTitle(version, i));
      heading.setAttribute("style", keepTogether + keepNext);
      heading.append(el("time", dateLabel(version.at) + (i ? "" : " · " + entryState(entry)[0])));
      const messageText = el("p", entryText(version));
      messageText.setAttribute("style", keepNext);
      area.append(heading, messageText);
      const table = el("table");
      table.setAttribute("style", keepTogether);
      const cols = ["نام", "شماره", "وضعیت ارسال"];
      const thead = table.createTHead();
      thead.setAttribute("style", "display: table-header-group;" + keepTogether + keepNext);
      const tr = thead.insertRow();
      tr.setAttribute("style", keepTogether + keepNext);
      for (const label of cols) tr.append(el("th", label));
      const body = table.createTBody();
      for (const message of version.messages.filter((message,index) => isSmsRecipient(entry.mode,message,index))) {
        const row = body.insertRow();
        row.setAttribute("style", keepTogether);
        row.insertCell().textContent = message.name;
        row.insertCell().append(displayPhone(message.phone));
        row.insertCell().textContent = statusLabel(message);
      }
      area.append(table);
      group.append(area);
    });
    print.append(group);
  }
  print.hidden = false;
  const old = document.title;
  document.title = `گلدپیامک - ${title}`;
  window.addEventListener("afterprint", () => { print.hidden = true; document.title = old; }, { once: true });
  if(native.available){ native.call("print",{title,html:print.innerHTML}).catch(error=>notify(error.message)); print.hidden=true;document.title=old; }else window.print();
}

get("back").addEventListener("click", () => {
  if (previewExit) return;
  if (route.depth) history.back();
  else go(route.back || "home");
});
window.addEventListener("popstate", handleRoutePop);
history.replaceState({ gp: route }, "", "#" + route.page);

document.querySelectorAll("[data-go]").forEach((node) => node.addEventListener("click", () => {
  if (["transfer", "gold"].includes(node.dataset.go) && node.dataset.go !== route.page) get("list-search").value = "";
  go(node.dataset.go);
}));
document.querySelectorAll("[data-new]").forEach((node) => node.addEventListener("click", () => startForm(node.dataset.new)));
get("list-new").addEventListener("click", () => startForm(route.page));
get("list-search").addEventListener("input", () => renderList(route.page));
get("support").addEventListener("click", () => go("order"));
get("theme-toggle").addEventListener("click", () => savePreferences({ ...preferences, dark: !preferences.dark }));
get("order-back").addEventListener("click", () => {
  if (route.depth) history.back();
  else go(route.back || "more");
});
get("add-party").addEventListener("click", () => {
  if (partyList.querySelectorAll(".party").length >= 9) return;
  const row = partyRow("");
  partyList.append(row);
  labelParties();
  row.querySelector("input").focus();
});
get("sender-names").addEventListener("click", senderDialog);
document.querySelectorAll("[data-unit]").forEach((node) => node.addEventListener("click", () => setUnit(node.dataset.unit, true)));
document.querySelectorAll("[data-side]").forEach((node) => node.addEventListener("click", () => {
  active.side = node.dataset.side;
  setPressed("[data-side]", "side", active.side);
}));
document.addEventListener("input", (event) => {
  if (!event.isComposing && event.target.matches("input[data-numeric]")) localizeInput(event.target);
}, true);
document.addEventListener("compositionend", (event) => {
  if (event.target.matches("input[data-numeric]")) localizeInput(event.target);
}, true);
const trackRequestViewport = () => updateRequestViewport(true);
if (!appleMobile) {
  window.addEventListener("resize", trackRequestViewport);
  window.visualViewport?.addEventListener("resize", trackRequestViewport);
  window.visualViewport?.addEventListener("scroll", () => updateRequestViewport());
  form.addEventListener("focusin", trackRequestViewport);
}
form.addEventListener("focusout", ({ target }) => {
  if (target.matches("input") && (target.value.trim() || target.hasAttribute("aria-invalid"))) validateRequestField(target);
});
form.addEventListener("input", ({ target }) => {
  get("error").hidden = true;
  if (target.matches("input[aria-invalid]")) validateRequestField(target);
  updateAmounts();
});
form.addEventListener("submit", (event) => {
  event.preventDefault();
  const fields = [...form.querySelectorAll("input")].filter(field => !field.closest("[hidden]"));
  const invalid = fields.filter(field => !validateRequestField(field));
  if (invalid.length) {
    invalid[0].focus({ preventScroll: !appleMobile });
    updateRequestViewport(true);
    return;
  }
  formScroll = window.scrollY;
  try {
    preview(formRequest(), active.kind, active.parent);
  } catch (error) {
    get("error").textContent = error.message;
    get("error").hidden = false;
    get("error").focus({ preventScroll: !appleMobile });
    updateRequestViewport(true);
  }
});
get("preview-all").addEventListener("click", () => {
  if (!draft) return;
  draft.showAll = !draft.showAll;
  renderPreview();
});
function handlePreviewSend(event) {
  if (account?.subscriptionExpired?.()) { event.preventDefault(); return notify("دوره آزمایشی پایان یافته است."); }
  if (!draft || previewExit) { event.preventDefault(); return; }
  if(native.available||native.expected){
    event.preventDefault();
    if(!native.available)return notify("در حال اتصال به امکانات اندروید…");
    if(nativeSending)return;
    if(account?.pending())return notify("ابتدا منتظر ذخیره اطلاعات بمانید.");
    const indices=previewRecipients().filter(i=>!draft.messages[i].status);
    if(!storeDraft())return;
    const current=draft, currentRoute=route;
    account.whenIdle().then(ok=>{
      if(!ok||draft!==current||route!==currentRoute||previewExit)return;
      if(!indices.length)leaveSavedPreview();
      else sendNative(current.parent||current.id,current.id,indices);
    });
    return;
  }
  // Keep the actual sms: URL on the link so the system composer opens directly
  // from a user gesture. Store the exact selected message before navigation.
  if (account) {
    if (account.pending()) { event.preventDefault(); notify("ابتدا منتظر ذخیره اطلاعات بمانید."); return; }
    if (!draft.saved) {
      event.preventDefault();
      if (storeDraft()) renderPreview();
      return;
    }
  }
  const target = event.currentTarget.dataset.previewTarget;
  if (target === undefined) {
    event.preventDefault();
    if (storeDraft()) leaveSavedPreview();
    return;
  }
  const index = Number(target);
  if (!isSmsRecipient(draft.request.mode,draft.messages[index],index) || draft.messages[index].status || !markDraftOpened(index)) {
    event.preventDefault();
    return;
  }
  const pending = previewRecipients().find((next) => !draft.messages[next].status);
  draft.selected = pending ?? index;
  draft.showAll = false;
}
get("save").addEventListener("click", handlePreviewSend);
get("contact-search").addEventListener("input", renderContacts);
get("contact-add").addEventListener("click", () => contactDialog());
get("night").addEventListener("change", (event) => savePreferences({ ...preferences, dark: event.target.checked }));
document.querySelectorAll("[data-size]").forEach((node) => node.addEventListener("click", () => savePreferences({ ...preferences, size: node.dataset.size })));
get("erase").addEventListener("click", () => openDialog(account ? "پاک کردن داده‌های حساب" : "پاک کردن داده‌های مرورگر",
  [el("p", account ? "همهٔ درخواست‌ها و مخاطبین حساب شما حذف می‌شوند. ادامه می‌دهید؟" : "همهٔ درخواست‌ها و مخاطبین ذخیره‌شدهٔ گلدپیامک در این مرورگر حذف می‌شوند. ادامه می‌دهید؟")],
  [closeButton("انصراف"), button("پاک شود", "text danger", () => {
    if (!updateEntries([]) || !saveContacts([])) return;
    draft = null;
    dialog.close();
    notify(account ? "در حال پاک کردن داده‌های حساب." : "درخواست‌ها و مخاطبین این مرورگر پاک شدند.");
  })]));
document.querySelectorAll("[data-period]").forEach((node) => node.addEventListener("click", () => changePeriod(node.dataset.period)));
document.querySelectorAll("[data-report]").forEach((node) => node.addEventListener("click", () => {
  reportMode = node.dataset.report;
  setPressed("[data-report]", "report", reportMode);
  renderReport();
}));
for (const id of ["date-from", "date-to"]) {
  const field = get(id);
  field.addEventListener("input", () => {
    setPressed("[data-period]", "period", "");
    renderReport();
  });
  field.addEventListener("blur", () => {
    const normalized = normalizeDate(field.value);
    if (normalized) field.value = localDigits(normalized);
  });
}
get("export").addEventListener("click", printReport);

window.addEventListener("storage", (event) => {
  if (account) return;
  if (event.key === keys.entries) entries = loadEntries(read(keys.entries, []));
  else if (event.key === keys.contacts) contacts = read(keys.contacts, []);
  else if (event.key === keys.preferences) {
    preferences = { dark: false, size: "normal", names: [], ...read(keys.preferences, {}) };
    applyPreferences();
  }
  if (["transfer", "gold", "detail", "contacts", "report"].includes(route.page)) render();
});

changePeriod(period);
applyPreferences();
render();

if(native.available)window.dispatchEvent(new Event("gp-native-ready"));
