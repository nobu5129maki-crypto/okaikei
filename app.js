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

const defaultState = () => ({
  largePrice: 100,
  noodleLargePrice: 100,
  menus: [
    { id: "m1", name: "からあげ定食", price: 850, stock: 12, lowAt: 5, allowLarge: true, largeKind: "rice" },
    { id: "m2", name: "しょうが焼き定食", price: 900, stock: 8, lowAt: 5, allowLarge: true, largeKind: "rice" },
    { id: "m3", name: "さば塩焼き定食", price: 880, stock: 4, lowAt: 5, allowLarge: true, largeKind: "rice" },
    { id: "m4", name: "カレーライス", price: 750, stock: 10, lowAt: 5, allowLarge: true, largeKind: "rice" },
    { id: "m5", name: "かけうどん", price: 550, stock: 15, lowAt: 5, allowLarge: true, largeKind: "noodle" },
    { id: "m6", name: "おにぎり", price: 180, stock: 2, lowAt: 5, allowLarge: false, largeKind: "none" },
    { id: "m7", name: "コーラ", price: 200, stock: 20, lowAt: 5, allowLarge: false, largeKind: "none" },
    { id: "m8", name: "お茶", price: 150, stock: 30, lowAt: 5, allowLarge: false, largeKind: "none" },
  ],
  orders: [],
  cart: [],
  orderNumberMin: 1,
  orderNumberMax: 200,
  orderNumberMode: "cycle",
  orderNumberCursor: null,
});

const yen = (n) => `¥${Number(n).toLocaleString("ja-JP")}`;
const todayKey = (d = new Date()) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};
const monthKey = (d = new Date()) => todayKey(d).slice(0, 7);

