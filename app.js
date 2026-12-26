const STORAGE_KEY = "okaikei-v1";
const KITCHEN_SOUND_KEY = "okaikei-kitchen-sound";
const PAYMENTS = [
  { id: "cash", label: "現金", hint: "おつりを計算します", cash: true },
  { id: "ic", label: "交通系IC", hint: "Suica / PASMO など" },
  { id: "qr", label: "QRコード", hint: "PayPay / d払い / 楽天ペイ など" },
  { id: "credit", label: "クレジット", hint: "カード / タッチ決済" },
  { id: "emoney", label: "電子マネー", hint: "iD / QUICPay" },
  { id: "voucher", label: "商品券", hint: "金券・食事券" },
];

const NOODLE_NAME = /うどん|そば|蕎麦|ラーメン|麺|パスタ|焼きそば|焼そば/;

const defaultMenuMaster = () => [
  { id: "m1", name: "からあげ定食", price: 850, defaultStock: 12, lowAt: 5, allowLarge: true, largeKind: "rice" },
  { id: "m2", name: "しょうが焼き定食", price: 900, defaultStock: 8, lowAt: 5, allowLarge: true, largeKind: "rice" },
  { id: "m3", name: "さば塩焼き定食", price: 880, defaultStock: 4, lowAt: 5, allowLarge: true, largeKind: "rice" },
  { id: "m4", name: "カレーライス", price: 750, defaultStock: 10, lowAt: 5, allowLarge: true, largeKind: "rice" },
  { id: "m5", name: "かけうどん", price: 550, defaultStock: 15, lowAt: 5, allowLarge: true, largeKind: "noodle" },
  { id: "m6", name: "おにぎり", price: 180, defaultStock: 2, lowAt: 5, allowLarge: false, largeKind: "none" },
  { id: "m7", name: "コーラ", price: 200, defaultStock: 20, lowAt: 5, allowLarge: false, largeKind: "none" },
  { id: "m8", name: "お茶", price: 150, defaultStock: 30, lowAt: 5, allowLarge: false, largeKind: "none" },
];

const defaultState = () => {
  const menuMaster = defaultMenuMaster().map(normalizeMenu);
  const date = todayKey();
  return {
  largePrice: 100,
  noodleLargePrice: 100,
  menuMaster,
  dailyMenus: {
    [date]: createBoardFromMasters(menuMaster, date, { publish: true }),
  },
  cartDate: date,
  orders: [],
  cart: [],
  orderNumberMin: 1,
  orderNumberMax: 200,
  orderNumberMode: "cycle",
  orderNumberCursor: null,
};
};

let dayChangeNotice = null;
let orderTabNotice = null;
let orderTabNoticeTimer = null;
let dailyBoardNoticeTimer = null;

const yen = (n) => `¥${Number(n).toLocaleString("ja-JP")}`;
const todayKey = (d = new Date()) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};
const monthKey = (d = new Date()) => todayKey(d).slice(0, 7);

let state = loadState();
finalizeMenuState();
saveState();
let checkout = { method: "", cashInput: "" };
let kitchenFilter = "pending";
let kitchenPollId = null;
let kitchenUndo = null;
let kitchenNoticeTimer = null;
let salesPeriod = "day";
let menuSearchQuery = "";
let masterSearchQuery = "";
let masterListNoticeTimer = null;
let kitchenSoundSeeded = false;
let kitchenSeenOrderIds = new Set();
let kitchenSeenDate = todayKey();
let kitchenAudioCtx = null;
let kitchenSoundCollapseTimer = null;

function clamp01(n, fallback = 0.75) {
  const value = Number(n);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

const KITCHEN_SOUND_PRESETS = [
  { id: "chime", label: "チャイム" },
  { id: "bell", label: "ベル" },
  { id: "ping", label: "ピン" },
  { id: "double", label: "2回ベル" },
  { id: "retro", label: "レトロ" },
];

function normalizeKitchenSoundPreset(id) {
  return KITCHEN_SOUND_PRESETS.some((preset) => preset.id === id) ? id : "chime";
}

function loadKitchenSoundSettings() {
  try {
    const raw = localStorage.getItem(KITCHEN_SOUND_KEY);
    if (!raw) return { enabled: true, volume: 0.75, preset: "chime", panelOpen: false };
    const parsed = JSON.parse(raw);
    return {
      enabled: parsed.enabled !== false,
      volume: clamp01(parsed.volume, 0.75),
      preset: normalizeKitchenSoundPreset(parsed.preset),
      panelOpen: parsed.panelOpen === true,
    };
  } catch {
    return { enabled: true, volume: 0.75, preset: "chime", panelOpen: false };
  }
}

let kitchenSound = loadKitchenSoundSettings();

function saveKitchenSoundSettings() {
  localStorage.setItem(KITCHEN_SOUND_KEY, JSON.stringify(kitchenSound));
}

function isKitchenViewActive() {
  const view = document.getElementById("view-kitchen");
  return Boolean(view && view.classList.contains("is-active"));
}

function getKitchenAudioContext() {
  if (!kitchenAudioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    kitchenAudioCtx = new Ctx();
  }
  return kitchenAudioCtx;
}

async function unlockKitchenAudio() {
  const ctx = getKitchenAudioContext();
  if (!ctx) return false;
  if (ctx.state === "suspended") {
    try {
      await ctx.resume();
    } catch {
      return false;
    }
  }
  return ctx.state === "running";
}

function kitchenTone(ctx, { freq, type = "sine", at, duration = 0.28, peak }) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const level = Math.max(peak, 0.0001);
  osc.type = type;
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.0001, at);
  gain.gain.exponentialRampToValueAtTime(level, at + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(at);
  osc.stop(at + duration + 0.05);
}

function playKitchenPreset(ctx, presetId, peak, start) {
  const id = normalizeKitchenSoundPreset(presetId);
  if (id === "bell") {
    kitchenTone(ctx, { freq: 698, type: "sine", at: start, duration: 0.62, peak: peak * 1.05 });
    return;
  }
  if (id === "ping") {
    kitchenTone(ctx, { freq: 1244, type: "sine", at: start, duration: 0.12, peak });
    return;
  }
  if (id === "double") {
    kitchenTone(ctx, { freq: 880, type: "triangle", at: start, duration: 0.22, peak });
    kitchenTone(ctx, { freq: 988, type: "triangle", at: start + 0.26, duration: 0.28, peak });
    return;
  }
  if (id === "retro") {
    [523, 659, 784, 1046].forEach((freq, index) => {
      kitchenTone(ctx, {
        freq,
        type: "square",
        at: start + index * 0.09,
        duration: 0.11,
        peak: peak * 0.65,
      });
    });
    return;
  }
  [784, 1046, 1318].forEach((freq, index) => {
    kitchenTone(ctx, {
      freq,
      type: "triangle",
      at: start + index * 0.14,
      duration: 0.28,
      peak,
    });
  });
}

function playKitchenChime() {
  if (!kitchenSound.enabled) return false;
  const ctx = getKitchenAudioContext();
  if (!ctx || ctx.state !== "running") return false;
  const peak = kitchenSound.volume * 0.38;
  playKitchenPreset(ctx, kitchenSound.preset, peak, ctx.currentTime);
  return true;
}

function resetKitchenOrderWatchIfDayChanged() {
  const key = todayKey();
  if (key === kitchenSeenDate) return;
  kitchenSeenDate = key;
  kitchenSeenOrderIds = new Set();
  kitchenSoundSeeded = false;
}

function collectNewKitchenOrderIds() {
  resetKitchenOrderWatchIfDayChanged();
  const currentIds = todayOrders().map((order) => order.id);
  if (!kitchenSoundSeeded) {
    kitchenSeenOrderIds = new Set(currentIds);
    kitchenSoundSeeded = true;
    return [];
  }
  const fresh = currentIds.filter((id) => !kitchenSeenOrderIds.has(id));
  fresh.forEach((id) => kitchenSeenOrderIds.add(id));
  return fresh;
}

function processKitchenOrderAlerts() {
  if (!isKitchenViewActive()) return;
  const freshIds = collectNewKitchenOrderIds();
  if (!freshIds.length) return;
  const played = playKitchenChime();
  const orders = todayOrders().filter((order) => freshIds.includes(order.id));
  const numbers = orders.map((order) => order.number).sort((a, b) => a - b);
  const numberLabel = numbers.length === 1
    ? `受注番号 ${numbers[0]}`
    : `受注番号 ${numbers.join("・")}`;
  const soundHint = played ? "" : kitchenSound.enabled
    ? "（音が鳴らないときは「試聴」を一度押してください）"
    : "";
  showKitchenNotice(`新しい注文です（${numberLabel}）${soundHint}`);
}

function kitchenSoundPresetLabel() {
  return KITCHEN_SOUND_PRESETS.find((preset) => preset.id === kitchenSound.preset)?.label || "チャイム";
}

function setKitchenSoundPanelOpen(open) {
  kitchenSound.panelOpen = open;
  if (!open && kitchenSoundCollapseTimer) {
    window.clearTimeout(kitchenSoundCollapseTimer);
    kitchenSoundCollapseTimer = null;
  }
  saveKitchenSoundSettings();
  syncKitchenSoundPanelUi();
}

function scheduleKitchenSoundPanelCollapse(delayMs = 500) {
  if (kitchenSoundCollapseTimer) window.clearTimeout(kitchenSoundCollapseTimer);
  kitchenSoundCollapseTimer = window.setTimeout(() => {
    kitchenSoundCollapseTimer = null;
    setKitchenSoundPanelOpen(false);
  }, delayMs);
}

function syncKitchenSoundPanelUi() {
  const panel = document.getElementById("kitchenSoundPanel");
  const toggle = document.getElementById("kitchenSoundToggleBtn");
  const label = document.getElementById("kitchenSoundCompactLabel");
  const hint = document.getElementById("kitchenSoundToggleHint");
  const open = Boolean(kitchenSound.panelOpen);
  if (panel) panel.hidden = !open;
  if (toggle) toggle.setAttribute("aria-expanded", open ? "true" : "false");
  if (label) {
    label.textContent = kitchenSound.enabled
      ? `新規受注の音：ON（${kitchenSoundPresetLabel()}・${Math.round(kitchenSound.volume * 100)}%）`
      : "新規受注の音：OFF";
  }
  if (hint) hint.textContent = open ? "閉じる" : "開く";
}

function syncKitchenSoundUi() {
  const enabled = document.getElementById("kitchenSoundEnabled");
  const volume = document.getElementById("kitchenSoundVolume");
  const volumeLabel = document.getElementById("kitchenSoundVolumeLabel");
  if (enabled) enabled.checked = kitchenSound.enabled;
  if (volume) volume.value = String(Math.round(kitchenSound.volume * 100));
  if (volumeLabel) volumeLabel.textContent = `${Math.round(kitchenSound.volume * 100)}%`;
  document.querySelectorAll("[data-kitchen-sound-kind]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.kitchenSoundKind === kitchenSound.preset);
  });
  syncKitchenSoundPanelUi();
}

function normalizeMenu(menu) {
  const defaultStock = Number.isFinite(Number(menu.defaultStock))
    ? Number(menu.defaultStock)
    : (Number.isFinite(Number(menu.stock)) ? Number(menu.stock) : 10);
  let base;
  if (menu.largeKind === "rice" || menu.largeKind === "noodle" || menu.largeKind === "none") {
    base = { ...menu, allowLarge: menu.largeKind !== "none" };
  } else if (NOODLE_NAME.test(menu.name || "")) {
    base = { ...menu, allowLarge: true, largeKind: "noodle" };
  } else if (menu.allowLarge) {
    base = { ...menu, largeKind: "rice" };
  } else {
    base = { ...menu, allowLarge: false, largeKind: "none" };
  }
  return { ...base, defaultStock };
}

