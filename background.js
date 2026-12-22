"use strict";

/**
 * Trusted Dark Mode — Service Worker (Chrome & Microsoft Edge MV3)
 *
 * Manages per-domain optional host permissions, serialized dynamic content
 * script registration, live tab injection/teardown, and toolbar badge state.
 * Zero network requests, zero telemetry, zero external dependencies.
 */

const CONTENT_SCRIPT_ID = "tdm-content-scripts";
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
  enabled: true,
  mode: "smart",
  forceDark: false,
  brightness: 100,
  contrast: 100,
  sepia: 0
});

const BADGE_STYLES = Object.freeze({
  ON: { text: "ON", color: "#2563eb" },
  AUTO_SKIP: { text: "AUTO", color: "#4b5563" },
  OFF: { text: "", color: "#4b5563" }
});

/**
 * Returns true if the URL belongs to a browser-internal page or extension store
 * where neither Chrome nor Microsoft Edge permits content script injection.
 */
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

/**
 * Builds a Chrome/Edge-safe match pattern from a URL.
 * Match patterns forbid :port in the host segment, so url.hostname is used.
 */
function buildMatchPattern(rawUrl) {
  if (isRestrictedUrl(rawUrl)) return null;
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.toLowerCase();
    if (!hostname || hostname.includes("*")) return null;
    return {
      protocol: url.protocol,
      hostname,
      matchPattern: `${url.protocol}//${hostname}/*`
    };
  } catch {
    return null;
  }
}

/**
 * Parses a concrete origin match pattern (http|https://host/*).
 * Explicitly rejects wildcard hosts such as "<all_urls>" or wildcard schemes so
 * granting broad site access via browser UI never mass-enables every domain.
 */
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

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function normalizeSite(raw) {
  const input = raw && typeof raw === "object" ? raw : {};
  const origins = Array.isArray(input.origins)
    ? Array.from(
        new Set(
          input.origins
            .map((p) => parseOriginPattern(p)?.matchPattern || null)
            .filter(Boolean)
        )
      )
    : [];

  return {
    enabled: Boolean(input.enabled),
    origins,
    mode: input.mode === "invert" ? "invert" : "smart",
    forceDark: Boolean(input.forceDark),
    brightness: clampNumber(input.brightness, 70, 130, DEFAULT_SETTINGS.brightness),
    contrast: clampNumber(input.contrast, 70, 130, DEFAULT_SETTINGS.contrast),
    sepia: clampNumber(input.sepia, 0, 60, DEFAULT_SETTINGS.sepia)
  };
}

function sanitizePatch(patch) {
  const src = patch && typeof patch === "object" ? patch : {};
  const clean = {};
  if ("mode" in src) {
    clean.mode = src.mode === "invert" ? "invert" : "smart";
  }
  if ("forceDark" in src) {
    clean.forceDark = Boolean(src.forceDark);
  }
  if ("brightness" in src) {
    clean.brightness = clampNumber(src.brightness, 70, 130, DEFAULT_SETTINGS.brightness);
  }
  if ("contrast" in src) {
    clean.contrast = clampNumber(src.contrast, 70, 130, DEFAULT_SETTINGS.contrast);
  }
  if ("sepia" in src) {
    clean.sepia = clampNumber(src.sepia, 0, 60, DEFAULT_SETTINGS.sepia);
  }
  return clean;
}

async function getSites() {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const raw = result && result[STORAGE_KEY];
  if (!raw || typeof raw !== "object") return {};
  return raw;
}

async function saveSites(sites) {
  await chrome.storage.local.set({ [STORAGE_KEY]: sites });
}

async function setTabBadge(tabId, state) {
  if (typeof tabId !== "number" || tabId < 0) return;
  const spec = BADGE_STYLES[state] || BADGE_STYLES.OFF;
  try {
    await chrome.action.setBadgeText({ tabId, text: spec.text });
    if (spec.text) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color: spec.color });
      if (typeof chrome.action.setBadgeTextColor === "function") {
        await chrome.action.setBadgeTextColor({ tabId, color: "#ffffff" });
      }
    }
  } catch {
    // Tab may have been closed before badge update ran.
  }
}