let state = loadState();
saveState();
let checkout = { method: "", cashInput: "" };
let kitchenFilter = "pending";
let kitchenPollId = null;
let kitchenUndo = null;
let kitchenNoticeTimer = null;
let salesPeriod = "day";
let menuSearchQuery = "";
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
  if (menu.largeKind === "rice" || menu.largeKind === "noodle" || menu.largeKind === "none") {
    return { ...menu, allowLarge: menu.largeKind !== "none" };
  }
  if (NOODLE_NAME.test(menu.name || "")) {
    return { ...menu, allowLarge: true, largeKind: "noodle" };
  }
  if (menu.allowLarge) return { ...menu, largeKind: "rice" };
  return { ...menu, allowLarge: false, largeKind: "none" };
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
    const menus = (Array.isArray(parsed.menus) ? parsed.menus : defaultState().menus).map(normalizeMenu);
    const orders = (Array.isArray(parsed.orders) ? parsed.orders : []).map(normalizeOrder);
    const base = defaultState();
    return {
      ...base,
      ...parsed,
      noodleLargePrice: Number.isFinite(parsed.noodleLargePrice) ? parsed.noodleLargePrice : 100,
      cart: Array.isArray(parsed.cart) ? parsed.cart : [],
      menus,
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
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function menuById(id) {
  return state.menus.find((item) => item.id === id);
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
  const menu = menuById(line.menuId);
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

function viewTitle(name) {
  const map = { order: "受付", kitchen: "厨房", sales: "売上", menu: "メニュー" };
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
}

function reloadStateFromStorage() {
  state = loadState();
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
  const filtered = state.menus.filter(menuMatchesSearch);
  grid.innerHTML = filtered.map((menu) => {
    const remain = Math.max(0, menu.stock - cartCount(menu.id));
    const disabled = remain <= 0;
    return `
      <button type="button" class="menu-card ${stockClass({ ...menu, stock: remain })}" data-add="${menu.id}" ${disabled ? "disabled" : ""}>
        <span class="name">${escapeHtml(menu.name)}</span>
        <span class="price">${yen(menu.price)}</span>
        <span class="stock">${remain <= 0 ? "売り切れ" : `残り${remain}個`}</span>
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
      const names = state.cart.map((line) => menuById(line.menuId)?.name).filter(Boolean);
      const first = names[0] || "注文";
      summary.textContent = names.length > 1 ? `${first} ほか${names.length - 1}品` : first;
    }
  }

  list.innerHTML = state.cart.map((line, index) => {
    const menu = menuById(line.menuId);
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

function renderManage() {
  document.getElementById("largePriceInput").value = state.largePrice;
  document.getElementById("noodleLargePriceInput").value = state.noodleLargePrice;
  renderOrderNumberSettings();
  document.getElementById("manageList").innerHTML = state.menus.map((menu) => `
    <div class="manage-item">
      <div class="manage-row">
        <div>
          <strong>${escapeHtml(menu.name)}</strong>
          <div class="manage-meta">${yen(menu.price)} ／ 在庫${menu.stock}個 ／ ${largeKindText(menu)}</div>
        </div>
        <div class="manage-actions">
          <button type="button" class="secondary-btn" data-edit="${menu.id}">編集</button>
          <button type="button" class="danger-btn" data-delete="${menu.id}">削除</button>
        </div>
      </div>
      <div class="restock-row">
        <span>補充</span>
        <button type="button" data-restock="${menu.id}" data-amount="1">+1</button>
        <button type="button" data-restock="${menu.id}" data-amount="5">+5</button>
        <button type="button" data-restock="${menu.id}" data-amount="10">+10</button>
        <input type="number" min="1" step="1" class="restock-input" data-restock-input="${menu.id}" placeholder="数" inputmode="numeric" />
        <button type="button" class="secondary-btn" data-restock-apply="${menu.id}">足す</button>
      </div>
    </div>
  `).join("") || `<p class="empty">メニューがありません</p>`;
}

function restockMenu(menuId, amount) {
  const menu = menuById(menuId);
  const add = Math.floor(Number(amount));
  if (!menu || add <= 0) return;
  menu.stock += add;
  saveState();
  renderMenuGrid();
  renderManage();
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

function salesCompareDeltaText(current, previous) {
  if (previous <= 0) return current > 0 ? "前年データなし" : "";
  const diff = current - previous;
  const pct = Math.round((diff / previous) * 100);
  const sign = diff > 0 ? "+" : "";
  return `${sign}${yen(diff)}（${sign}${pct}%）`;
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

function renderBarRows(rows, labelFn) {
  const max = rows.reduce((m, row) => Math.max(m, row[1]), 0) || 1;
  return rows.map(([key, value]) => `
    <div class="bar-row">
      <span>${escapeHtml(labelFn(key))}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.round(value / max * 100)}%"></div></div>
      <strong>${yen(value)}</strong>
    </div>
  `).join("");
}

function renderCompareBarRows(period, rows, totalsMap) {
  const max = rows.reduce((peak, [key, value]) => {
    const prev = totalsMap[salesPrevPeriodKey(period, key)] || 0;
    return Math.max(peak, value, prev);
  }, 0) || 1;
  const prevWord = period === "month" ? "前年同月" : "前年";
  return rows.map(([key, value]) => {
    const prev = totalsMap[salesPrevPeriodKey(period, key)] || 0;
    const delta = salesCompareDeltaText(value, prev);
    return `
      <div class="compare-bar-block">
        <div class="compare-bar-title">${escapeHtml(formatSalesLabel(period, key))}</div>
        ${delta ? `<p class="compare-bar-delta">${escapeHtml(delta)}</p>` : ""}
        <div class="bar-row">
          <span>今年</span>
          <div class="bar-track"><div class="bar-fill bar-fill-current" style="width:${Math.round(value / max * 100)}%"></div></div>
          <strong>${yen(value)}</strong>
        </div>
        <div class="bar-row">
          <span>${prevWord}</span>
          <div class="bar-track"><div class="bar-fill bar-fill-prev" style="width:${Math.round(prev / max * 100)}%"></div></div>
          <strong>${yen(prev)}</strong>
        </div>
      </div>
    `;
  }).join("");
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
    <h2 class="subhead">内訳</h2>
    ${compareMode
      ? renderCompareBarRows(salesPeriod, rows, totalsMap)
      : renderBarRows(rows, (key) => formatSalesLabel(salesPeriod, key))}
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
  renderToday();
  renderMenuGrid();
  renderCart();
  renderManage();
  renderSalesChart();
  renderKitchen();
  updateKitchenBadge();
}

function addToCart(menuId) {
  const menu = menuById(menuId);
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
  const menu = menuById(line.menuId);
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
  document.getElementById("payModal").hidden = true;
  const target = document.getElementById("menuSearch") || document.getElementById("menuGrid");
  if (target && typeof target.scrollIntoView === "function") {
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }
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
  document.getElementById("payModal").hidden = false;
}

function renderCheckout() {
  const total = cartTotal();
  const pay = paymentById(checkout.method);
  document.querySelectorAll(".pay-method").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.pay === checkout.method);
  });

  const cashPanel = document.getElementById("cashPanel");
  const cashlessPanel = document.getElementById("cashlessPanel");
  const confirmBtn = document.getElementById("confirmPayBtn");
  cashPanel.hidden = !(pay && pay.cash);
  cashlessPanel.hidden = !(pay && !pay.cash);

  if (!pay) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "支払い方法を選んでください";
    return;
  }

  if (pay.cash) {
    const received = cashReceived();
    const change = received - total;
    const receivedEl = document.getElementById("cashReceived");
    receivedEl.textContent = yen(received);
    receivedEl.classList.toggle("is-typing", Boolean(checkout.cashInput));
    document.getElementById("cashChange").textContent = yen(Math.max(0, change));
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
    const menu = menuById(line.menuId);
    if (!menu || menu.stock < line.qty) {
      alert("在庫が足りない品があります");
      return;
    }
  }

  const stamp = Date.now();
  const items = state.cart.map((line, index) => {
    const menu = menuById(line.menuId);
    menu.stock -= line.qty;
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
  document.getElementById("issuedNumber").textContent = String(order.number);
  document.getElementById("issuedTotal").textContent = `合計 ${yen(order.total)} をお客さまへお伝えください`;
  document.getElementById("issuedPay").textContent = pay.cash
    ? `現金 ／ お預かり ${yen(order.received)} ／ おつり ${yen(order.change)}`
    : `${pay.label} ／ おつりなし`;
  document.getElementById("orderModal").hidden = false;
}

function showTodayTotal() {
  const total = todayOrders().reduce((sum, order) => sum + order.total, 0);
  document.getElementById("salesResult").innerHTML = `
    <p>今日の累計売上</p>
    <div class="big-number">${yen(total)}</div>
    <p>${todayOrders().length}件の受注</p>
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
  const rows = Object.entries(map).sort((a, b) => b[1].total - a[1].total);
  const max = rows.reduce((m, row) => Math.max(m, row[1].total), 0) || 1;
  document.getElementById("salesResult").innerHTML = rows.length ? `
    <p>今日の品目別売上</p>
    ${rows.map(([name, info]) => `
      <div class="bar-row">
        <span>${escapeHtml(name)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round(info.total / max * 100)}%"></div></div>
        <strong>${yen(info.total)}</strong>
      </div>
      <div class="manage-meta">${info.qty}個</div>
    `).join("")}
  ` : `<p class="empty">今日の品目別売上はまだありません</p>`;
}

function showPaySales() {
  const map = {};
  todayOrders().forEach((order) => {
    const key = order.paymentLabel || "未記録";
    if (!map[key]) map[key] = { count: 0, total: 0 };
    map[key].count += 1;
    map[key].total += order.total;
  });
  const rows = Object.entries(map).sort((a, b) => b[1].total - a[1].total);
  const max = rows.reduce((m, row) => Math.max(m, row[1].total), 0) || 1;
  document.getElementById("salesResult").innerHTML = rows.length ? `
    <p>今日の支払い方法別</p>
    ${rows.map(([name, info]) => `
      <div class="bar-row">
        <span>${escapeHtml(name)}（${info.count}件）</span>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round(info.total / max * 100)}%"></div></div>
        <strong>${yen(info.total)}</strong>
      </div>
    `).join("")}
  ` : `<p class="empty">今日の支払いはまだありません</p>`;
}

function showMonthSales() {
  salesPeriod = "month";
  renderSalesChart();
  switchView("sales");
  document.getElementById("salesResult").innerHTML = "";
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
document.getElementById("closePayBtn").addEventListener("click", closeCheckoutToOrder);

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
});
document.querySelectorAll(".sales-period").forEach((btn) => {
  btn.addEventListener("click", () => {
    salesPeriod = btn.dataset.salesPeriod;
    renderSalesChart();
    document.getElementById("salesResult").innerHTML = "";
  });
});

document.getElementById("todayTotalBtn").addEventListener("click", showTodayTotal);
document.getElementById("itemSalesBtn").addEventListener("click", showItemSales);
document.getElementById("paySalesBtn").addEventListener("click", showPaySales);
document.getElementById("monthSalesBtn").addEventListener("click", showMonthSales);

document.getElementById("menuForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const id = document.getElementById("editId").value;
  const payload = {
    name: document.getElementById("itemName").value.trim(),
    price: Number(document.getElementById("itemPrice").value),
    stock: Number(document.getElementById("itemStock").value),
    lowAt: Number(document.getElementById("itemLow").value),
    largeKind: document.getElementById("itemLargeKind").value,
    allowLarge: document.getElementById("itemLargeKind").value !== "none",
  };
  if (!payload.name) return;
  if (id) {
    const menu = menuById(id);
    Object.assign(menu, payload);
  } else {
    state.menus.push({ id: `m${Date.now()}`, ...payload });
  }
  saveState();
  resetForm();
  renderAll();
});