function normalizeOrder(order) {
  if (!order || !Array.isArray(order.items)) return order;
  return {
    ...order,
    items: order.items.map((item, index) => ({
      ...item,
      lineId: item.lineId || `${order.id}-${index}`,
      served: Boolean(item.served),
    })),
  };
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const legacyMenus = Array.isArray(parsed.menuMaster)
      ? parsed.menuMaster
      : (Array.isArray(parsed.menus) ? parsed.menus : defaultMenuMaster());
    const menuMaster = legacyMenus.map(normalizeMenu);
    const orders = (Array.isArray(parsed.orders) ? parsed.orders : []).map(normalizeOrder);
    const base = defaultState();
    const dailyMenus = parsed.dailyMenus && typeof parsed.dailyMenus === "object" && Object.keys(parsed.dailyMenus).length
      ? parsed.dailyMenus
      : { [todayKey()]: createBoardFromMasters(menuMaster, todayKey(), { publish: true }) };
    return {
      ...base,
      ...parsed,
      noodleLargePrice: Number.isFinite(parsed.noodleLargePrice) ? parsed.noodleLargePrice : 100,
      cart: Array.isArray(parsed.cart) ? parsed.cart : [],
      menuMaster,
      dailyMenus,
      cartDate: typeof parsed.cartDate === "string" ? parsed.cartDate : todayKey(),
      orders,
      orderNumberMin: Number.isFinite(Number(parsed.orderNumberMin))
        ? Math.max(1, Math.floor(Number(parsed.orderNumberMin)))
        : 1,
      orderNumberMax: parsed.orderNumberMax === undefined || parsed.orderNumberMax === null
        ? 0
        : Math.max(0, Math.floor(Number(parsed.orderNumberMax) || 0)),
      orderNumberMode: parsed.orderNumberMode === "cycle" ? "cycle" : "daily",
      orderNumberCursor: Number.isFinite(Number(parsed.orderNumberCursor))
        ? Number(parsed.orderNumberCursor)
        : null,
    };
  } catch {
    return defaultState();
  }
}

function saveState() {
  const payload = { ...state };
  delete payload.menus;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

function yesterdayKey(d = new Date()) {
  const copy = new Date(d);
  copy.setDate(copy.getDate() - 1);
  return todayKey(copy);
}

function normalizeDailyItem(item, master) {
  const base = master || menuById(item.menuId);
  const largeKind = item.largeKind || largeKindOf(base) || "none";
  return {
    menuId: item.menuId,
    name: item.name || base?.name || "品目",
    price: Number.isFinite(Number(item.price)) ? Number(item.price) : (base?.price || 0),
    stock: Math.max(0, Math.floor(Number(item.stock) || 0)),
    lowAt: Math.max(0, Math.floor(Number(item.lowAt) || 5)),
    largeKind,
    sortOrder: Number.isFinite(Number(item.sortOrder)) ? Number(item.sortOrder) : 0,
    visible: item.visible !== false,
  };
}

function createBoardFromMasters(masters, date, { publish = false } = {}) {
  return {
    date,
    publishedAt: publish ? new Date().toISOString() : null,
    items: masters.map((menu, index) => normalizeDailyItem({
      menuId: menu.id,
      name: menu.name,
      price: menu.price,
      stock: Number.isFinite(menu.defaultStock) ? menu.defaultStock : (menu.stock ?? 10),
      lowAt: menu.lowAt,
      largeKind: largeKindOf(menu),
      sortOrder: index,
      visible: true,
    }, menu)),
  };
}

function cloneBoardItems(items) {
  return items.map((item, index) => normalizeDailyItem({
    ...item,
    sortOrder: index,
  }, menuById(item.menuId)));
}

function ensureTodayBoard() {
  const key = todayKey();
  if (!state.dailyMenus[key]) {
    const yKey = yesterdayKey();
    if (state.dailyMenus[yKey]?.items?.length) {
      state.dailyMenus[key] = {
        date: key,
        publishedAt: null,
        items: cloneBoardItems(state.dailyMenus[yKey].items),
      };
    } else {
      state.dailyMenus[key] = createBoardFromMasters(state.menuMaster, key, { publish: false });
    }
  }
  return state.dailyMenus[key];
}

function todayBoard() {
  return ensureTodayBoard();
}

function finalizeMenuState() {
  if (!Array.isArray(state.menuMaster) || state.menuMaster.length === 0) {
    if (Array.isArray(state.menus) && state.menus.length) {
      state.menuMaster = state.menus.map(normalizeMenu);
    } else if (!Array.isArray(state.menuMaster)) {
      state.menuMaster = defaultMenuMaster().map(normalizeMenu);
    }
  }
  if (!state.dailyMenus || typeof state.dailyMenus !== "object") {
    state.dailyMenus = {};
  }
  if (Object.keys(state.dailyMenus).length === 0 && state.menuMaster.length) {
    state.dailyMenus[todayKey()] = createBoardFromMasters(state.menuMaster, todayKey(), { publish: true });
  }
  ensureTodayBoard();
  reconcileDayChange();
}

function reconcileDayChange() {
  const key = todayKey();
  ensureTodayBoard();
  if (state.cartDate !== key) {
    if (state.cart.length) {
      state.cart = [];
      dayChangeNotice = "日付が変わったため、注文内容をリセットしました";
    }
    state.cartDate = key;
  }
  state.cart = state.cart.filter((line) => {
    const daily = dailyItemByMenuId(line.menuId);
    return daily && daily.visible;
  });
}

function menuById(id) {
  if (!id) return undefined;
  if (Array.isArray(state.menuMaster)) {
    const found = state.menuMaster.find((item) => item.id === id);
    if (found) return found;
  }
  if (Array.isArray(state.menus)) {
    return state.menus.find((item) => item.id === id);
  }
  return undefined;
}

function beginMasterEdit(menuId) {
  const menu = menuById(menuId);
  if (!menu) return;
  document.getElementById("editId").value = menu.id;
  document.getElementById("itemName").value = menu.name;
  document.getElementById("itemPrice").value = menu.price;
  document.getElementById("itemStock").value = menu.defaultStock ?? 10;
  document.getElementById("itemLow").value = menu.lowAt;
  document.getElementById("itemLargeKind").value = largeKindOf(menu);
  document.getElementById("saveMenuBtn").textContent = "変更を保存";
  document.getElementById("cancelEditBtn").hidden = false;
  switchView("menu");
  const form = document.getElementById("menuForm");
  window.requestAnimationFrame(() => {
    form?.scrollIntoView({ behavior: "smooth", block: "start" });
    form?.classList.add("is-edit-focus");
    window.setTimeout(() => form?.classList.remove("is-edit-focus"), 2200);
    document.getElementById("itemName")?.focus({ preventScroll: true });
  });
}

function dailyItemByMenuId(menuId) {
  const board = todayBoard();
  return board.items.find((item) => item.menuId === menuId);
}

function saleMenuById(menuId) {
  const master = menuById(menuId);
  const daily = dailyItemByMenuId(menuId);
  if (!master || !daily || !daily.visible) return null;
  return normalizeMenu({
    ...master,
    name: daily.name,
    price: daily.price,
    stock: daily.stock,
    lowAt: daily.lowAt,
    largeKind: daily.largeKind,
  });
}

function visibleDailyItems() {
  return todayBoard().items
    .filter((item) => item.visible)
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "ja"));
}

function isTodayMenuPublished() {
  return Boolean(todayBoard().publishedAt);
}

function publishTodayMenu() {
  const visibleCount = visibleDailyItems().length;
  if (visibleCount === 0) {
    alert("表示する品がありません。今日の献立を設定してから公開してください。");
    return;
  }
  const board = todayBoard();
  board.publishedAt = new Date().toISOString();
  saveState();
  renderManage();
  goToOrderTab(`今日のメニューを公開しました。受付に ${visibleCount}品 表示されています`);
}

function setOrderTabNotice(message) {
  orderTabNotice = message;
  if (orderTabNoticeTimer) window.clearTimeout(orderTabNoticeTimer);
  orderTabNoticeTimer = window.setTimeout(() => {
    orderTabNotice = null;
    orderTabNoticeTimer = null;
    renderTodayMenuBanner();
  }, 5000);
}

function goToOrderTab(message) {
  if (message) setOrderTabNotice(message);
  switchView("order");
  renderTodayMenuBanner();
  renderMenuGrid();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      const banner = document.getElementById("todayMenuBanner");
      const grid = document.getElementById("menuGrid");
      if (banner) {
        banner.classList.remove("is-just-published");
        void banner.offsetWidth;
        banner.classList.add("is-just-published");
        banner.scrollIntoView({ behavior: "smooth", block: "start" });
        window.setTimeout(() => banner.classList.remove("is-just-published"), 2800);
      } else if (grid) {
        grid.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });
}

function addMasterToTodayBoard(master, stock) {
  const board = todayBoard();
  const existing = dailyItemByMenuId(master.id);
  if (existing) {
    existing.visible = true;
    return false;
  }
  board.items.push(normalizeDailyItem({
    menuId: master.id,
    name: master.name,
    price: master.price,
    stock,
    lowAt: master.lowAt,
    largeKind: largeKindOf(master),
    sortOrder: board.items.length,
    visible: true,
  }, master));
  return true;
}

function showDailyBoardNotice(message) {
  const notice = document.getElementById("dailyBoardNotice");
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = false;
  if (dailyBoardNoticeTimer) window.clearTimeout(dailyBoardNoticeTimer);
  dailyBoardNoticeTimer = window.setTimeout(() => {
    notice.hidden = true;
    dailyBoardNoticeTimer = null;
  }, 4500);
}

function pulseDailyBoardPanel() {
  const panel = document.querySelector(".daily-board-panel");
  if (!panel) return;
  panel.classList.remove("is-just-added");
  void panel.offsetWidth;
  panel.classList.add("is-just-added");
  window.setTimeout(() => panel.classList.remove("is-just-added"), 2600);
}

function focusDailyBoardPanel(message) {
  switchView("menu");
  renderDailyBoard();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      const panel = document.querySelector(".daily-board-panel");
      if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
      pulseDailyBoardPanel();
      if (message) showDailyBoardNotice(message);
    });
  });
}

function focusDailyBoardItem(menuId, message) {
  switchView("menu");
  renderDailyBoard();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      const panel = document.querySelector(".daily-board-panel");
      const row = document.querySelector(`[data-daily-id="${menuId}"]`);
      if (panel) panel.scrollIntoView({ behavior: "smooth", block: "start" });
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.remove("is-just-added");
        void row.offsetWidth;
        row.classList.add("is-just-added");
        window.setTimeout(() => row.classList.remove("is-just-added"), 2600);
      } else {
        pulseDailyBoardPanel();
      }
      if (message) showDailyBoardNotice(message);
    });
  });
}

function moveDailyItem(menuId, delta) {
  const board = todayBoard();
  const items = board.items.sort((a, b) => a.sortOrder - b.sortOrder);
  const index = items.findIndex((item) => item.menuId === menuId);
  const target = index + delta;
  if (index < 0 || target < 0 || target >= items.length) return;
  const [row] = items.splice(index, 1);
  items.splice(target, 0, row);
  items.forEach((item, i) => { item.sortOrder = i; });
  board.items = items;
  board.publishedAt = null;
  saveState();
  renderDailyBoard();
  renderMenuGrid();
}