async function findMatchingTabs(origins, extraTabId) {
  const tabMap = new Map();
  const uniqueOrigins = Array.from(new Set(origins.filter(Boolean)));

  for (const pattern of uniqueOrigins) {
    try {
      const tabs = await chrome.tabs.query({ url: pattern });
      for (const tab of tabs) {
        if (typeof tab.id === "number" && !isRestrictedUrl(tab.url)) {
          tabMap.set(tab.id, tab);
        }
      }
    } catch {
      // Ignore query errors for revoked/invalid patterns.
    }
  }

  if (typeof extraTabId === "number" && extraTabId >= 0 && !tabMap.has(extraTabId)) {
    try {
      const tab = await chrome.tabs.get(extraTabId);
      if (tab && !isRestrictedUrl(tab.url)) {
        tabMap.set(tab.id, tab);
      }
    } catch {
      // Ignore if tab no longer exists.
    }
  }

  return Array.from(tabMap.values());
}

/**
 * Serialized queue for dynamic content script registration to avoid
 * concurrent "Duplicate script ID" races in Chrome and Edge.
 */
let syncChain = Promise.resolve();

function queueSyncScripts() {
  syncChain = syncChain.then(syncRegisteredScripts, syncRegisteredScripts);
  return syncChain;
}

async function syncRegisteredScripts() {
  try {
    const sites = await getSites();
    const candidateOrigins = new Set();

    for (const rawSite of Object.values(sites)) {
      const site = normalizeSite(rawSite);
      if (!site.enabled) continue;
      for (const origin of site.origins) {
        candidateOrigins.add(origin);
      }
    }

    const validPatterns = [];
    for (const origin of candidateOrigins) {
      try {
        const hasPermission = await chrome.permissions.contains({ origins: [origin] });
        if (hasPermission) {
          validPatterns.push(origin);
        }
      } catch {
        // Ignore malformed pattern entries.
      }
    }

    const existing = await chrome.scripting.getRegisteredContentScripts({
      ids: [CONTENT_SCRIPT_ID]
    });

    if (validPatterns.length === 0) {
      if (existing.length > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: [CONTENT_SCRIPT_ID] });
      }
      return;
    }

    const scriptDef = {
      id: CONTENT_SCRIPT_ID,
      js: ["content.js"],
      matches: validPatterns,
      runAt: "document_start",
      persistAcrossSessions: true
    };

    if (existing.length > 0) {
      await chrome.scripting.updateContentScripts([scriptDef]);
    } else {
      await chrome.scripting.registerContentScripts([scriptDef]);
    }
  } catch (err) {
    console.warn("[TDM] syncRegisteredScripts failed:", err);
  }
}

async function enableSite({ hostname, matchPattern, tabId }) {
  const parsed = parseOriginPattern(matchPattern);
  if (!parsed) {
    return { ok: false, error: "INVALID_ORIGIN" };
  }
  const normalizedHost = (hostname || parsed.hostname).toLowerCase();

  let hasPerm = false;
  try {
    hasPerm = await chrome.permissions.contains({ origins: [parsed.matchPattern] });
  } catch {
    hasPerm = false;
  }
  if (!hasPerm) {
    return { ok: false, error: "PERMISSION_MISSING" };
  }

  const sites = await getSites();
  const current = normalizeSite(sites[normalizedHost]);
  const origins = Array.from(new Set([...current.origins, parsed.matchPattern]));

  const updated = {
    ...DEFAULT_SETTINGS,
    ...current,
    enabled: true,
    origins
  };
  sites[normalizedHost] = updated;
  await saveSites(sites);
  await queueSyncScripts();

  const tabs = await findMatchingTabs([parsed.matchPattern], tabId);
  for (const tab of tabs) {
    const tabTarget = buildMatchPattern(tab.url);
    if (tabTarget && tabTarget.hostname !== normalizedHost) continue;

    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ["content.js"]
      });
    } catch {
      // Tab might not be scriptable (e.g., PDF viewer or discarded tab).
      continue;
    }

    try {
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: "TDM_APPLY",
        settings: updated
      });
      if (response && typeof response.detectedNativeDark === "boolean") {
        const badgeState =
          response.detectedNativeDark && !updated.forceDark ? "AUTO_SKIP" : "ON";
        await setTabBadge(tab.id, badgeState);
      } else {
        await setTabBadge(tab.id, "ON");
      }
    } catch {
      await setTabBadge(tab.id, "ON");
    }
  }

  return { ok: true, settings: updated };
}

