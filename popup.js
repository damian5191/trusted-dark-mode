(() => {
  "use strict";

  const STORAGE_KEY = "sites";

  const RESTRICTED_PROTOCOLS = new Set([
    "chrome:",
    "edge:",
    "extension:",
    "chrome-extension:",
    "about:",
    "devtools:",
    "view-source:",
    "data:",
    "javascript:",
    "blob:"
  ]);

  const DEFAULT_SETTINGS = Object.freeze({
    enabled: false,
    mode: "smart",
    forceDark: false,
    brightness: 100,
    contrast: 100,
    sepia: 0
  });

  function isRestrictedUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") return true;
    let url;
    try {
      url = new URL(rawUrl);
    } catch {
      return true;
    }

    if (RESTRICTED_PROTOCOLS.has(url.protocol)) return true;
    if (url.protocol !== "http:" && url.protocol !== "https:") return true;

    const host = url.hostname.toLowerCase();
    const path = url.pathname.toLowerCase();

    if (host === "chromewebstore.google.com") return true;
    if (host === "chrome.google.com" && path.startsWith("/webstore")) return true;
    if (host === "microsoftedge.microsoft.com" && path.startsWith("/addons")) return true;

    return false;
  }

  function parseTabTarget(rawUrl, tabId = null) {
    if (isRestrictedUrl(rawUrl)) {
      return { restricted: true, hostname: "", matchPattern: "", tabId };
    }
    try {
      const url = new URL(rawUrl);
      const hostname = url.hostname.toLowerCase();
      if (!hostname || hostname.includes("*")) {
        return { restricted: true, hostname: "", matchPattern: "", tabId };
      }
      return {
        restricted: false,
        hostname,
        matchPattern: `${url.protocol}//${hostname}/*`,
        tabId
      };
    } catch {
      return { restricted: true, hostname: "", matchPattern: "", tabId };
    }
  }

  function parseOriginPattern(pattern) {
    if (!pattern || typeof pattern !== "string") return null;
    const match = pattern.match(/^(https?):\/\/([^/*]+)\/\*$/i);
    if (!match) return null;
    const protocol = match[1].toLowerCase();
    const hostname = match[2].toLowerCase();
    if (!hostname || hostname === "*" || hostname.includes("*")) return null;
    return {
      protocol: `${protocol}:`,
      hostname,
      matchPattern: `${protocol}://${hostname}/*`
    };
  }

  // Export pure URL helpers for automated diagnostics.
  window.__TDM_POPUP_UTILS__ = {
    isRestrictedUrl,
    parseTabTarget,
    parseOriginPattern
  };

  // DOM References
  const elRestrictedView = document.getElementById("restricted-view");
  const elMainView = document.getElementById("main-view");
  const elDomainName = document.getElementById("domain-name");
  const elIsolationBadge = document.getElementById("isolation-badge");
  const elToggleEnabled = document.getElementById("toggle-enabled");
  const elStatusError = document.getElementById("status-error");
  const elNativeDarkBanner = document.getElementById("native-dark-banner");
  const elDomainControls = document.getElementById("domain-controls");
  const elToggleForceDark = document.getElementById("toggle-force-dark");
  const elModeSmart = document.getElementById("mode-smart");
  const elModeInvert = document.getElementById("mode-invert");
  const elSliderBrightness = document.getElementById("slider-brightness");
  const elSliderContrast = document.getElementById("slider-contrast");
  const elSliderSepia = document.getElementById("slider-sepia");
  const elValBrightness = document.getElementById("val-brightness");
  const elValContrast = document.getElementById("val-contrast");
  const elValSepia = document.getElementById("val-sepia");
  const elBtnReset = document.getElementById("btn-reset-sliders");
  const elPermittedCount = document.getElementById("permitted-count");
  const elPermittedList = document.getElementById("permitted-list");

  let target = { restricted: true, hostname: "", matchPattern: "", tabId: null };
  let siteSettings = { ...DEFAULT_SETTINGS };
  let hasHostPermission = false;
  let detectedNativeDark = false;
  let sliderTimer = null;

  function showError(text) {
    if (!text) {
      elStatusError.hidden = true;
      elStatusError.textContent = "";
      return;
    }
    elStatusError.textContent = text;
    elStatusError.hidden = false;
  }

  function updateSliderLabels() {
    elValBrightness.textContent = `${elSliderBrightness.value}%`;
    elValContrast.textContent = `${elSliderContrast.value}%`;
    elValSepia.textContent = `${elSliderSepia.value}%`;
  }

  function renderModeButtons(mode) {
    const isInvert = mode === "invert";
    elModeSmart.classList.toggle("is-active", !isInvert);
    elModeSmart.setAttribute("aria-pressed", String(!isInvert));
    elModeInvert.classList.toggle("is-active", isInvert);
    elModeInvert.setAttribute("aria-pressed", String(isInvert));
  }

  function renderState() {
    if (target.restricted) {
      elRestrictedView.hidden = false;
      elMainView.hidden = true;
      return;
    }

    elRestrictedView.hidden = true;
    elMainView.hidden = false;
    elDomainName.textContent = target.hostname;

    const isActive = Boolean(siteSettings.enabled && hasHostPermission);
    elToggleEnabled.checked = isActive;

    if (hasHostPermission) {
      elIsolationBadge.textContent = "Dostęp przyznany tylko tej domenie";
      elIsolationBadge.className = "pill pill-granted";
    } else {
      elIsolationBadge.textContent = "Izolacja aktywna — brak dostępu";
      elIsolationBadge.className = "pill pill-isolated";
    }

    elDomainControls.classList.toggle("is-disabled", !isActive);
    elToggleForceDark.checked = Boolean(siteSettings.forceDark);
    renderModeButtons(siteSettings.mode);

    elSliderBrightness.value = String(siteSettings.brightness);
    elSliderContrast.value = String(siteSettings.contrast);
    elSliderSepia.value = String(siteSettings.sepia);
    updateSliderLabels();

    elNativeDarkBanner.hidden = !(
      isActive &&
      detectedNativeDark &&
      !siteSettings.forceDark
    );
  }

  async function renderPermissionsDrawer() {
    let origins = [];
    let sites = {};

    try {
      const perms = await chrome.permissions.getAll();
      origins = Array.isArray(perms?.origins) ? perms.origins : [];
    } catch {
      origins = [];
    }

    try {
      const data = await chrome.storage.local.get(STORAGE_KEY);
      sites = data?.[STORAGE_KEY] && typeof data[STORAGE_KEY] === "object"
        ? data[STORAGE_KEY]
        : {};
    } catch {
      sites = {};
    }

    const sorted = [...new Set(origins)].sort();
    elPermittedCount.textContent = String(sorted.length);
    elPermittedList.innerHTML = "";

    if (sorted.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-note";
      empty.textContent = "Brak przyznanych uprawnień — pełna izolacja.";
      elPermittedList.appendChild(empty);
      return;
    }

    for (const origin of sorted) {
      const parsed = parseOriginPattern(origin);
      const item = document.createElement("div");
      item.className = "perm-item";

      const info = document.createElement("div");
      info.className = "perm-info";

      const hostEl = document.createElement("div");
      hostEl.className = "perm-host";
      hostEl.textContent = parsed ? `${parsed.protocol}//${parsed.hostname}` : origin;
      hostEl.title = origin;

      const badgeEl = document.createElement("div");
      badgeEl.className = "perm-badge";
      if (!parsed) {
        badgeEl.textContent = "Uprawnienie szerokie (nadane w przeglądarce)";
      } else {
        const siteCfg = sites[parsed.hostname];
        badgeEl.textContent = siteCfg?.enabled
          ? `Aktywny · ${siteCfg.mode === "invert" ? "Invert" : "DOM/CSS"}`
          : "Wstrzymany";
      }

      info.appendChild(hostEl);
      info.appendChild(badgeEl);
      item.appendChild(info);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-revoke";
      btn.textContent = "Cofnij";
      btn.addEventListener("click", async () => {
        btn.disabled = true;
        if (parsed) {
          await chrome.runtime.sendMessage({
            type: "TDM_DISABLE_SITE",
            hostname: parsed.hostname,
            matchPattern: parsed.matchPattern,
            tabId: parsed.matchPattern === target.matchPattern ? target.tabId : null,
            revokePermission: true
          });
        } else {
          try {
            await chrome.permissions.remove({ origins: [origin] });
          } catch {
            // Browser may block revoking default/mandatory patterns.
          }
        }
        await refreshPopupState();
      });

      item.appendChild(btn);
      elPermittedList.appendChild(item);
    }
  }

  async function queryTabStatus(retries = 3) {
    if (target.restricted || typeof target.tabId !== "number") {
      detectedNativeDark = false;
      return;
    }

    for (let attempt = 0; attempt < retries; attempt += 1) {
      try {
        const status = await chrome.tabs.sendMessage(target.tabId, {
          type: "TDM_GET_STATUS"
        });
        if (status && typeof status.detectedNativeDark === "boolean") {
          detectedNativeDark = status.detectedNativeDark;
          return;
        }
      } catch {
        if (attempt < retries - 1) {
          await new Promise((resolve) => setTimeout(resolve, 120));
        }
      }
    }
    detectedNativeDark = false;
  }

  async function refreshPopupState() {
    if (!target.restricted) {
      try {
        hasHostPermission = await chrome.permissions.contains({
          origins: [target.matchPattern]
        });
      } catch {
        hasHostPermission = false;
      }

      try {
        const data = await chrome.storage.local.get(STORAGE_KEY);
        const saved = data?.[STORAGE_KEY]?.[target.hostname];
        siteSettings = saved
          ? {
              enabled: Boolean(saved.enabled),
              mode: saved.mode === "invert" ? "invert" : "smart",
              forceDark: Boolean(saved.forceDark),
              brightness: Number.isFinite(Number(saved.brightness))
                ? Number(saved.brightness)
                : 100,
              contrast: Number.isFinite(Number(saved.contrast))
                ? Number(saved.contrast)
                : 100,
              sepia: Number.isFinite(Number(saved.sepia))
                ? Number(saved.sepia)
                : 0
            }
          : { ...DEFAULT_SETTINGS };
      } catch {
        siteSettings = { ...DEFAULT_SETTINGS };
      }

      if (hasHostPermission && siteSettings.enabled) {
        await queryTabStatus(2);
      } else {
        detectedNativeDark = false;
      }
    }

    renderState();
    await renderPermissionsDrawer();
  }

  async function sendPatch(patch) {
    if (target.restricted) return;
    siteSettings = { ...siteSettings, ...patch };
    renderState();
    try {
      const response = await chrome.runtime.sendMessage({
        type: "TDM_UPDATE_SETTINGS",
        hostname: target.hostname,
        patch,
        tabId: target.tabId
      });
      if (response?.settings) {
        siteSettings = { ...siteSettings, ...response.settings };
      }
      await queryTabStatus(2);
      renderState();
      await renderPermissionsDrawer();
    } catch {
      showError("Nie udało się zaktualizować ustawień.");
    }
  }

  function scheduleSliderUpdate() {
    updateSliderLabels();
    if (sliderTimer !== null) clearTimeout(sliderTimer);
    sliderTimer = setTimeout(() => {
      sliderTimer = null;
      sendPatch({
        brightness: Number(elSliderBrightness.value),
        contrast: Number(elSliderContrast.value),
        sepia: Number(elSliderSepia.value)
      });
    }, 35);
  }

  // --- Event Handlers ---

  elToggleEnabled.addEventListener("change", async () => {
    showError("");
    if (target.restricted) {
      elToggleEnabled.checked = false;
      return;
    }

    if (elToggleEnabled.checked) {
      // CRITICAL: chrome.permissions.request MUST be called synchronously before any await
      // so neither Chrome nor Microsoft Edge drops the user gesture.
      const permPromise = chrome.permissions.request({
        origins: [target.matchPattern]
      });
      let granted = false;
      try {
        granted = await permPromise;
      } catch {
        granted = false;
      }

      if (!granted) {
        elToggleEnabled.checked = false;
        showError("Nie przyznano uprawnienia dla tej domeny.");
        return;
      }

      await chrome.runtime.sendMessage({
        type: "TDM_ENABLE_SITE",
        hostname: target.hostname,
        matchPattern: target.matchPattern,
        tabId: target.tabId
      });
      await refreshPopupState();
      await queryTabStatus(4);
      renderState();
    } else {
      await chrome.runtime.sendMessage({
        type: "TDM_DISABLE_SITE",
        hostname: target.hostname,
        matchPattern: target.matchPattern,
        tabId: target.tabId,
        revokePermission: true
      });
      await refreshPopupState();
    }
  });

  elToggleForceDark.addEventListener("change", () => {
    sendPatch({ forceDark: elToggleForceDark.checked });
  });

  elModeSmart.addEventListener("click", () => {
    if (siteSettings.mode !== "smart") {
      sendPatch({ mode: "smart" });
    }
  });

  elModeInvert.addEventListener("click", () => {
    if (siteSettings.mode !== "invert") {
      sendPatch({ mode: "invert" });
    }
  });

  elSliderBrightness.addEventListener("input", scheduleSliderUpdate);
  elSliderContrast.addEventListener("input", scheduleSliderUpdate);
  elSliderSepia.addEventListener("input", scheduleSliderUpdate);

  elBtnReset.addEventListener("click", () => {
    sendPatch({ brightness: 100, contrast: 100, sepia: 0 });
  });

  async function init() {
    if (typeof chrome === "undefined" || !chrome.tabs) {
      target = { restricted: true, hostname: "", matchPattern: "", tabId: null };
      renderState();
      return;
    }

    try {
      const [activeTab] = await chrome.tabs.query({
        active: true,
        currentWindow: true
      });
      target = parseTabTarget(activeTab?.url || "", activeTab?.id ?? null);
    } catch {
      target = { restricted: true, hostname: "", matchPattern: "", tabId: null };
    }

    await refreshPopupState();
  }

  init();
})();