function formatBoardDateLabel(key) {
  const [y, m, d] = key.split("-");
  return `${Number(m)}月${Number(d)}日`;
}

function renderTodayMenuBanner() {
  const el = document.getElementById("todayMenuBanner");
  if (!el) return;
  const board = todayBoard();
  const visibleCount = visibleDailyItems().length;
  const published = isTodayMenuPublished();
  const extra = dayChangeNotice ? `<span class="today-menu-extra">${escapeHtml(dayChangeNotice)}</span>` : "";
  const orderFlash = orderTabNotice
    ? `<span class="today-menu-flash">${escapeHtml(orderTabNotice)}</span>`
    : "";

  if (visibleCount === 0) {
    el.hidden = false;
    el.className = "today-menu-banner is-warn is-actionable";
    el.innerHTML = `
      ${orderFlash}
      <span><strong>${formatBoardDateLabel(board.date)}</strong> ／ 献立が未設定です</span>
      ${extra}
      <span class="today-menu-hint">タップして「献立」で設定</span>
    `;
    if (dayChangeNotice) dayChangeNotice = null;
    return;
  }

  el.hidden = false;
  el.className = published
    ? "today-menu-banner is-ok"
    : "today-menu-banner is-warn is-actionable";
  const pubText = published ? "公開済み" : "未公開";
  const hint = published
    ? ""
    : `<span class="today-menu-hint">タップして「献立」で確認・公開</span>`;
  el.innerHTML = `
    ${orderFlash}
    <span><strong>${formatBoardDateLabel(board.date)}の献立</strong> ／ ${visibleCount}品 ／ ${pubText}</span>
    ${extra}
    ${hint}
  `;
  if (dayChangeNotice) dayChangeNotice = null;
}