document.getElementById("cancelEditBtn").addEventListener("click", resetForm);

document.getElementById("manageList").addEventListener("click", (event) => {
  const editBtn = event.target.closest("[data-edit]");
  const deleteBtn = event.target.closest("[data-delete]");
  const restockBtn = event.target.closest("[data-restock]");
  const restockApplyBtn = event.target.closest("[data-restock-apply]");
  if (restockBtn) {
    restockMenu(restockBtn.dataset.restock, Number(restockBtn.dataset.amount));
    return;
  }
  if (restockApplyBtn) {
    const input = document.querySelector(`[data-restock-input="${restockApplyBtn.dataset.restockApply}"]`);
    const amount = input ? input.value : 0;
    restockMenu(restockApplyBtn.dataset.restockApply, amount);
    if (input) input.value = "";
    return;
  }
  if (editBtn) {
    const menu = menuById(editBtn.dataset.edit);
    document.getElementById("editId").value = menu.id;
    document.getElementById("itemName").value = menu.name;
    document.getElementById("itemPrice").value = menu.price;
    document.getElementById("itemStock").value = menu.stock;
    document.getElementById("itemLow").value = menu.lowAt;
    document.getElementById("itemLargeKind").value = largeKindOf(menu);
    document.getElementById("saveMenuBtn").textContent = "変更を保存";
    document.getElementById("cancelEditBtn").hidden = false;
    switchView("menu");
  }
  if (deleteBtn && confirm("このメニューを削除しますか？")) {
    state.menus = state.menus.filter((menu) => menu.id !== deleteBtn.dataset.delete);
    state.cart = state.cart.filter((line) => line.menuId !== deleteBtn.dataset.delete);
    saveState();
    renderAll();
  }
});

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

updateInstallBanner();

renderAll();