async function disableSite({ hostname, matchPattern, tabId, revokePermission = true }) {
  const parsed = matchPattern ? parseOriginPattern(matchPattern) : null;
  const normalizedHost = (hostname || parsed?.hostname || "").toLowerCase();
  if (!normalizedHost) {
    return { ok: false, error: "INVALID_HOST" };
  }

  const sites = await getSites();
  const current = normalizeSite(sites[normalizedHost]);

  const originsToRemove = parsed
    ? [parsed.matchPattern]
    : [...current.origins];

  const remainingOrigins = current.origins.filter(
    (origin) => !originsToRemove.includes(origin)
  );

  const updated = {
    ...DEFAULT_SETTINGS,
    ...current,
    enabled: false,
    origins: revokePermission ? remainingOrigins : current.origins
  };
  sites[normalizedHost] = updated;
  await saveSites(sites);

  // Notify live tabs BEFORE revoking permission so content.js cleanly restores the DOM.
  const tabs = await findMatchingTabs(
    originsToRemove.length > 0 ? originsToRemove : current.origins,
    tabId
  );
  for (const tab of tabs) {
    const tabTarget = buildMatchPattern(tab.url);
    if (tabTarget && tabTarget.hostname !== normalizedHost) continue;
    try {
      await chrome.tabs.sendMessage(tab.id, {
        type: "TDM_APPLY",
        settings: updated
      });
    } catch {
      // Content script might not be loaded in this tab.
    }
    await setTabBadge(tab.id, "OFF");
  }

  if (revokePermission && originsToRemove.length > 0) {
    try {
      await chrome.permissions.remove({ origins: originsToRemove });
    } catch {
      // Permission might already have been removed via browser settings.
    }
  }

  await queueSyncScripts();
  return { ok: true, settings: updated };
}

async function updateSiteSettings({ hostname, patch, tabId }) {
  const normalizedHost = (hostname || "").toLowerCase();
  if (!normalizedHost) {
    return { ok: false, error: "INVALID_HOST" };
  }

  const sites = await getSites();
  const current = normalizeSite(sites[normalizedHost]);
  const updated = {
    ...DEFAULT_SETTINGS,
    ...current,
    ...sanitizePatch(patch)
  };
  sites[normalizedHost] = updated;
  await saveSites(sites);

  const tabs = await findMatchingTabs(updated.origins, tabId);
  for (const tab of tabs) {
    const tabTarget = buildMatchPattern(tab.url);
    if (tabTarget && tabTarget.hostname !== normalizedHost) continue;
    try {
      const response = await chrome.tabs.sendMessage(tab.id, {
        type: "TDM_APPLY",
        settings: updated
      });
      if (!updated.enabled) {
        await setTabBadge(tab.id, "OFF");
      } else if (response && response.detectedNativeDark && !updated.forceDark) {
        await setTabBadge(tab.id, "AUTO_SKIP");
      } else {
        await setTabBadge(tab.id, "ON");
      }
    } catch {
      // Content script may not yet be injected on an inactive tab.
    }
  }

  return { ok: true, settings: updated };
}