function openDailyTabFromBanner() {
  switchView("menu");
  renderDailyBoard();
  window.requestAnimationFrame(() => {
    document.querySelector(".daily-board-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}

function renderDailyBoard() {
  const status = document.getElementById("dailyBoardStatus");
  const list = document.getElementById("dailyBoardList");
  if (!status || !list) return;
  const board = todayBoard();
  const pub = board.publishedAt;
  const pubLabel = pub ? (() => {
    const d = new Date(pub);
    return Number.isNaN(d.getTime()) ? "公開済み" : `公開済み ${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`;
  })() : "";
  status.textContent = pub
    ? `${formatBoardDateLabel(board.date)}・${pubLabel}`
    : `${formatBoardDateLabel(board.date)}・未公開です。並びと在庫を確認して「公開」を押してください`;
  const rows = [...board.items].sort((a, b) => a.sortOrder - b.sortOrder);
  list.innerHTML = rows.length ? rows.map((item) => `
    <div class="daily-board-item ${item.visible ? "" : "is-hidden-item"}" data-daily-id="${item.menuId}">
      <div class="daily-board-main">
        <label class="daily-visible-toggle">
          <input type="checkbox" data-daily-visible="${item.menuId}" ${item.visible ? "checked" : ""} />
          <strong>${escapeHtml(item.name)}</strong>
        </label>
        <div class="daily-board-fields">
          <label>価格<input type="number" min="0" step="10" data-daily-price="${item.menuId}" value="${item.price}" /></label>
          <label>在庫<input type="number" min="0" step="1" data-daily-stock="${item.menuId}" value="${item.stock}" /></label>
        </div>
      </div>
      <div class="daily-board-actions">
        <button type="button" class="secondary-btn" data-daily-up="${item.menuId}">↑</button>
        <button type="button" class="secondary-btn" data-daily-down="${item.menuId}">↓</button>
        <div class="daily-stock-stepper" aria-label="在庫の増減">
          <button type="button" class="secondary-btn daily-stock-btn" data-daily-stock="${item.menuId}" data-amount="-5">−5</button>
          <button type="button" class="secondary-btn daily-stock-btn" data-daily-stock="${item.menuId}" data-amount="-1">−1</button>
          <button type="button" class="secondary-btn daily-stock-btn" data-daily-stock="${item.menuId}" data-amount="1">+1</button>
          <button type="button" class="secondary-btn daily-stock-btn" data-daily-stock="${item.menuId}" data-amount="5">+5</button>
        </div>
        <button type="button" class="danger-btn" data-daily-remove="${item.menuId}">今日は出さない</button>
      </div>
    </div>
  `).join("") : `<p class="empty">今日の献立が空です。下の品目マスタ一覧で「今日に載せる」を押して追加してください。</p>`;
}

function cartCount(menuId) {
  return state.cart
    .filter((line) => line.menuId === menuId)
    .reduce((sum, line) => sum + line.qty, 0);
}

function largeKindOf(menu) {
  return menu && menu.largeKind ? menu.largeKind : "none";
}

function largeExtra(menu) {
  const kind = largeKindOf(menu);
  if (kind === "noodle") return state.noodleLargePrice;
  if (kind === "rice") return state.largePrice;
  return 0;
}

function largeLabel(menu) {
  return largeKindOf(menu) === "noodle" ? "麺大盛り" : "ごはん大盛り";
}

function lineUnit(line) {
  const menu = saleMenuById(line.menuId);
  if (!menu) return 0;
  return menu.price + (line.large ? largeExtra(menu) : 0);
}

function cartTotal() {
  return state.cart.reduce((sum, line) => sum + lineUnit(line) * line.qty, 0);
}

function todayOrders() {
  const key = todayKey();
  return state.orders.filter((order) => order.date === key && !order.cancelled);
}

function orderNumberSettings() {
  const min = Math.max(1, Math.floor(Number(state.orderNumberMin) || 1));
  let max = Math.floor(Number(state.orderNumberMax) || 0);
  if (max > 0 && max < min) max = min;
  const mode = state.orderNumberMode === "cycle" ? "cycle" : "daily";
  return { min, max, mode };
}

function wrapOrderNumber(value, min, max) {
  if (max <= 0) return Math.max(min, value);
  if (value > max) return min;
  return value;
}

function nextOrderNumber() {
  const { min, max, mode } = orderNumberSettings();

  if (mode === "cycle") {
    let cursor = Number(state.orderNumberCursor);
    if (!Number.isFinite(cursor)) {
      const nums = state.orders.filter((order) => !order.cancelled).map((order) => order.number);
      cursor = nums.length ? Math.max(...nums) : min - 1;
    }
    let next = cursor + 1;
    if (max > 0) {
      if (next > max || next < min) next = min;
    } else {
      next = Math.max(min, next);
    }
    state.orderNumberCursor = next;
    return next;
  }

  const nums = todayOrders().map((order) => order.number);
  const next = nums.length ? Math.max(...nums) + 1 : min;
  return wrapOrderNumber(next, min, max);
}

function applyOrderNumberSettingsFromUi() {
  const minEl = document.getElementById("orderNumberMin");
  const maxEl = document.getElementById("orderNumberMax");
  const modeEl = document.getElementById("orderNumberMode");
  if (!minEl || !maxEl || !modeEl) return;
  state.orderNumberMin = Math.max(1, Math.floor(Number(minEl.value) || 1));
  state.orderNumberMax = Math.max(0, Math.floor(Number(maxEl.value) || 0));
  state.orderNumberMode = modeEl.value === "cycle" ? "cycle" : "daily";
  saveState();
  renderOrderNumberSettings();
}

function renderOrderNumberSettings() {
  const modeEl = document.getElementById("orderNumberMode");
  const minEl = document.getElementById("orderNumberMin");
  const maxEl = document.getElementById("orderNumberMax");
  const hintEl = document.getElementById("orderNumberHint");
  const { min, max, mode } = orderNumberSettings();
  if (modeEl) modeEl.value = mode;
  if (minEl) minEl.value = String(min);
  if (maxEl) maxEl.value = String(max > 0 ? max : 0);
  if (hintEl) {
    const { min: mi, max: ma, mode: mo } = orderNumberSettings();
    const rangeText = ma > 0 ? `${mi}～${ma}番` : `${mi}番から上限なし`;
    if (mo === "cycle") {
      const cur = Number.isFinite(Number(state.orderNumberCursor)) ? state.orderNumberCursor : null;
      hintEl.textContent = cur != null
        ? `現在の方式：${rangeText}を回し続けます。直前に出した番号は ${cur} です。`
        : `現在の方式：${rangeText}を回し続けます（日付が変わっても${mi}からやり直しにはなりません）。`;
    } else {
      hintEl.textContent = `現在の方式：毎日${mi}番から。${ma > 0 ? `1日のうちに${ma}番を超えたら${mi}番に戻ります。` : "上限はありません。"}`;
    }
  }
}

function stockClass(menu) {
  if (menu.stock <= 0) return "is-out";
  if (menu.stock <= Math.min(2, menu.lowAt)) return "is-critical";
  if (menu.stock <= menu.lowAt) return "is-low";
  return "";
}

function stockDisplayHtml(menu, remain) {
  if (remain <= 0) {
    return `<span class="stock"><strong class="stock-qty is-soldout">売り切れ</strong></span>`;
  }
  const level = stockClass({ ...menu, stock: remain });
  if (level === "is-critical") {
    return `<span class="stock"><span class="stock-alert">まもなく品切れ</span><strong class="stock-qty">残り${remain}個</strong></span>`;
  }
  if (level === "is-low") {
    return `<span class="stock"><span class="stock-alert">残りわずか</span><strong class="stock-qty">残り${remain}個</strong></span>`;
  }
  return `<span class="stock">残り${remain}個</span>`;
}

function viewTitle(name) {
  const map = { order: "受付", kitchen: "厨房", sales: "売上", menu: "献立" };
  return map[name] ? `おかいけい ${map[name]}` : "おかいけい";
}

function switchView(name) {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.classList.toggle("is-active", tab.dataset.view === name);
  });
  document.querySelectorAll(".view").forEach((view) => {
    view.classList.toggle("is-active", view.id === `view-${name}`);
  });
  document.title = viewTitle(name);
  if (name === "kitchen") {
    reloadStateFromStorage();
    syncKitchenSoundUi();
    renderKitchen();
    startKitchenPolling();
  } else {
    stopKitchenPolling();
  }
  if (name === "sales") renderSalesChart();
  if (name === "menu") renderDailyBoard();
}

function reloadStateFromStorage() {
  state = loadState();
  finalizeMenuState();
}

function startKitchenPolling() {
  stopKitchenPolling();
  kitchenPollId = window.setInterval(() => {
    reloadStateFromStorage();
    renderKitchen();
  }, 3000);
}

function stopKitchenPolling() {
  if (kitchenPollId) {
    window.clearInterval(kitchenPollId);
    kitchenPollId = null;
  }
}

function renderToday() {
  const now = new Date();
  document.getElementById("todayLabel").textContent =
    `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
}

function menuMatchesSearch(menu) {
  const q = menuSearchQuery.trim().toLowerCase();
  if (!q) return true;
  return (menu.name || "").toLowerCase().includes(q);
}

function setCartSheetOpen(open) {
  const pane = document.getElementById("ticketPane");
  const btn = document.getElementById("cartToggleBtn");
  const backdrop = document.getElementById("cartSheetBackdrop");
  if (!pane) return;

  if (!isMobileOrderLayout()) {
    pane.classList.remove("is-sheet-open");
    pane.classList.remove("is-compact");
    if (backdrop) {
      backdrop.hidden = true;
      backdrop.setAttribute("aria-hidden", "true");
    }
    if (btn) btn.setAttribute("aria-expanded", "false");
    return;
  }

  pane.classList.toggle("is-sheet-open", open);
  pane.classList.toggle("is-compact", !open);
  if (backdrop) {
    backdrop.hidden = !open;
    backdrop.setAttribute("aria-hidden", open ? "false" : "true");
  }
  if (btn) {
    btn.setAttribute("aria-expanded", open ? "true" : "false");
    btn.textContent = open ? "閉じる" : "詳細";
  }
}

function isMobileOrderLayout() {
  return window.matchMedia("(max-width: 860px)").matches;
}

function renderMenuGrid() {
  const grid = document.getElementById("menuGrid");
  const empty = document.getElementById("menuSearchEmpty");
  const filtered = visibleDailyItems().filter((item) => menuMatchesSearch({ name: item.name }));
  grid.innerHTML = filtered.map((item) => {
    const menu = saleMenuById(item.menuId);
    if (!menu) return "";
    const remain = Math.max(0, menu.stock - cartCount(menu.id));
    const disabled = remain <= 0;
    return `
      <button type="button" class="menu-card ${stockClass({ ...menu, stock: remain })}" data-add="${menu.id}" ${disabled ? "disabled" : ""}>
        <span class="name">${escapeHtml(menu.name)}</span>
        <span class="price">${yen(menu.price)}</span>
        ${stockDisplayHtml(menu, remain)}
      </button>
    `;
  }).join("");
  if (empty) empty.hidden = filtered.length > 0 || !menuSearchQuery.trim();
}

function renderCart() {
  const list = document.getElementById("cartList");
  const empty = document.getElementById("cartEmpty");
  const submit = document.getElementById("submitOrderBtn");
  empty.hidden = state.cart.length > 0;
  submit.disabled = state.cart.length === 0;
  document.getElementById("cartTotal").textContent = yen(cartTotal());

  const pane = document.getElementById("ticketPane");
  if (pane) pane.classList.toggle("is-empty-mobile", state.cart.length === 0);

  const summary = document.getElementById("cartCompactSummary");
  const itemCount = state.cart.reduce((sum, line) => sum + line.qty, 0);
  const dockMeta = document.getElementById("cartDockMeta");
  if (dockMeta) {
    dockMeta.textContent = itemCount > 0 ? `${itemCount}品を選択中` : "";
  }

  if (summary) {
    if (!state.cart.length) {
      summary.textContent = "";
    } else {
      const names = state.cart.map((line) => saleMenuById(line.menuId)?.name).filter(Boolean);
      const first = names[0] || "注文";
      summary.textContent = names.length > 1 ? `${first} ほか${names.length - 1}品` : first;
    }
  }

  list.innerHTML = state.cart.map((line, index) => {
    const menu = saleMenuById(line.menuId);
    if (!menu) return "";
    return `
      <li class="cart-item">
        <div class="cart-item-head">
          <strong>${escapeHtml(menu.name)}${line.large ? "（大盛り）" : ""}</strong>
          <button type="button" class="danger-btn" data-remove="${index}">消す</button>
        </div>
        <div class="qty-row">
          <button type="button" data-qty="${index}" data-delta="-1">−</button>
          <span>${line.qty}</span>
          <button type="button" data-qty="${index}" data-delta="1">＋</button>
          <span>${yen(lineUnit(line) * line.qty)}</span>
        </div>
        ${largeKindOf(menu) !== "none" ? `
          <label class="large-row">
            <input type="checkbox" data-large="${index}" ${line.large ? "checked" : ""} />
            ${largeLabel(menu)}（+${yen(largeExtra(menu))}）
          </label>
        ` : ""}
      </li>
    `;
  }).join("");
}

function largeKindText(menu) {
  const kind = largeKindOf(menu);
  if (kind === "noodle") return "麺大盛り可";
  if (kind === "rice") return "ごはん大盛り可";
  return "大盛りなし";
}

function masterMatchesSearch(menu) {
  const q = masterSearchQuery.trim().toLowerCase();
  if (!q) return true;
  return (menu.name || "").toLowerCase().includes(q);
}

function showMasterListNotice(message) {
  const notice = document.getElementById("masterListNotice");
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = false;
  if (masterListNoticeTimer) window.clearTimeout(masterListNoticeTimer);
  masterListNoticeTimer = window.setTimeout(() => {
    notice.hidden = true;
    masterListNoticeTimer = null;
  }, 4500);
}

function focusMasterListItem(menuId, message) {
  switchView("menu");
  masterSearchQuery = "";
  const searchInput = document.getElementById("masterSearch");
  if (searchInput) searchInput.value = "";
  renderManage();
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      const panel = document.querySelector(".master-list-panel");
      const row = document.querySelector(`[data-master-id="${menuId}"]`);
      panel?.scrollIntoView({ behavior: "smooth", block: "start" });
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.remove("is-just-added");
        void row.offsetWidth;
        row.classList.add("is-just-added");
        window.setTimeout(() => row.classList.remove("is-just-added"), 2600);
      }
      if (message) showMasterListNotice(message);
    });
  });
}

function renderManage() {
  document.getElementById("largePriceInput").value = state.largePrice;
  document.getElementById("noodleLargePriceInput").value = state.noodleLargePrice;
  renderOrderNumberSettings();
  renderDailyBoard();
  const masters = Array.isArray(state.menuMaster) ? state.menuMaster : [];
  const sorted = [...masters].sort((a, b) => a.name.localeCompare(b.name, "ja"));
  const filtered = sorted.filter((menu) => masterMatchesSearch(menu));
  const list = document.getElementById("manageList");
  const empty = document.getElementById("masterSearchEmpty");
  const meta = document.getElementById("masterListMeta");
  if (meta) {
    const q = masterSearchQuery.trim();
    meta.textContent = q
      ? `全${masters.length}品中 ${filtered.length}品を表示（五十音順）`
      : `全${masters.length}品・五十音順。載せたい品は「今日に載せる」を押してください`;
  }
  if (list) {
    list.innerHTML = filtered.length ? filtered.map((menu) => {
      const daily = dailyItemByMenuId(menu.id);
      const todayBadge = daily?.visible
        ? `<span class="master-today-badge">献立に載せ中</span>`
        : daily
          ? `<span class="master-today-badge is-off">今日は非表示</span>`
          : "";
      return `
    <div class="manage-item" data-master-id="${menu.id}">
      <div class="manage-row">
        <div>
          <strong>${escapeHtml(menu.name)}</strong> ${todayBadge}
          <div class="manage-meta">標準${yen(menu.price)} ／ 在庫の目安${menu.defaultStock ?? 10}個 ／ ${largeKindText(menu)}</div>
        </div>
        <div class="manage-actions">
          <button type="button" class="secondary-btn" data-edit="${menu.id}">編集</button>
          <button type="button" class="danger-btn" data-delete="${menu.id}">削除</button>
          <button type="button" class="secondary-btn" data-add-today="${menu.id}">今日に載せる</button>
        </div>
      </div>
    </div>
  `;
    }).join("") : "";
  }
  if (empty) empty.hidden = filtered.length > 0 || masters.length === 0;
  if (masters.length === 0 && list) list.innerHTML = `<p class="empty">マスタに品目がありません。上のフォームから追加してください。</p>`;
}

function adjustDailyStock(menuId, amount) {
  const item = dailyItemByMenuId(menuId);
  const delta = Math.floor(Number(amount));
  if (!item || !delta) return;
  item.stock = Math.max(0, item.stock + delta);
  todayBoard().publishedAt = null;
  saveState();
  renderMenuGrid();
  renderDailyBoard();
  renderTodayMenuBanner();
}

function applyDailyFieldFromUi(menuId, field, rawValue) {
  const item = dailyItemByMenuId(menuId);
  if (!item) return;
  if (field === "price") item.price = Math.max(0, Number(rawValue) || 0);
  if (field === "stock") item.stock = Math.max(0, Math.floor(Number(rawValue) || 0));
  todayBoard().publishedAt = null;
  saveState();
  renderMenuGrid();
  renderTodayMenuBanner();
}

function salesTotalsMap(period) {
  const map = {};
  state.orders.filter((order) => !order.cancelled).forEach((order) => {
    let key = order.date;
    if (period === "month") key = order.date.slice(0, 7);
    if (period === "year") key = order.date.slice(0, 4);
    map[key] = (map[key] || 0) + order.total;
  });
  return map;
}

function salesAggregated(period) {
  let rows = Object.entries(salesTotalsMap(period)).sort((a, b) => a[0].localeCompare(b[0]));
  if (period === "day" && rows.length > 31) rows = rows.slice(-31);
  if (period === "month" && rows.length > 18) rows = rows.slice(-18);
  return rows;
}

function salesPrevPeriodKey(period, key) {
  if (period === "month") {
    const [y, m] = key.split("-");
    return `${Number(y) - 1}-${m}`;
  }
  if (period === "year") return String(Number(key) - 1);
  return "";
}

function formatSalesLabel(period, key) {
  if (period === "day") {
    const parts = key.split("-");
    return `${Number(parts[1])}/${Number(parts[2])}`;
  }
  if (period === "month") {
    const [y, m] = key.split("-");
    return `${y}年${Number(m)}月`;
  }
  return `${key}年`;
}

function salesPeriodUnit(period) {
  if (period === "day") return "日";
  if (period === "month") return "か月";
  return "年";
}

function renderCompareVerticalChart(period, rows, totalsMap) {
  const max = rows.reduce((peak, [key, value]) => {
    const prev = totalsMap[salesPrevPeriodKey(period, key)] || 0;
    return Math.max(peak, value, prev);
  }, 0) || 1;
  const prevShort = period === "month" ? "前年" : "前年";
  return `
    <div class="chart-legend">
      <span class="legend-current">今年</span>
      <span class="legend-prev">${period === "month" ? "前年同月" : "前年"}</span>
    </div>
    <div class="chart-bars chart-bars-compare" aria-label="前年比較の棒グラフ">
      ${rows.map(([key, value]) => {
        const prev = totalsMap[salesPrevPeriodKey(period, key)] || 0;
        return `
          <div class="chart-bar-group">
            <div class="chart-bar-pair">
              <div class="chart-bar-col chart-bar-col-compare">
                <div class="chart-bar-value">${yen(value)}</div>
                <div class="chart-bar chart-bar-current" style="height:${Math.max(6, Math.round(value / max * 160))}px" title="今年"></div>
                <div class="chart-bar-mini-label">今年</div>
              </div>
              <div class="chart-bar-col chart-bar-col-compare">
                <div class="chart-bar-value">${yen(prev)}</div>
                <div class="chart-bar chart-bar-prev" style="height:${Math.max(6, Math.round(prev / max * 160))}px" title="${prevShort}"></div>
                <div class="chart-bar-mini-label">${prevShort}</div>
              </div>
            </div>
            <div class="chart-bar-label">${escapeHtml(formatSalesLabel(period, key))}</div>
          </div>
        `;
      }).join("")}
    </div>
  `;
}

function renderSalesChart() {
  const panel = document.getElementById("salesChartPanel");
  if (!panel) return;

  const rows = salesAggregated(salesPeriod);
  const titles = {
    day: "日別売上",
    month: "月別売上（前年同月比較）",
    year: "年別売上（前年比較）",
  };
  const total = rows.reduce((sum, row) => sum + row[1], 0);
  const max = rows.reduce((m, row) => Math.max(m, row[1]), 0) || 1;
  const totalsMap = salesTotalsMap(salesPeriod);
  const compareMode = salesPeriod === "month" || salesPeriod === "year";

  document.querySelectorAll(".sales-period").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.salesPeriod === salesPeriod);
  });

  panel.innerHTML = rows.length ? `
    <p>${titles[salesPeriod]}</p>
    <div class="big-number">${yen(total)}</div>
    <p>${rows.length}${salesPeriodUnit(salesPeriod)}分を表示${compareMode ? "（棒は今年と前年を並べて表示）" : ""}</p>
    ${compareMode
      ? renderCompareVerticalChart(salesPeriod, rows, totalsMap)
      : `
    <div class="chart-bars" aria-label="${titles[salesPeriod]}の棒グラフ">
      ${rows.map(([key, value]) => `
        <div class="chart-bar-col">
          <div class="chart-bar-value">${yen(value)}</div>
          <div class="chart-bar" style="height:${Math.max(10, Math.round(value / max * 160))}px"></div>
          <div class="chart-bar-label">${escapeHtml(formatSalesLabel(salesPeriod, key))}</div>
        </div>
      `).join("")}
    </div>
    `}
  ` : `<p class="empty">まだ${titles[salesPeriod]}のデータはありません</p>`;
}

function kitchenItemLabel(item) {
  const large = item.large ? "（大盛り）" : "";
  const qty = item.qty > 1 ? ` ×${item.qty}` : "";
  return `${item.name}${large}${qty}`;
}

function formatOrderTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function orderById(id) {
  return state.orders.find((order) => order.id === id);
}

function orderHasPending(order) {
  return order.items.some((item) => !item.served);
}

function kitchenPendingCount() {
  return todayOrders().reduce((sum, order) => (
    sum + order.items.filter((item) => !item.served).length
  ), 0);
}

function sortedKitchenOrders() {
  return [...todayOrders()].sort((a, b) => {
    const pendingDiff = Number(orderHasPending(b)) - Number(orderHasPending(a));
    if (pendingDiff !== 0) return pendingDiff;
    return a.number - b.number;
  });
}

function updateKitchenBadge() {
  const badge = document.getElementById("kitchenBadge");
  if (!badge) return;
  const count = kitchenPendingCount();
  badge.hidden = count <= 0;
  badge.textContent = String(count);
}

function renderKitchen() {
  const list = document.getElementById("kitchenList");
  const summary = document.getElementById("kitchenSummary");
  if (!list || !summary) return;

  const orders = sortedKitchenOrders();
  const visibleOrders = kitchenFilter === "pending"
    ? orders.filter((order) => orderHasPending(order))
    : orders;
  const pending = kitchenPendingCount();

  summary.textContent = pending
    ? `未提供の品が ${pending} 件あります。押し間違えたら「直前の操作を取り消す」を押してください`
    : "未提供の品はありません";

  list.innerHTML = visibleOrders.length ? visibleOrders.map((order) => {
    const items = [...order.items].sort((a, b) => Number(a.served) - Number(b.served));
    const allServed = !orderHasPending(order);
    return `
      <article class="kitchen-order ${allServed ? "is-done" : ""}">
        <div class="kitchen-order-head">
          <div>
            <span class="kitchen-no">${order.number}</span>
            ${allServed ? `
              <button type="button" class="secondary-btn kitchen-all-btn" data-kitchen-all="${order.id}">すべて未提供に戻す</button>
            ` : `
              <button type="button" class="secondary-btn kitchen-all-btn" data-kitchen-all="${order.id}">この番号をすべて提供済み</button>
            `}
          </div>
          <div class="kitchen-meta">
            <div>${formatOrderTime(order.createdAt)}</div>
            <div>${escapeHtml(order.paymentLabel || "会計済み")}</div>
          </div>
        </div>
        <div class="kitchen-items">
          ${items.map((item) => `
            <div class="kitchen-item ${item.served ? "is-served" : ""}">
              <div class="kitchen-item-body">
                <strong>${escapeHtml(kitchenItemLabel(item))}</strong>
                <span>受注番号 ${order.number} ／ ${item.served ? "提供済み" : "未提供"}</span>
              </div>
              ${item.served ? `
                <button
                  type="button"
                  class="kitchen-mistake-btn"
                  data-kitchen-revert="${order.id}"
                  data-kitchen-line="${item.lineId}"
                >押し間違え・戻す</button>
              ` : `
                <button
                  type="button"
                  class="kitchen-serve-btn"
                  data-kitchen-serve="${order.id}"
                  data-kitchen-line="${item.lineId}"
                >提供済み</button>
              `}
            </div>
          `).join("")}
        </div>
      </article>
    `;
  }).join("") : `<p class="empty">${kitchenFilter === "pending" ? "未提供の受注はありません" : "今日の受注はまだありません"}</p>`;

  updateKitchenBadge();
  updateKitchenUndoButton();
  processKitchenOrderAlerts();
}

function setKitchenUndo(action) {
  kitchenUndo = action;
  updateKitchenUndoButton();
}

function updateKitchenUndoButton() {
  const btn = document.getElementById("kitchenUndoBtn");
  if (!btn) return;
  btn.disabled = !kitchenUndo;
  btn.textContent = kitchenUndo
    ? `直前の操作を取り消す（${kitchenUndo.label}）`
    : "直前の操作を取り消す";
}

function showKitchenNotice(message) {
  const notice = document.getElementById("kitchenNotice");
  if (!notice) return;
  notice.textContent = message;
  notice.hidden = false;
  if (kitchenNoticeTimer) window.clearTimeout(kitchenNoticeTimer);
  kitchenNoticeTimer = window.setTimeout(() => {
    notice.hidden = true;
  }, 3500);
}

function markKitchenItemServed(orderId, lineId, served, recordUndo = true) {
  const order = orderById(orderId);
  if (!order) return;
  const item = order.items.find((row) => row.lineId === lineId);
  if (!item || item.served === served) return;
  const label = kitchenItemLabel(item);
  if (recordUndo) {
    setKitchenUndo({
      type: "item",
      orderId,
      lineId,
      prevServed: item.served,
      label,
    });
  }
  item.served = served;
  saveState();
  renderKitchen();
  showKitchenNotice(served ? `${label} を提供済みにしました` : `${label} を未提供に戻しました`);
}

function setKitchenOrderServed(orderId, served) {
  const order = orderById(orderId);
  if (!order) return;
  const before = order.items.map((item) => ({ lineId: item.lineId, served: item.served }));
  const shouldChange = order.items.some((item) => item.served !== served);
  if (!shouldChange) return;
  setKitchenUndo({
    type: "bulk",
    orderId,
    before,
    label: `${order.number}番`,
  });
  order.items.forEach((item) => {
    item.served = served;
  });
  saveState();
  renderKitchen();
  showKitchenNotice(served
    ? `${order.number}番の品をすべて提供済みにしました`
    : `${order.number}番の品をすべて未提供に戻しました`);
}

function undoKitchenAction() {
  if (!kitchenUndo) return;
  const action = kitchenUndo;
  kitchenUndo = null;
  if (action.type === "item") {
    const order = orderById(action.orderId);
    const item = order?.items.find((row) => row.lineId === action.lineId);
    if (item) item.served = action.prevServed;
    saveState();
    renderKitchen();
    showKitchenNotice(`${action.label} の操作を取り消しました`);
    return;
  }
  if (action.type === "bulk") {
    const order = orderById(action.orderId);
    if (order) {
      action.before.forEach((row) => {
        const item = order.items.find((entry) => entry.lineId === row.lineId);
        if (item) item.served = row.served;
      });
      saveState();
      renderKitchen();
      showKitchenNotice(`${action.label} の一括操作を取り消しました`);
    }
  }
  updateKitchenUndoButton();
}

function renderAll() {
  finalizeMenuState();
  renderToday();
  renderTodayMenuBanner();
  renderMenuGrid();
  renderCart();
  renderManage();
  renderSalesChart();
  renderKitchen();
  updateKitchenBadge();
}

function addToCart(menuId) {
  const menu = saleMenuById(menuId);
  if (!menu) return;
  if (menu.stock - cartCount(menuId) <= 0) return;
  const existing = state.cart.find((line) => line.menuId === menuId && !line.large);
  if (existing) existing.qty += 1;
  else state.cart.push({ menuId, qty: 1, large: false });
  saveState();
  renderMenuGrid();
  renderCart();
  if (isMobileOrderLayout()) setCartSheetOpen(false);
}

function changeQty(index, delta) {
  const line = state.cart[index];
  if (!line) return;
  const menu = saleMenuById(line.menuId);
  if (delta > 0 && menu && menu.stock - cartCount(line.menuId) <= 0) return;
  line.qty += delta;
  if (line.qty <= 0) state.cart.splice(index, 1);
  saveState();
  renderMenuGrid();
  renderCart();
}

function removeCartLine(index) {
  if (!state.cart[index]) return;
  state.cart.splice(index, 1);
  saveState();
  renderMenuGrid();
  renderCart();
}

function toggleLarge(index, checked) {
  const line = state.cart[index];
  if (!line) return;
  const same = state.cart.find((other, i) => i !== index && other.menuId === line.menuId && other.large === checked);
  if (same) {
    same.qty += line.qty;
    state.cart.splice(index, 1);
  } else {
    line.large = checked;
  }
  saveState();
  renderCart();
}

function paymentById(id) {
  return PAYMENTS.find((item) => item.id === id);
}

function cashReceived() {
  return Number(checkout.cashInput || 0);
}

function closeCheckoutToOrder() {
  const modal = document.getElementById("payModal");
  if (!modal || modal.hidden) return;
  modal.hidden = true;
  setCheckoutUiOpen(false);
  checkout = { method: "", cashInput: "" };
  const target = document.getElementById("menuSearch") || document.getElementById("menuGrid");
  if (target && typeof target.scrollIntoView === "function") {
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function clearCheckoutPaymentMethod() {
  checkout.method = "";
  checkout.cashInput = "";
  renderCheckout();
}

function goToView(viewName) {
  switchView(viewName);
  if (viewName === "order") {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
}

function setCheckoutUiOpen(open) {
  document.body.classList.toggle("is-checkout-open", open);
  if (open) setCartSheetOpen(false);
}

function openCheckout() {
  if (!state.cart.length) return;
  checkout = { method: "", cashInput: "" };
  document.getElementById("payTotal").textContent = yen(cartTotal());
  document.getElementById("payMethods").innerHTML = PAYMENTS.map((pay) => `
    <button type="button" class="pay-method" data-pay="${pay.id}">
      <strong>${pay.label}</strong>
      <span>${pay.hint}</span>
    </button>
  `).join("");
  renderCheckout();
  setCheckoutUiOpen(true);
  document.getElementById("payModal").hidden = false;
}

function renderCheckout() {
  const total = cartTotal();
  const pay = paymentById(checkout.method);
  document.querySelectorAll(".pay-method").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.pay === checkout.method);
  });

  const payBody = document.getElementById("payCardBody");
  const payTitle = document.getElementById("payTitle");
  const methodsSection = document.getElementById("payMethodsSection");
  const methodBadge = document.getElementById("payMethodBadge");
  const methodBadgeName = document.getElementById("payMethodBadgeName");
  const cashPanel = document.getElementById("cashPanel");
  const cashlessPanel = document.getElementById("cashlessPanel");
  const confirmBtn = document.getElementById("confirmPayBtn");
  const changePayBtn = document.getElementById("changePayMethodBtn");

  if (payBody) {
    payBody.classList.toggle("is-pay-pick", !pay);
    payBody.classList.toggle("is-pay-cash", Boolean(pay && pay.cash));
    payBody.classList.toggle("is-pay-cashless", Boolean(pay && !pay.cash));
  }
  if (payTitle) payTitle.textContent = pay ? `${pay.label}` : "会計";
  if (methodsSection) methodsSection.hidden = Boolean(pay);
  if (methodBadge) methodBadge.hidden = !pay;
  if (methodBadgeName && pay) methodBadgeName.textContent = pay.label;
  if (changePayBtn) changePayBtn.hidden = !pay;

  cashPanel.hidden = !(pay && pay.cash);
  cashlessPanel.hidden = !(pay && !pay.cash);

  if (!pay) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "支払い方法を選んでください";
    const changeElReset = document.getElementById("cashChange");
    if (changeElReset) changeElReset.classList.remove("is-ready", "is-short");
    return;
  }

  if (pay.cash) {
    const received = cashReceived();
    const change = received - total;
    const receivedEl = document.getElementById("cashReceived");
    receivedEl.textContent = yen(received);
    receivedEl.classList.toggle("is-typing", Boolean(checkout.cashInput));
    const changeEl = document.getElementById("cashChange");
    changeEl.textContent = yen(Math.max(0, change));
    changeEl.classList.toggle("is-ready", Boolean(checkout.cashInput && change >= 0));
    changeEl.classList.toggle("is-short", Boolean(checkout.cashInput && change < 0));
    const hint = document.getElementById("cashHint");
    if (!checkout.cashInput) {
      hint.textContent = "電卓で預かり金額を入れてください";
      hint.className = "cash-hint";
      confirmBtn.disabled = true;
      confirmBtn.textContent = "預かり金額を入れてください";
    } else if (change < 0) {
      hint.textContent = `あと ${yen(Math.abs(change))} 足りません`;
      hint.className = "cash-hint is-short";
      confirmBtn.disabled = true;
      confirmBtn.textContent = "金額が足りません";
    } else {
      hint.textContent = change === 0 ? "ちょうどです。おつりはありません" : `おつりは ${yen(change)} です`;
      hint.className = "cash-hint is-ok";
      confirmBtn.disabled = false;
      confirmBtn.textContent = "現金で会計を完了";
    }
    return;
  }

  document.getElementById("cashlessText").textContent =
    `${pay.label}で ${yen(total)} を受け取ります。おつりはありません。`;
  confirmBtn.disabled = false;
  confirmBtn.textContent = `${pay.label}で会計を完了`;
}

function setCashInput(value) {
  checkout.cashInput = String(value).replace(/^0+(?=\d)/, "").slice(0, 7);
  renderCheckout();
}

function submitOrder() {
  if (!state.cart.length) return;
  const pay = paymentById(checkout.method);
  if (!pay) return;
  const total = cartTotal();
  const received = pay.cash ? cashReceived() : total;
  if (pay.cash && received < total) return;

  for (const line of state.cart) {
    const menu = saleMenuById(line.menuId);
    if (!menu || menu.stock < line.qty) {
      alert("在庫が足りない品があります");
      return;
    }
  }

  const stamp = Date.now();
  const items = state.cart.map((line, index) => {
    const menu = saleMenuById(line.menuId);
    const daily = dailyItemByMenuId(line.menuId);
    if (daily) daily.stock -= line.qty;
    return {
      lineId: `l${stamp}-${index}`,
      menuId: menu.id,
      name: menu.name,
      qty: line.qty,
      large: line.large,
      unitPrice: lineUnit(line),
      lineTotal: lineUnit(line) * line.qty,
      served: false,
    };
  });

  const order = {
    id: `o${Date.now()}`,
    number: nextOrderNumber(),
    date: todayKey(),
    createdAt: new Date().toISOString(),
    items,
    total,
    paymentMethod: pay.id,
    paymentLabel: pay.label,
    received,
    change: pay.cash ? received - total : 0,
    cancelled: false,
  };
  state.orders.push(order);
  state.cart = [];
  saveState();
  renderAll();
  document.getElementById("payModal").hidden = true;
  setCheckoutUiOpen(false);
  document.getElementById("issuedNumber").textContent = String(order.number);
  document.getElementById("issuedTotal").textContent = `合計 ${yen(order.total)} をお客さまへお伝えください`;
  document.getElementById("issuedPay").textContent = pay.cash
    ? `現金 ／ お預かり ${yen(order.received)} ／ おつり ${yen(order.change)}`
    : `${pay.label} ／ おつりなし`;
  document.getElementById("orderModal").hidden = false;
}

function setSalesActionActive(action) {
  document.querySelectorAll(".sales-action-btn").forEach((btn) => {
    btn.classList.toggle("is-active", Boolean(action) && btn.dataset.salesAction === action);
  });
}

function scrollToSalesBlock(element) {
  if (!element || typeof element.scrollIntoView !== "function") return;
  element.scrollIntoView({ behavior: "smooth", block: "start" });
}

function flashSalesBlock(element) {
  if (!element) return;
  element.classList.remove("is-scroll-flash");
  requestAnimationFrame(() => {
    element.classList.add("is-scroll-flash");
    window.setTimeout(() => element.classList.remove("is-scroll-flash"), 1100);
  });
}

function afterSalesDetailShown(action) {
  setSalesActionActive(action);
  const block = document.getElementById("salesResult");
  flashSalesBlock(block);
  scrollToSalesBlock(block);
}

function showTodayTotal() {
  const total = todayOrders().reduce((sum, order) => sum + order.total, 0);
  document.getElementById("salesResult").innerHTML = `
    <p>今日の累計売上</p>
    <div class="big-number">${yen(total)}</div>
    <p>${todayOrders().length}件の受注</p>
  `;
  afterSalesDetailShown("today");
}

function formatSalesSharePercent(amount, total) {
  if (total <= 0 || amount <= 0) return "0%";
  const pct = (amount / total) * 100;
  if (pct > 0 && pct < 0.1) return "0.1%未満";
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

const SALES_PIE_COLORS = [
  "#f08b7f",
  "#e8b84a",
  "#6b8cae",
  "#7dba8a",
  "#b48ad4",
  "#e9967a",
  "#5dade2",
  "#c9a227",
  "#94a3b8",
  "#f4a6b8",
];

function salesPiePolar(cx, cy, r, angleDeg) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function salesPieDonutSlice(cx, cy, rOut, rIn, startDeg, endDeg) {
  const sweep = endDeg - startDeg;
  const end = sweep >= 359.99 ? startDeg + 359.99 : endDeg;
  const large = end - startDeg > 180 ? 1 : 0;
  const o1 = salesPiePolar(cx, cy, rOut, startDeg);
  const o2 = salesPiePolar(cx, cy, rOut, end);
  const i2 = salesPiePolar(cx, cy, rIn, end);
  const i1 = salesPiePolar(cx, cy, rIn, startDeg);
  const f = (n) => n.toFixed(2);
  return `M ${f(o1.x)} ${f(o1.y)} A ${rOut} ${rOut} 0 ${large} 1 ${f(o2.x)} ${f(o2.y)} L ${f(i2.x)} ${f(i2.y)} A ${rIn} ${rIn} 0 ${large} 0 ${f(i1.x)} ${f(i1.y)} Z`;
}

function salesPieShortLabel(name, max = 12) {
  const text = String(name).trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}

function layoutPieCallouts(slices, cx, cy, rOut) {
  const minSweep = 5;
  const minGap = 24;
  const callouts = slices
    .filter((slice) => slice.sweep >= minSweep)
    .map((slice) => {
      const edge = salesPiePolar(cx, cy, rOut, slice.mid);
      const onRight = Math.cos(((slice.mid - 90) * Math.PI) / 180) >= 0;
      return { ...slice, edge, onRight, y: edge.y };
    });

  [true, false].forEach((onRight) => {
    const group = callouts.filter((item) => item.onRight === onRight).sort((a, b) => a.y - b.y);
    for (let i = 1; i < group.length; i += 1) {
      if (group[i].y - group[i - 1].y < minGap) {
        group[i].y = group[i - 1].y + minGap;
      }
    }
  });

  return { callouts, chartOnlyCount: slices.length - callouts.length };
}

function renderSalesPieChart(rows, grandTotal) {
  const cx = 250;
  const cy = 250;
  const rOut = 78;
  const rIn = 46;
  const horiz = 4;
  const radial = 14;
  const elbowX = 36;
  let cursor = -90;

  const sliceParts = [];
  const sliceMeta = [];

  rows.forEach((row, index) => {
    const share = grandTotal > 0 ? row.amount / grandTotal : 0;
    let sweep = share * 360;
    if (sweep <= 0) return;
    if (rows.length === 1) sweep = 359.99;
    const start = cursor;
    const end = cursor + sweep;
    const mid = start + sweep / 2;
    cursor = end;

    const color = SALES_PIE_COLORS[index % SALES_PIE_COLORS.length];
    sliceParts.push(`<path class="sales-pie-slice" fill="${color}" d="${salesPieDonutSlice(cx, cy, rOut, rIn, start, end)}"/>`);
    sliceMeta.push({
      row,
      index,
      color,
      mid,
      sweep,
      pctText: formatSalesSharePercent(row.amount, grandTotal),
      short: salesPieShortLabel(row.label),
    });
  });

  const { callouts, chartOnlyCount } = layoutPieCallouts(sliceMeta, cx, cy, rOut);
  const labelMax = callouts.length > 12 ? 7 : callouts.length > 8 ? 9 : 12;
  callouts.forEach((item) => {
    item.short = salesPieShortLabel(item.row.label, labelMax);
  });

  const hxRight = cx + rOut + elbowX;
  const hxLeft = cx - rOut - elbowX;
  const pad = 14;
  const charW = callouts.length > 10 ? 8.6 : 10;
  let viewLeft = cx - rOut - pad;
  let viewRight = cx + rOut + pad;
  let viewTop = cy - rOut - pad;
  let viewBottom = cy + rOut + pad;

  callouts.forEach((item) => {
    const hx = item.onRight ? hxRight : hxLeft;
    const tx = item.onRight ? hx + horiz : hx - horiz;
    const estW = Math.max(item.short.length, item.pctText.length) * charW;
    if (item.onRight) viewRight = Math.max(viewRight, tx + estW);
    else viewLeft = Math.min(viewLeft, tx - estW);
    viewTop = Math.min(viewTop, item.y - 24);
    viewBottom = Math.max(viewBottom, item.y + 18);
  });
  viewLeft -= pad;
  viewRight += pad;
  viewTop -= pad;
  viewBottom += pad;
  const viewWidth = Math.max(320, viewRight - viewLeft);
  const viewHeight = Math.max(280, viewBottom - viewTop);

  const labelParts = callouts.map((item) => {
    const elbow = salesPiePolar(cx, cy, rOut + radial, item.mid);
    const onRight = item.onRight;
    const hx = onRight ? hxRight : hxLeft;
    const tx = onRight ? hx + horiz : hx - horiz;
    const ty = item.y.toFixed(1);
    const denseClass = callouts.length > 10 ? " sales-pie-txt-dense" : "";
    return `
      <polyline class="sales-pie-leader" points="${item.edge.x.toFixed(1)},${item.edge.y.toFixed(1)} ${elbow.x.toFixed(1)},${elbow.y.toFixed(1)} ${hx.toFixed(1)},${ty}"/>
      <text class="sales-pie-txt-out${denseClass}" x="${tx.toFixed(1)}" y="${ty}" text-anchor="${onRight ? "start" : "end"}">
        <tspan dy="-0.2em">${escapeHtml(item.short)}</tspan>
        <tspan x="${tx.toFixed(1)}" dy="1.15em" class="sales-pie-txt-out-pct${denseClass}">${escapeHtml(item.pctText)}</tspan>
      </text>
    `;
  });

  const ariaSummary = rows
    .slice(0, 8)
    .map((row) => `${row.label} ${formatSalesSharePercent(row.amount, grandTotal)}`)
    .join("、");
  const more = rows.length > 8 ? `、ほか${rows.length - 8}件` : "";
  const footnote = chartOnlyCount > 0
    ? `<p class="sales-pie-footnote">※ 割合の極めて小さい${chartOnlyCount}件は円外ラベルを省略し、下の一覧で確認できます。</p>`
    : "";

  return `
    <div class="sales-pie-panel">
      <svg
        class="sales-pie-svg"
        viewBox="${viewLeft.toFixed(1)} ${viewTop.toFixed(1)} ${viewWidth.toFixed(1)} ${viewHeight.toFixed(1)}"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="売上割合の円グラフ。${escapeHtml(ariaSummary)}${more}"
      >
        ${sliceParts.join("")}
        <circle class="sales-pie-center-hole" cx="${cx}" cy="${cy}" r="${rIn - 4}" />
        <text class="sales-pie-center-title" x="${cx}" y="${cy - 6}" text-anchor="middle">合計</text>
        <text class="sales-pie-center-val" x="${cx}" y="${cy + 14}" text-anchor="middle">${escapeHtml(yen(grandTotal))}</text>
        ${labelParts.join("")}
      </svg>
      ${footnote}
    </div>
  `;
}

function renderRankedSalesList({ title, rows, emptyMessage, countUnit = "種類" }) {
  if (!rows.length) return `<p class="empty">${emptyMessage}</p>`;
  const grandTotal = rows.reduce((sum, row) => sum + row.amount, 0);
  return `
    <div class="sales-detail">
      <h3 class="sales-detail-title">${escapeHtml(title)}</h3>
      <p class="sales-detail-lead">今日の合計 <strong>${yen(grandTotal)}</strong>・${rows.length}${countUnit}</p>
      ${renderSalesPieChart(rows, grandTotal)}
      <ol class="sales-rank-list">
        ${rows.map((row, index) => {
          const color = SALES_PIE_COLORS[index % SALES_PIE_COLORS.length];
          return `
          <li class="sales-rank-item">
            <span class="sales-rank-num">${index + 1}</span>
            <div class="sales-rank-body">
              <span class="sales-rank-name"><span class="sales-rank-dot" style="background:${color}"></span>${escapeHtml(row.label)}</span>
              <span class="sales-rank-sub">${escapeHtml(row.sub)}</span>
            </div>
            <div class="sales-rank-figures">
              <strong class="sales-rank-amount">${yen(row.amount)}</strong>
              <span class="sales-rank-pct">合計の ${formatSalesSharePercent(row.amount, grandTotal)}</span>
            </div>
          </li>
        `;
        }).join("")}
      </ol>
      <p class="sales-rank-note">円グラフの品名・％はすべて円の外に引出し線で表示します（一覧の色と対応）。</p>
    </div>
  `;
}

function showItemSales() {
  const map = {};
  todayOrders().forEach((order) => {
    order.items.forEach((item) => {
      const key = item.large ? `${item.name}（大盛り）` : item.name;
      if (!map[key]) map[key] = { qty: 0, total: 0 };
      map[key].qty += item.qty;
      map[key].total += item.lineTotal;
    });
  });
  const rows = Object.entries(map)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([name, info]) => ({
      label: name,
      sub: `${info.qty}個`,
      amount: info.total,
    }));
  document.getElementById("salesResult").innerHTML = renderRankedSalesList({
    title: "今日の品目別売上",
    rows,
    emptyMessage: "今日の品目別売上はまだありません",
  });
  afterSalesDetailShown("items");
}

function showPaySales() {
  const map = {};
  todayOrders().forEach((order) => {
    const key = order.paymentLabel || "未記録";
    if (!map[key]) map[key] = { count: 0, total: 0 };
    map[key].count += 1;
    map[key].total += order.total;
  });
  const rows = Object.entries(map)
    .sort((a, b) => b[1].total - a[1].total)
    .map(([name, info]) => ({
      label: name,
      sub: `${info.count}件`,
      amount: info.total,
    }));
  document.getElementById("salesResult").innerHTML = renderRankedSalesList({
    title: "今日の支払い方法別",
    rows,
    emptyMessage: "今日の支払いはまだありません",
    countUnit: "区分",
  });
  afterSalesDetailShown("pay");
}

function resetForm() {
  document.getElementById("menuForm").reset();
  document.getElementById("editId").value = "";
  document.getElementById("itemLow").value = 5;
  document.getElementById("itemLargeKind").value = "rice";
  document.getElementById("saveMenuBtn").textContent = "メニューを追加";
  document.getElementById("cancelEditBtn").hidden = true;
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

document.querySelectorAll(".tab").forEach((tab) => {
  tab.addEventListener("click", () => switchView(tab.dataset.view));
});

document.querySelectorAll(".kitchen-filter").forEach((btn) => {
  btn.addEventListener("click", () => {
    kitchenFilter = btn.dataset.kitchenFilter;
    document.querySelectorAll(".kitchen-filter").forEach((el) => {
      el.classList.toggle("is-active", el.dataset.kitchenFilter === kitchenFilter);
    });
    renderKitchen();
  });
});

document.getElementById("kitchenList").addEventListener("click", (event) => {
  const serveBtn = event.target.closest("[data-kitchen-serve]");
  if (serveBtn) {
    markKitchenItemServed(serveBtn.dataset.kitchenServe, serveBtn.dataset.kitchenLine, true);
    return;
  }
  const revertBtn = event.target.closest("[data-kitchen-revert]");
  if (revertBtn) {
    markKitchenItemServed(revertBtn.dataset.kitchenRevert, revertBtn.dataset.kitchenLine, false);
    return;
  }
  const allBtn = event.target.closest("[data-kitchen-all]");
  if (allBtn) {
    const order = orderById(allBtn.dataset.kitchenAll);
    if (!order) return;
    setKitchenOrderServed(allBtn.dataset.kitchenAll, orderHasPending(order));
  }
});

document.getElementById("kitchenUndoBtn").addEventListener("click", undoKitchenAction);

document.getElementById("kitchenRefreshBtn").addEventListener("click", () => {
  reloadStateFromStorage();
  renderKitchen();
});

const kitchenSoundToggleBtn = document.getElementById("kitchenSoundToggleBtn");
if (kitchenSoundToggleBtn) {
  kitchenSoundToggleBtn.addEventListener("click", () => {
    setKitchenSoundPanelOpen(!kitchenSound.panelOpen);
  });
}

const kitchenSoundCloseBtn = document.getElementById("kitchenSoundCloseBtn");
if (kitchenSoundCloseBtn) {
  kitchenSoundCloseBtn.addEventListener("click", () => setKitchenSoundPanelOpen(false));
}

const kitchenSoundEnabledEl = document.getElementById("kitchenSoundEnabled");
if (kitchenSoundEnabledEl) {
  kitchenSoundEnabledEl.addEventListener("change", async () => {
    kitchenSound.enabled = kitchenSoundEnabledEl.checked;
    saveKitchenSoundSettings();
    syncKitchenSoundUi();
    if (kitchenSound.enabled) {
      const ok = await unlockKitchenAudio();
      if (ok) playKitchenChime();
      else showKitchenNotice("音を有効にしました。「試聴」を一度押すと鳴りやすくなります");
    }
    scheduleKitchenSoundPanelCollapse();
  });
}

const kitchenSoundVolumeEl = document.getElementById("kitchenSoundVolume");
if (kitchenSoundVolumeEl) {
  kitchenSoundVolumeEl.addEventListener("input", () => {
    kitchenSound.volume = clamp01(Number(kitchenSoundVolumeEl.value) / 100, 0.75);
    saveKitchenSoundSettings();
    syncKitchenSoundUi();
  });
  kitchenSoundVolumeEl.addEventListener("change", () => {
    scheduleKitchenSoundPanelCollapse();
  });
}

const kitchenSoundTestBtn = document.getElementById("kitchenSoundTestBtn");
if (kitchenSoundTestBtn) {
  kitchenSoundTestBtn.addEventListener("click", async () => {
    const ok = await unlockKitchenAudio();
    if (!ok) {
      showKitchenNotice("音の再生を有効にできませんでした。ブラウザの設定を確認してください");
      return;
    }
    const played = playKitchenChime();
    showKitchenNotice(played ? "試聴しました" : "音がオフになっています");
  });
}

const kitchenSoundKindsEl = document.getElementById("kitchenSoundKinds");
if (kitchenSoundKindsEl) {
  kitchenSoundKindsEl.addEventListener("click", async (event) => {
    const btn = event.target.closest("[data-kitchen-sound-kind]");
    if (!btn) return;
    kitchenSound.preset = normalizeKitchenSoundPreset(btn.dataset.kitchenSoundKind);
    saveKitchenSoundSettings();
    syncKitchenSoundUi();
    const ok = await unlockKitchenAudio();
    if (ok && kitchenSound.enabled) playKitchenChime();
    scheduleKitchenSoundPanelCollapse();
  });
}

window.addEventListener("storage", (event) => {
  if (event.key !== STORAGE_KEY) return;
  reloadStateFromStorage();
  renderAll();
});

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  reloadStateFromStorage();
  renderAll();
});

document.getElementById("menuGrid").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-add]");
  if (btn) addToCart(btn.dataset.add);
});

document.getElementById("cartList").addEventListener("click", (event) => {
  const qtyBtn = event.target.closest("[data-qty]");
  if (qtyBtn) changeQty(Number(qtyBtn.dataset.qty), Number(qtyBtn.dataset.delta));
  const removeBtn = event.target.closest("[data-remove]");
  if (removeBtn) removeCartLine(Number(removeBtn.dataset.remove));
});

document.getElementById("cartList").addEventListener("change", (event) => {
  const box = event.target.closest("[data-large]");
  if (box) toggleLarge(Number(box.dataset.large), box.checked);
});

document.getElementById("clearCartBtn").addEventListener("click", () => {
  state.cart = [];
  saveState();
  renderMenuGrid();
  renderCart();
});

document.getElementById("submitOrderBtn").addEventListener("click", openCheckout);
document.querySelectorAll(".js-close-pay").forEach((btn) => {
  btn.addEventListener("click", closeCheckoutToOrder);
});
const payModalEl = document.getElementById("payModal");
if (payModalEl) {
  payModalEl.addEventListener("click", (event) => {
    if (event.target === payModalEl) closeCheckoutToOrder();
  });
}
document.getElementById("changePayMethodBtn")?.addEventListener("click", clearCheckoutPaymentMethod);
document.querySelectorAll("[data-goto-view]").forEach((btn) => {
  btn.addEventListener("click", () => goToView(btn.dataset.gotoView));
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  const payModal = document.getElementById("payModal");
  const orderModal = document.getElementById("orderModal");
  const installModal = document.getElementById("installHelpModal");
  if (payModal && !payModal.hidden) {
    closeCheckoutToOrder();
    return;
  }
  if (orderModal && !orderModal.hidden) {
    orderModal.hidden = true;
    goToOrderTab("受付に戻りました");
    return;
  }
  if (installModal && !installModal.hidden) installModal.hidden = true;
});

const menuSearchEl = document.getElementById("menuSearch");
if (menuSearchEl) {
  menuSearchEl.addEventListener("input", () => {
    menuSearchQuery = menuSearchEl.value;
    renderMenuGrid();
  });
}

const cartToggleBtn = document.getElementById("cartToggleBtn");
if (cartToggleBtn) {
  cartToggleBtn.addEventListener("click", () => {
    const pane = document.getElementById("ticketPane");
    const open = pane ? !pane.classList.contains("is-sheet-open") : false;
    setCartSheetOpen(open);
  });
}

const cartSheetBackdrop = document.getElementById("cartSheetBackdrop");
if (cartSheetBackdrop) {
  cartSheetBackdrop.addEventListener("click", () => setCartSheetOpen(false));
}

window.addEventListener("resize", () => {
  if (!isMobileOrderLayout()) setCartSheetOpen(false);
});
document.getElementById("payMethods").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-pay]");
  if (!btn) return;
  checkout.method = btn.dataset.pay;
  if (checkout.method !== "cash") checkout.cashInput = "";
  renderCheckout();
});
document.getElementById("calcGrid").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-calc]");
  if (!btn) return;
  const key = btn.dataset.calc;
  if (key === "clear") setCashInput("");
  else if (key === "back") setCashInput(checkout.cashInput.slice(0, -1));
  else setCashInput(`${checkout.cashInput}${key}`);
});
document.querySelector(".quick-cash").addEventListener("click", (event) => {
  const btn = event.target.closest("[data-cash-quick]");
  if (!btn) return;
  const total = cartTotal();
  if (btn.dataset.cashQuick === "exact") setCashInput(String(total));
  else setCashInput(btn.dataset.cashQuick);
});
document.getElementById("confirmPayBtn").addEventListener("click", submitOrder);
document.getElementById("closeModalBtn").addEventListener("click", () => {
  document.getElementById("orderModal").hidden = true;
  goToOrderTab("会計が完了しました。次のお客様はメニューから選べます");
});
document.querySelectorAll(".sales-period").forEach((btn) => {
  btn.addEventListener("click", () => {
    salesPeriod = btn.dataset.salesPeriod;
    renderSalesChart();
    document.getElementById("salesResult").innerHTML = "";
    setSalesActionActive("");
    const chart = document.getElementById("salesChartPanel");
    flashSalesBlock(chart);
    scrollToSalesBlock(chart);
  });
});

document.getElementById("todayTotalBtn").addEventListener("click", showTodayTotal);
document.getElementById("itemSalesBtn").addEventListener("click", showItemSales);
document.getElementById("paySalesBtn").addEventListener("click", showPaySales);
document.getElementById("menuForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = document.getElementById("editId").value;
  const initialStock = Number(document.getElementById("itemStock").value);
  const payload = {
    name: document.getElementById("itemName").value.trim(),
    price: Number(document.getElementById("itemPrice").value),
    defaultStock: initialStock,
    lowAt: Number(document.getElementById("itemLow").value),
    largeKind: document.getElementById("itemLargeKind").value,
    allowLarge: document.getElementById("itemLargeKind").value !== "none",
  };
  if (!payload.name) return;
  let focusMenuId = "";
  let focusMessage = "";
  if (id) {
    const menu = menuById(id);
    Object.assign(menu, payload);
    const daily = dailyItemByMenuId(id);
    if (daily) {
      daily.name = payload.name;
      daily.largeKind = payload.largeKind;
    }
  } else {
    const menu = normalizeMenu({ id: `m${Date.now()}`, ...payload });
    state.menuMaster.push(menu);
    focusMenuId = menu.id;
    focusMessage = `「${payload.name}」を品目マスタに追加しました。「今日に載せる」で献立へ載せられます`;
  }
  saveState();
  resetForm();
  renderAll();
  if (focusMenuId) focusMasterListItem(focusMenuId, focusMessage);
});

document.getElementById("cancelEditBtn").addEventListener("click", resetForm);

document.getElementById("manageList").addEventListener("click", (event) => {
  const editBtn = event.target.closest("[data-edit]");
  const deleteBtn = event.target.closest("[data-delete]");
  const addTodayBtn = event.target.closest("[data-add-today]");
  if (addTodayBtn) {
    const menu = menuById(addTodayBtn.dataset.addToday);
    if (menu) {
      const inserted = addMasterToTodayBoard(menu, menu.defaultStock ?? 10);
      todayBoard().publishedAt = null;
      saveState();
      renderAll();
      const message = inserted
        ? `「${menu.name}」を今日の献立に追加しました`
        : `「${menu.name}」を今日の献立で表示するようにしました`;
      focusDailyBoardItem(menu.id, `${message}。上の今日の献立をご確認ください`);
    }
    return;
  }
  if (editBtn) {
    beginMasterEdit(editBtn.dataset.edit);
    return;
  }
  if (deleteBtn && confirm("品目マスタから削除しますか？（過去の売上データはそのまま残ります）")) {
    const id = deleteBtn.dataset.delete;
    state.menuMaster = state.menuMaster.filter((menu) => menu.id !== id);
    const board = todayBoard();
    board.items = board.items.filter((item) => item.menuId !== id);
    state.cart = state.cart.filter((line) => line.menuId !== id);
    saveState();
    renderAll();
  }
});

const dailyBoardList = document.getElementById("dailyBoardList");
if (dailyBoardList) {
  dailyBoardList.addEventListener("click", (event) => {
    const up = event.target.closest("[data-daily-up]");
    const down = event.target.closest("[data-daily-down]");
    const stockBtn = event.target.closest("[data-daily-stock]");
    const remove = event.target.closest("[data-daily-remove]");
    if (up) moveDailyItem(up.dataset.dailyUp, -1);
    if (down) moveDailyItem(down.dataset.dailyDown, 1);
    if (stockBtn) adjustDailyStock(stockBtn.dataset.dailyStock, Number(stockBtn.dataset.amount));
    if (remove) {
      const item = dailyItemByMenuId(remove.dataset.dailyRemove);
      if (item) {
        item.visible = false;
        todayBoard().publishedAt = null;
        saveState();
        renderDailyBoard();
        renderMenuGrid();
        renderTodayMenuBanner();
      }
    }
  });
  dailyBoardList.addEventListener("change", (event) => {
    const visible = event.target.closest("[data-daily-visible]");
    const price = event.target.closest("[data-daily-price]");
    const stock = event.target.closest("[data-daily-stock]");
    if (visible) {
      const item = dailyItemByMenuId(visible.dataset.dailyVisible);
      if (item) {
        item.visible = visible.checked;
        todayBoard().publishedAt = null;
        saveState();
        renderMenuGrid();
        renderDailyBoard();
        renderTodayMenuBanner();
      }
    }
    if (price) applyDailyFieldFromUi(price.dataset.dailyPrice, "price", price.value);
    if (stock) applyDailyFieldFromUi(stock.dataset.dailyStock, "stock", stock.value);
  });
}

document.getElementById("publishTodayMenuBtn")?.addEventListener("click", publishTodayMenu);
document.getElementById("masterSearch")?.addEventListener("input", (event) => {
  masterSearchQuery = event.target.value;
  renderManage();
});

const todayMenuBannerEl = document.getElementById("todayMenuBanner");
if (todayMenuBannerEl) {
  todayMenuBannerEl.addEventListener("click", () => {
    if (!todayMenuBannerEl.classList.contains("is-actionable")) return;
    openDailyTabFromBanner();
  });
}

document.getElementById("largePriceInput").addEventListener("change", (event) => {
  state.largePrice = Math.max(0, Number(event.target.value) || 0);
  saveState();
  renderCart();
  renderManage();
});

document.getElementById("noodleLargePriceInput").addEventListener("change", (event) => {
  state.noodleLargePrice = Math.max(0, Number(event.target.value) || 0);
  saveState();
  renderCart();
  renderManage();
});

["orderNumberMode", "orderNumberMin", "orderNumberMax"].forEach((id) => {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener("change", applyOrderNumberSettingsFromUi);
});

const INSTALL_DISMISS_KEY = "okaikei-install-dismiss";
let deferredInstallPrompt = null;

function isStandaloneApp() {
  return window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function isIosBrowser() {
  const ua = navigator.userAgent || "";
  return /iPhone|iPad|iPod/i.test(ua) && !isStandaloneApp();
}

function updateInstallBanner() {
  const banner = document.getElementById("installBanner");
  const androidBtn = document.getElementById("installAppBtn");
  const iosBtn = document.getElementById("installIosBtn");
  const desc = document.getElementById("installBannerDesc");
  if (!banner) return;
  if (isStandaloneApp() || localStorage.getItem(INSTALL_DISMISS_KEY) === "1") {
    banner.hidden = true;
    return;
  }
  const showAndroid = Boolean(deferredInstallPrompt);
  const showIos = isIosBrowser();
  if (!showAndroid && !showIos) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  if (androidBtn) androidBtn.hidden = !showAndroid;
  if (iosBtn) iosBtn.hidden = !showIos;
  if (desc) {
    desc.textContent = showAndroid
      ? "Android では「インストール」でホーム画面に追加できます"
      : "Safari で「ホーム画面に追加」するとアプリのように使えます";
  }
}

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  updateInstallBanner();
});

const installAppBtn = document.getElementById("installAppBtn");
if (installAppBtn) {
  installAppBtn.addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    updateInstallBanner();
  });
}

const installIosBtn = document.getElementById("installIosBtn");
const closeInstallHelpBtn = document.getElementById("closeInstallHelpBtn");
if (installIosBtn) {
  installIosBtn.addEventListener("click", () => {
    const modal = document.getElementById("installHelpModal");
    if (modal) modal.hidden = false;
  });
}
if (closeInstallHelpBtn) {
  closeInstallHelpBtn.addEventListener("click", () => {
    document.getElementById("installHelpModal").hidden = true;
  });
}

const dismissInstallBtn = document.getElementById("dismissInstallBtn");
if (dismissInstallBtn) {
  dismissInstallBtn.addEventListener("click", () => {
    localStorage.setItem(INSTALL_DISMISS_KEY, "1");
    updateInstallBanner();
  });
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./service-worker.js", { scope: "./" }).catch(() => {});
  });
}

const AUTH_STORAGE_ID = "okaikei-auth-login-id";
const AUTH_STORAGE_PASS = "okaikei-auth-password";

async function ensureAuthenticated() {
  try {
    const res = await fetch("./auth/me.php", { credentials: "same-origin" });
    if (!res.ok) {
      window.location.href = "login.html";
      return false;
    }
    return true;
  } catch {
    window.location.href = "login.html";
    return false;
  }
}

document.getElementById("logoutBtn")?.addEventListener("click", async () => {
  try {
    await fetch("./auth/logout.php", { credentials: "same-origin" });
  } catch {
    /* 続行 */
  }
  localStorage.removeItem(AUTH_STORAGE_ID);
  localStorage.removeItem(AUTH_STORAGE_PASS);
  window.location.href = "login.html";
});

(async () => {
  const ok = await ensureAuthenticated();
  if (!ok) return;
  updateInstallBanner();
  renderAll();
})();
