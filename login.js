const AUTH_STORAGE_ID = "okaikei-auth-login-id";
const AUTH_STORAGE_PASS = "okaikei-auth-password";
let deferredInstallPrompt = null;

function showLoginError(message) {
  const el = document.getElementById("loginError");
  if (!el) return;
  if (!message) {
    el.hidden = true;
    el.textContent = "";
    return;
  }
  el.hidden = false;
  el.textContent = message;
}

async function submitLogin(loginId, password, remember) {
  const res = await fetch("./auth/login.php", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "same-origin",
    body: JSON.stringify({ login_id: loginId, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || "ログインできませんでした");
  }
  if (remember) {
    localStorage.setItem(AUTH_STORAGE_ID, loginId);
    localStorage.setItem(AUTH_STORAGE_PASS, password);
  }
  window.location.href = data.redirect || "index.php";
}

document.getElementById("loginForm")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  showLoginError("");
  const loginId = document.getElementById("loginId")?.value.trim() || "";
  const password = document.getElementById("loginPassword")?.value || "";
  const btn = document.getElementById("loginSubmitBtn");
  if (btn) btn.disabled = true;
  try {
    await submitLogin(loginId, password, true);
  } catch (error) {
    showLoginError(error.message || "ログインできませんでした");
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById("togglePasswordBtn")?.addEventListener("click", () => {
  const input = document.getElementById("loginPassword");
  const btn = document.getElementById("togglePasswordBtn");
  if (!input || !btn) return;
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  btn.textContent = show ? "隠す" : "表示";
  btn.setAttribute("aria-pressed", show ? "true" : "false");
});

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredInstallPrompt = event;
  const btn = document.getElementById("installAppBtn");
  if (btn) btn.hidden = false;
});

document.getElementById("installAppBtn")?.addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
});

document.getElementById("installIosBtn")?.addEventListener("click", () => {
  const modal = document.getElementById("installHelpModal");
  if (modal) modal.hidden = false;
});

document.getElementById("closeInstallHelpBtn")?.addEventListener("click", () => {
  const modal = document.getElementById("installHelpModal");
  if (modal) modal.hidden = true;
});

(async () => {
  const savedId = localStorage.getItem(AUTH_STORAGE_ID);
  const savedPass = localStorage.getItem(AUTH_STORAGE_PASS);
  if (savedId) {
    const idInput = document.getElementById("loginId");
    if (idInput) idInput.value = savedId;
  }
  if (savedPass) {
    const passInput = document.getElementById("loginPassword");
    if (passInput) passInput.value = savedPass;
  }
  if (savedId && savedPass) {
    try {
      await submitLogin(savedId, savedPass, true);
    } catch {
      showLoginError("");
    }
  }
})();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("./service-worker.js", { scope: "./" }).catch(() => {});
}