async function refreshBadgeForTab(tabId, rawUrl) {
  if (typeof tabId !== "number" || tabId < 0) return;

  let url = rawUrl;
  if (!url) {
    try {
      const tab = await chrome.tabs.get(tabId);
      url = tab?.url;
    } catch {
      return;
    }
  }

  const target = buildMatchPattern(url);
  if (!target) {
    await setTabBadge(tabId, "OFF");
    return;
  }

  const sites = await getSites();
  const rawSite = sites[target.hostname];
  if (!rawSite) {
    await setTabBadge(tabId, "OFF");
    return;
  }

  const site = normalizeSite(rawSite);
  if (!site.enabled) {
    await setTabBadge(tabId, "OFF");
    return;
  }

  let hasPerm = false;
  try {
    hasPerm = await chrome.permissions.contains({ origins: [target.matchPattern] });
  } catch {
    hasPerm = false;
  }
  if (!hasPerm) {
    await setTabBadge(tabId, "OFF");
    return;
  }

  try {
    const status = await chrome.tabs.sendMessage(tabId, { type: "TDM_GET_STATUS" });
    if (status && status.detectedNativeDark && !site.forceDark) {
      await setTabBadge(tabId, "AUTO_SKIP");
      return;
    }
    if (status && status.applied) {
      await setTabBadge(tabId, "ON");
      return;
    }
  } catch {
    // Content script not running in this tab yet.
  }

  await setTabBadge(tabId, "OFF");
}

// --- Lifecycle & Permission Event Listeners ---

chrome.runtime.onInstalled.addListener(() => {
  queueSyncScripts();
});

chrome.runtime.onStartup.addListener(() => {
  queueSyncScripts();
});

chrome.permissions.onAdded.addListener(async (permissions) => {
  const origins = Array.isArray(permissions?.origins) ? permissions.origins : [];
  for (const rawOrigin of origins) {
    const parsed = parseOriginPattern(rawOrigin);
    if (!parsed) continue;
    await enableSite({
      hostname: parsed.hostname,
      matchPattern: parsed.matchPattern
    });
  }
});

chrome.permissions.onRemoved.addListener(async (permissions) => {
  const origins = Array.isArray(permissions?.origins) ? permissions.origins : [];
  if (origins.length === 0) return;

  const sites = await getSites();
  let changed = false;

  for (const rawOrigin of origins) {
    const parsed = parseOriginPattern(rawOrigin);
    if (!parsed) continue;
    const rawSite = sites[parsed.hostname];
    if (!rawSite) continue;
    const site = normalizeSite(rawSite);
    const remaining = site.origins.filter((o) => o !== parsed.matchPattern);
    if (remaining.length !== site.origins.length) {
      sites[parsed.hostname] = {
        ...site,
        origins: remaining,
        enabled: remaining.length > 0 ? site.enabled : false
      };
      changed = true;
    }

    const tabs = await findMatchingTabs([parsed.matchPattern]);
    for (const tab of tabs) {
      await setTabBadge(tab.id, "OFF");
    }
  }

  if (changed) {
    await saveSites(sites);
  }
  await queueSyncScripts();
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  refreshBadgeForTab(tabId);
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === "complete" || changeInfo.url) {
    refreshBadgeForTab(tabId, changeInfo.url || tab?.url);
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  if (message.type === "TDM_ENABLE_SITE") {
    enableSite({
      hostname: message.hostname,
      matchPattern: message.matchPattern,
      tabId: message.tabId
    }).then(sendResponse);
    return true;
  }

  if (message.type === "TDM_DISABLE_SITE") {
    disableSite({
      hostname: message.hostname,
      matchPattern: message.matchPattern,
      tabId: message.tabId,
      revokePermission: message.revokePermission !== false
    }).then(sendResponse);
    return true;
  }

  if (message.type === "TDM_UPDATE_SETTINGS") {
    updateSiteSettings({
      hostname: message.hostname,
      patch: message.patch,
      tabId: message.tabId
    }).then(sendResponse);
    return true;
  }

  if (message.type === "TDM_REPORT_STATE") {
    const tabId = sender?.tab?.id;
    if (typeof tabId === "number") {
      setTabBadge(tabId, message.state);
    }
    sendResponse({ ok: true });
    return false;
  }

  return false;
});
