(() => {
  "use strict";

  const STORAGE_KEY = "sites";
  const LANG_STORAGE_KEY = "uiLang";

  const TRANSLATIONS = Object.freeze({
    en: Object.freeze({
      langSwitchAria: "Interface language",
      restrictedTitle: "Browser-protected page",
      restrictedDesc:
        "System pages (chrome://, edge://) and extension stores do not allow any extension to run or modify styles.",
      isolationActive: "Isolation active — no site access",
      isolationGranted: "Access granted to this domain only",
      toggleDomainTitle: "Enable or disable dark theme for this domain",
      domainToggleLabel: "Dark theme on this domain",
      nativeDarkBanner: "Built-in dark theme detected — conversion paused.",
      forceDarkTitle: "Force dark theme",
      forceDarkSubtitle: "Override built-in dark theme auto-detection",
      conversionModeTitle: "Conversion mode",
      modeSmart: "Smart (DOM/CSS)",
      modeInvert: "Fast filter (Invert)",
      brightnessLabel: "Brightness",
      contrastLabel: "Contrast",
      sepiaLabel: "Warmth (Sepia)",
      resetSlidersBtn: "Reset to default values",
      permissionsDrawerLabel: "Granted domain permissions",
      emptyPermissions: "No domain permissions granted — full isolation.",
      broadPermission: "Broad permission (granted in browser)",
      permActive: "Active",
      permPaused: "Paused",
      revokeBtn: "Revoke",
      errUpdateFailed: "Failed to update settings.",
      errPermDenied: "Permission was not granted for this domain."
    }),
    pl: Object.freeze({
      langSwitchAria: "Język interfejsu",
      restrictedTitle: "Strona chroniona przez przeglądarkę",
      restrictedDesc:
        "Na stronach systemowych (chrome://, edge://) oraz w sklepach z rozszerzeniami żadne rozszerzenie nie może działać ani modyfikować wyglądu.",
      isolationActive: "Izolacja aktywna — brak dostępu",
      isolationGranted: "Dostęp przyznany tylko tej domenie",
      toggleDomainTitle: "Włącz lub wyłącz ciemny motyw dla tej domeny",
      domainToggleLabel: "Ciemny motyw na tej domenie",
      nativeDarkBanner: "Wykryto wbudowany ciemny motyw strony — konwersja wstrzymana.",
      forceDarkTitle: "Wymuś ciemny motyw",
      forceDarkSubtitle: "Ignoruj auto-detekcję wbudowanego motywu",
      conversionModeTitle: "Tryb konwersji",
      modeSmart: "Inteligentny (DOM/CSS)",
      modeInvert: "Szybki filtr (Invert)",
      brightnessLabel: "Jasność",
      contrastLabel: "Kontrast",
      sepiaLabel: "Ocieplenie barw",
      resetSlidersBtn: "Przywróć domyślne parametry",
      permissionsDrawerLabel: "Przyznane uprawnienia domen",
      emptyPermissions: "Brak przyznanych uprawnień — pełna izolacja.",
      broadPermission: "Uprawnienie szerokie (nadane w przeglądarce)",
      permActive: "Aktywny",
      permPaused: "Wstrzymany",
      revokeBtn: "Cofnij",
      errUpdateFailed: "Nie udało się zaktualizować ustawień.",
      errPermDenied: "Nie przyznano uprawnienia dla tej domeny."
    })
  });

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

  // DOM References
  const elLangSwitch = document.getElementById("lang-switch");
  const elLangEn = document.getElementById("lang-en");
  const elLangPl = document.getElementById("lang-pl");
  const elRestrictedView = document.getElementById("restricted-view");
  const elMainView = document.getElementById("main-view");
  const elDomainName = document.getElementById("domain-name");
  const elIsolationBadge = document.getElementById("isolation-badge");
  const elSwitchDomainLabel = document.getElementById("switch-domain-label");
  const elToggleEnabled = document.getElementById("toggle-enabled");
  const elStatusError = document.getElementById("status-error");
  const elNativeDarkBanner = document.getElementById("native-dark-banner");
  const elDomainControls = document.getElementById("domain-controls");
  const elToggleForceDark = document.getElementById("toggle-force-dark");
  const elModeGroup = document.getElementById("mode-group");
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

  // Always default to English unless the user explicitly persisted "pl".
  let currentLang = "en";
  let currentErrorKey = null;
  let target = { restricted: true, hostname: "", matchPattern: "", tabId: null };
  let siteSettings = { ...DEFAULT_SETTINGS };
  let hasHostPermission = false;
  let detectedNativeDark = false;
  let sliderTimer = null;

  function t(key) {
    return TRANSLATIONS[currentLang]?.[key] || TRANSLATIONS.en[key] || key;
  }

  function showError(errorKey) {
    currentErrorKey = errorKey || null;
    if (!currentErrorKey) {
      elStatusError.hidden = true;
      elStatusError.textContent = "";
      return;
    }
    elStatusError.textContent = t(currentErrorKey);
    elStatusError.hidden = false;
  }

  function applyTranslations() {
    document.documentElement.lang = currentLang;

    const isPolish = currentLang === "pl";
    elLangEn.classList.toggle("is-active", !isPolish);
    elLangEn.setAttribute("aria-pressed", String(!isPolish));
    elLangPl.classList.toggle("is-active", isPolish);
    elLangPl.setAttribute("aria-pressed", String(isPolish));

    const nodes = document.querySelectorAll("[data-i18n]");
    for (const node of nodes) {
      const key = node.getAttribute("data-i18n");
      if (key) {
        node.textContent = t(key);
      }
    }

    elLangSwitch.setAttribute("aria-label", t("langSwitchAria"));
    elSwitchDomainLabel.title = t("toggleDomainTitle");
    elToggleEnabled.setAttribute("aria-label", t("domainToggleLabel"));
    elToggleForceDark.setAttribute("aria-label", t("forceDarkTitle"));
    elModeGroup.setAttribute("aria-label", t("conversionModeTitle"));
  }

  async function setLanguage(lang) {
    const nextLang = lang === "pl" ? "pl" : "en";
    currentLang = nextLang;
    applyTranslations();
    renderState();
    showError(currentErrorKey);
    await renderPermissionsDrawer();

    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        await chrome.storage.local.set({ [LANG_STORAGE_KEY]: currentLang });
      }
    } catch {
      // Ignore storage write errors in restricted contexts.
    }
  }

  // Export pure URL and language helpers for automated diagnostics.
  window.__TDM_POPUP_UTILS__ = {
    isRestrictedUrl,
    parseTabTarget,
    parseOriginPattern,
    getLanguage: () => currentLang,
    setLanguage
  };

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
      elIsolationBadge.textContent = t("isolationGranted");
      elIsolationBadge.className = "pill pill-granted";
    } else {
      elIsolationBadge.textContent = t("isolationActive");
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
      if (typeof chrome !== "undefined" && chrome.permissions) {
        const perms = await chrome.permissions.getAll();
        origins = Array.isArray(perms?.origins) ? perms.origins : [];
      }
    } catch {
      origins = [];
    }

    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        const data = await chrome.storage.local.get(STORAGE_KEY);
        sites = data?.[STORAGE_KEY] && typeof data[STORAGE_KEY] === "object"
          ? data[STORAGE_KEY]
          : {};
      }
    } catch {
      sites = {};
    }

    const sorted = [...new Set(origins)].sort();
    elPermittedCount.textContent = String(sorted.length);
    elPermittedList.replaceChildren();

    if (sorted.length === 0) {
      const empty = document.createElement("p");
      empty.className = "empty-note";
      empty.textContent = t("emptyPermissions");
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
        badgeEl.textContent = t("broadPermission");
      } else {
        const siteCfg = sites[parsed.hostname];
        badgeEl.textContent = siteCfg?.enabled
          ? `${t("permActive")} · ${siteCfg.mode === "invert" ? "Invert" : "DOM/CSS"}`
          : t("permPaused");
      }

      info.appendChild(hostEl);
      info.appendChild(badgeEl);
      item.appendChild(info);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-revoke";
      btn.textContent = t("revokeBtn");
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
      showError("errUpdateFailed");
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

  elLangEn.addEventListener("click", () => {
    setLanguage("en");
  });

  elLangPl.addEventListener("click", () => {
    setLanguage("pl");
  });

  elToggleEnabled.addEventListener("change", async () => {
    showError(null);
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
        showError("errPermDenied");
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
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        const stored = await chrome.storage.local.get(LANG_STORAGE_KEY);
        currentLang = stored?.[LANG_STORAGE_KEY] === "pl" ? "pl" : "en";
      }
    } catch {
      currentLang = "en";
    }

    applyTranslations();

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
