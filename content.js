(() => {
  "use strict";

  // Idempotency guard: if already injected into this frame, refresh from storage and exit.
  if (window.__TDM_CONTROLLER__) {
    window.__TDM_CONTROLLER__.refreshFromStorage();
    return;
  }

  const STYLE_ID = "tdm-engine-style";
  const STORAGE_KEY = "sites";

  const THEME_ATTRS = [
    "data-theme",
    "data-bs-theme",
    "data-color-mode",
    "data-color-scheme",
    "data-mode",
    "theme"
  ];

  const DARK_CLASS_TOKENS = new Set([
    "dark",
    "dark-mode",
    "dark-theme",
    "theme-dark",
    "night-mode",
    "is-dark"
  ]);

  const IGNORED_TAGS = new Set([
    "SCRIPT",
    "STYLE",
    "LINK",
    "META",
    "HEAD",
    "NOSCRIPT",
    "TITLE",
    "TEMPLATE"
  ]);

  const MEDIA_TAGS = new Set([
    "IMG",
    "VIDEO",
    "PICTURE",
    "CANVAS",
    "IFRAME",
    "OBJECT",
    "EMBED"
  ]);

  const SVG_TAGS = new Set([
    "SVG",
    "PATH",
    "G",
    "CIRCLE",
    "RECT",
    "POLYGON",
    "ELLIPSE",
    "LINE",
    "POLYLINE"
  ]);

  const SMART_ATTRS = [
    "data-tdm-bg",
    "data-tdm-fg",
    "data-tdm-bd",
    "data-tdm-grad",
    "data-tdm-svg"
  ];

  const SMART_VARS = ["--tdm-bg", "--tdm-fg", "--tdm-bd", "--tdm-svg"];

  const ENGINE_CSS = `
    html[data-tdm-mode="smart"] {
      color-scheme: dark !important;
      background-color: #14171c !important;
      color: #e3e6ed;
    }

    html[data-tdm-mode="smart"][data-tdm-tuned="1"] {
      filter: brightness(var(--tdm-brightness, 100%))
        contrast(var(--tdm-contrast, 100%))
        sepia(var(--tdm-sepia, 0%)) !important;
    }

    html[data-tdm-mode="smart"] body:not([data-tdm-bg]) {
      background-color: transparent;
      color: #e3e6ed;
    }

    html[data-tdm-mode="smart"] [data-tdm-bg] {
      background-color: var(--tdm-bg) !important;
    }

    html[data-tdm-mode="smart"] [data-tdm-grad="1"] {
      background-image: none !important;
    }

    html[data-tdm-mode="smart"] [data-tdm-fg] {
      color: var(--tdm-fg) !important;
    }

    html[data-tdm-mode="smart"] [data-tdm-bd] {
      border-color: var(--tdm-bd) !important;
    }

    html[data-tdm-mode="smart"] [data-tdm-svg] {
      fill: var(--tdm-svg) !important;
    }

    html[data-tdm-mode="smart"] a:not([data-tdm-fg]) {
      color: #7cb3ff;
    }

    html[data-tdm-mode="smart"] input:not([data-tdm-bg]),
    html[data-tdm-mode="smart"] textarea:not([data-tdm-bg]),
    html[data-tdm-mode="smart"] select:not([data-tdm-bg]) {
      background-color: #1d222b !important;
      color: #e3e6ed !important;
      border-color: #343c4a !important;
    }

    html[data-tdm-mode="invert"] {
      background-color: #f0f0f0 !important;
      color-scheme: light !important;
      filter: invert(0.92) hue-rotate(180deg)
        brightness(var(--tdm-brightness, 100%))
        contrast(var(--tdm-contrast, 100%))
        sepia(var(--tdm-sepia, 0%)) !important;
    }

    html[data-tdm-mode="invert"] img,
    html[data-tdm-mode="invert"] video,
    html[data-tdm-mode="invert"] picture,
    html[data-tdm-mode="invert"] canvas,
    html[data-tdm-mode="invert"] iframe,
    html[data-tdm-mode="invert"] embed,
    html[data-tdm-mode="invert"] object,
    html[data-tdm-mode="invert"] [style*="background-image: url"],
    html[data-tdm-mode="invert"] [style*="background-image:url"] {
      filter: invert(1) hue-rotate(180deg) !important;
    }

    html[data-tdm-mode="invert"] picture img {
      filter: none !important;
    }
  `;

  let currentSettings = null;
  let detectedNativeDark = false;
  let isApplied = false;
  let activeMode = null;

  let styleEl = null;
  let observer = null;
  let scanQueue = [];
  let scanRafId = null;
  let mutationBatch = new Set();
  let mutationRafId = null;
  let pendingRootRecheck = false;

  // --- Color & Luminance Math ---

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function parseColor(cssColor) {
    if (!cssColor || typeof cssColor !== "string") return null;
    const trimmed = cssColor.trim().toLowerCase();
    if (trimmed === "transparent") {
      return { r: 0, g: 0, b: 0, a: 0 };
    }
    const match = trimmed.match(/^rgba?\(([^)]+)\)$/);
    if (!match) return null;

    const body = match[1].trim();
    let rgbPart = body;
    let alphaPart = null;

    if (body.includes("/")) {
      const slashParts = body.split("/");
      rgbPart = slashParts[0].trim();
      alphaPart = slashParts[1].trim();
      const nums = rgbPart.split(/\s+/).map(Number);
      if (nums.length < 3 || nums.some((n) => !Number.isFinite(n))) return null;
      const a = alphaPart.endsWith("%")
        ? Number(alphaPart.slice(0, -1)) / 100
        : Number(alphaPart);
      if (!Number.isFinite(a)) return null;
      return {
        r: clamp(nums[0], 0, 255),
        g: clamp(nums[1], 0, 255),
        b: clamp(nums[2], 0, 255),
        a: clamp(a, 0, 1)
      };
    }

    const parts = body.split(/[\s,]+/).filter(Boolean).map(Number);
    if (parts.length < 3 || parts.some((n) => !Number.isFinite(n))) return null;
    return {
      r: clamp(parts[0], 0, 255),
      g: clamp(parts[1], 0, 255),
      b: clamp(parts[2], 0, 255),
      a: parts.length >= 4 ? clamp(parts[3], 0, 1) : 1
    };
  }

  function blendColors(fg, bg) {
    const sa = fg.a;
    const da = bg.a;
    const outA = sa + da * (1 - sa);
    if (outA <= 0.0001) return { r: 255, g: 255, b: 255, a: 1 };
    return {
      r: (fg.r * sa + bg.r * da * (1 - sa)) / outA,
      g: (fg.g * sa + bg.g * da * (1 - sa)) / outA,
      b: (fg.b * sa + bg.b * da * (1 - sa)) / outA,
      a: outA
    };
  }

  function channelToLinear(c) {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function getLuminance(color) {
    return (
      0.2126 * channelToLinear(color.r) +
      0.7152 * channelToLinear(color.g) +
      0.0722 * channelToLinear(color.b)
    );
  }

  function rgbToHsl(r, g, b) {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;

    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === rn) {
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
      } else if (max === gn) {
        h = (bn - rn) / d + 2;
      } else {
        h = (rn - gn) / d + 4;
      }
      h /= 6;
    }

    return { h: h * 360, s, l };
  }

  function hslToCss(h, s, l, a = 1) {
    const hue = Math.round(((h % 360) + 360) % 360);
    const sat = (clamp(s, 0, 1) * 100).toFixed(1);
    const lig = (clamp(l, 0, 1) * 100).toFixed(1);
    if (a < 0.999) {
      return `hsla(${hue}, ${sat}%, ${lig}%, ${clamp(a, 0, 1).toFixed(3)})`;
    }
    return `hsl(${hue}, ${sat}%, ${lig}%)`;
  }

  // --- Style Element & Synchronous Style Isolation ---

  function ensureStyleElement() {
    if (styleEl && styleEl.isConnected) return styleEl;
    const existing = document.getElementById(STYLE_ID);
    if (existing) {
      styleEl = existing;
      return styleEl;
    }
    styleEl = document.createElement("style");
    styleEl.id = STYLE_ID;
    styleEl.textContent = ENGINE_CSS;
    const parent = document.head || document.documentElement;
    if (parent) {
      parent.appendChild(styleEl);
    }
    return styleEl;
  }

  function withoutOurStyles(fn) {
    const docEl = document.documentElement;
    const prevMode = docEl ? docEl.getAttribute("data-tdm-mode") : null;
    const prevTuned = docEl ? docEl.getAttribute("data-tdm-tuned") : null;
    const prevDisabled = styleEl ? styleEl.disabled : false;

    if (styleEl) styleEl.disabled = true;
    if (docEl) {
      if (prevMode !== null) docEl.removeAttribute("data-tdm-mode");
      if (prevTuned !== null) docEl.removeAttribute("data-tdm-tuned");
    }

    try {
      return fn();
    } finally {
      if (styleEl) styleEl.disabled = prevDisabled;
      if (docEl) {
        if (prevMode !== null) docEl.setAttribute("data-tdm-mode", prevMode);
        if (prevTuned !== null) docEl.setAttribute("data-tdm-tuned", prevTuned);
      }
    }
  }

  // --- Native Dark Theme Auto-Detection ---

  function hasExplicitDarkMarker() {
    const elements = [document.documentElement, document.body].filter(Boolean);

    for (const el of elements) {
      for (const attr of THEME_ATTRS) {
        const val = el.getAttribute(attr);
        if (!val) continue;
        const lower = val.toLowerCase();
        if (
          (lower.includes("dark") || lower.includes("night") || lower.includes("black")) &&
          !lower.includes("light")
        ) {
          return true;
        }
      }

      if (el.classList) {
        for (const cls of el.classList) {
          if (DARK_CLASS_TOKENS.has(cls.toLowerCase())) {
            return true;
          }
        }
      }
    }

    const metas = document.querySelectorAll('meta[name="color-scheme"]');
    const prefersDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    for (const meta of metas) {
      const content = (meta.getAttribute("content") || "").toLowerCase();
      if (!content) continue;
      const hasDark = content.includes("dark");
      const hasLight = content.includes("light");
      if (hasDark && (!hasLight || prefersDark)) {
        return true;
      }
    }

    return false;
  }

  function getDefaultCanvasColor(docEl) {
    const prefersDark =
      window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    let colorScheme = "";
    try {
      colorScheme = (window.getComputedStyle(docEl).colorScheme || "").toLowerCase();
    } catch {
      colorScheme = "";
    }

    const hasDark = colorScheme.includes("dark");
    const hasLight = colorScheme.includes("light");
    if (hasDark && (!hasLight || prefersDark)) {
      return { r: 18, g: 18, b: 18, a: 1 };
    }
    return { r: 255, g: 255, b: 255, a: 1 };
  }

  function samplePointBackground(x, y, canvasColor) {
    const hit = document.elementFromPoint(x, y);
    if (!hit) return null;

    const layers = [];
    let node = hit;
    while (node && node.nodeType === 1) {
      const bg = parseColor(window.getComputedStyle(node).backgroundColor);
      if (bg && bg.a > 0.001) {
        layers.push(bg);
      }
      if (node === document.documentElement) break;
      node = node.parentElement;
    }

    let acc = canvasColor;
    for (let i = layers.length - 1; i >= 0; i -= 1) {
      acc = blendColors(layers[i], acc);
    }
    return getLuminance(acc);
  }

  function median(values) {
    if (values.length === 0) return 1;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }

  function detectNativeDarkTheme() {
    const docEl = document.documentElement;
    if (!docEl) return false;

    return withoutOurStyles(() => {
      const explicitDark = hasExplicitDarkMarker();

      // At document_start before <body> exists, rely provisionally on explicit markers.
      if (!document.body) {
        return explicitDark;
      }

      const canvas = getDefaultCanvasColor(docEl);
      const htmlBg = parseColor(window.getComputedStyle(docEl).backgroundColor) || {
        r: 0,
        g: 0,
        b: 0,
        a: 0
      };
      const bodyStyle = window.getComputedStyle(document.body);
      const bodyBg = parseColor(bodyStyle.backgroundColor) || {
        r: 0,
        g: 0,
        b: 0,
        a: 0
      };

      const rootBg = blendColors(bodyBg, blendColors(htmlBg, canvas));
      const rootBgLum = getLuminance(rootBg);

      const vw = window.innerWidth || docEl.clientWidth || 0;
      const vh = window.innerHeight || docEl.clientHeight || 0;
      const samples = [];

      if (vw > 0 && vh > 0) {
        const points = [
          [vw * 0.5, vh * 0.3],
          [vw * 0.25, vh * 0.5],
          [vw * 0.75, vh * 0.5],
          [vw * 0.5, vh * 0.7]
        ];
        for (const [px, py] of points) {
          // Skip top header band (y < 80px) so dark navbars on white pages do not fool detection.
          if (py < 80 || py >= vh) continue;
          const lum = samplePointBackground(px, py, canvas);
          if (lum !== null) samples.push(lum);
        }
      }

      const sampleBgLum = samples.length > 0 ? median(samples) : rootBgLum;
      const bodyTextRaw = parseColor(bodyStyle.color) || { r: 0, g: 0, b: 0, a: 1 };
      const bodyTextLum = getLuminance(blendColors(bodyTextRaw, rootBg));

      if (
        rootBgLum < 0.22 &&
        sampleBgLum < 0.25 &&
        (bodyTextLum > rootBgLum + 0.2 || bodyTextLum > 0.42)
      ) {
        return true;
      }

      if (explicitDark && sampleBgLum < 0.35) {
        return true;
      }

      return false;
    });
  }

  // --- Smart DOM/CSS Remapping ---

  function mapLightBackground(hsl, isRoot) {
    const t = clamp((hsl.l - 0.55) / 0.45, 0, 1);
    const targetL = isRoot
      ? 0.095 + (1 - t) * 0.125
      : 0.115 + (1 - t) * 0.135;

    if (hsl.s < 0.04) {
      return hslToCss(220, 0.11, targetL, 1);
    }
    const targetS = hsl.s < 0.12 ? hsl.s * 0.5 : Math.min(hsl.s * 0.45, 0.25);
    return hslToCss(hsl.h, targetS, targetL, 1);
  }

  function mapDarkText(hsl) {
    if (hsl.s < 0.2) {
      const t = clamp(hsl.l / 0.48, 0, 1);
      const targetL = 0.9 - t * 0.22;
      return hslToCss(220, Math.min(hsl.s, 0.08), targetL, 1);
    }
    const targetS = Math.min(0.85, Math.max(hsl.s * 0.85, 0.48));
    const targetL = Math.max(0.7, 0.9 - hsl.l * 0.35);
    return hslToCss(hsl.h, targetS, targetL, 1);
  }

  function isLightGradient(backgroundImage) {
    if (
      !backgroundImage ||
      backgroundImage === "none" ||
      backgroundImage.includes("url(") ||
      !backgroundImage.includes("gradient(")
    ) {
      return false;
    }

    const matches = backgroundImage.match(/rgba?\([^)]+\)/gi);
    if (!matches || matches.length === 0) return false;

    let lumSum = 0;
    let count = 0;
    for (const token of matches) {
      const color = parseColor(token);
      if (!color || color.a < 0.15) continue;
      lumSum += getLuminance(color);
      count += 1;
    }
    return count > 0 && lumSum / count > 0.55;
  }

  function findVisibleBorderColor(cs) {
    const sides = [
      ["borderTopWidth", "borderTopColor"],
      ["borderRightWidth", "borderRightColor"],
      ["borderBottomWidth", "borderBottomColor"],
      ["borderLeftWidth", "borderLeftColor"]
    ];
    for (const [wProp, cProp] of sides) {
      if (parseFloat(cs[wProp]) > 0) {
        const col = parseColor(cs[cProp]);
        if (col && col.a >= 0.1) return col;
      }
    }
    return null;
  }

  function isSmallInlineSvgElement(el) {
    if (!SVG_TAGS.has((el.tagName || "").toUpperCase())) return false;
    const svgRoot =
      (el.tagName || "").toUpperCase() === "SVG"
        ? el
        : el.closest && el.closest("svg");
    if (!svgRoot) return false;
    const rect = svgRoot.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0 && rect.width <= 80 && rect.height <= 80;
  }

  function processElement(el) {
    if (!el || el.nodeType !== 1) return;
    const tag = (el.tagName || "").toUpperCase();
    if (IGNORED_TAGS.has(tag) || MEDIA_TAGS.has(tag)) return;

    let cs;
    try {
      cs = window.getComputedStyle(el);
    } catch {
      return;
    }

    const isRoot = el === document.documentElement || el === document.body;

    // 1. Small dark inline SVG shapes (icons)
    if (SVG_TAGS.has(tag) && isSmallInlineSvgElement(el)) {
      const fill = parseColor(cs.fill);
      if (fill && fill.a >= 0.2 && getLuminance(fill) < 0.18) {
        el.style.setProperty("--tdm-svg", "#d8dee9");
        el.setAttribute("data-tdm-svg", "1");
      }
      if (tag !== "SVG") return;
    }

    const bgImage = cs.backgroundImage || "none";
    const hasUrlBg = bgImage.includes("url(");

    // 2. Light solid background colors
    const bg = parseColor(cs.backgroundColor);
    if (bg && bg.a >= 0.05 && !hasUrlBg) {
      const hsl = rgbToHsl(bg.r, bg.g, bg.b);
      const lum = getLuminance(bg);
      const isSaturatedAccent = hsl.s > 0.45 && hsl.l >= 0.18 && hsl.l <= 0.65;
      if (!isSaturatedAccent && (lum > 0.38 || hsl.l > 0.55)) {
        const mapped = mapLightBackground(hsl, isRoot);
        el.style.setProperty("--tdm-bg", mapped);
        el.setAttribute("data-tdm-bg", "1");
      }
    }

    // 3. Light CSS gradients
    if (isLightGradient(bgImage)) {
      el.setAttribute("data-tdm-grad", "1");
      if (!el.hasAttribute("data-tdm-bg")) {
        el.style.setProperty("--tdm-bg", isRoot ? "#14171c" : "#1a1f27");
        el.setAttribute("data-tdm-bg", "1");
      }
    }

    // 4. Dark text colors
    const fg = parseColor(cs.color);
    if (fg && fg.a >= 0.1) {
      const hsl = rgbToHsl(fg.r, fg.g, fg.b);
      const lum = getLuminance(fg);
      if (lum < 0.38 || hsl.l < 0.48) {
        el.style.setProperty("--tdm-fg", mapDarkText(hsl));
        el.setAttribute("data-tdm-fg", "1");
      }
    }

    // 5. Bright borders
    const bd = findVisibleBorderColor(cs);
    if (bd && getLuminance(bd) > 0.42) {
      const hsl = rgbToHsl(bd.r, bd.g, bd.b);
      el.style.setProperty("--tdm-bd", hslToCss(hsl.h, Math.min(hsl.s, 0.15), 0.24, 1));
      el.setAttribute("data-tdm-bd", "1");
    }
  }

  function cancelPendingWork() {
    if (scanRafId !== null) {
      cancelAnimationFrame(scanRafId);
      scanRafId = null;
    }
    scanQueue = [];

    if (mutationRafId !== null) {
      cancelAnimationFrame(mutationRafId);
      mutationRafId = null;
    }
    mutationBatch.clear();
    pendingRootRecheck = false;
  }

  function flushScanQueue() {
    scanRafId = null;
    if (!isApplied || activeMode !== "smart") {
      scanQueue = [];
      return;
    }

    const chunkSize = 500;
    const end = Math.min(scanQueue.length, chunkSize);
    for (let i = 0; i < end; i += 1) {
      processElement(scanQueue[i]);
    }
    if (end < scanQueue.length) {
      scanQueue = scanQueue.slice(end);
      scanRafId = requestAnimationFrame(flushScanQueue);
    } else {
      scanQueue = [];
    }
  }

  function scanTree(root) {
    if (!root || root.nodeType !== 1) return;
    const elements = [root];
    if (root.querySelectorAll) {
      const descendants = root.querySelectorAll("*");
      for (let i = 0; i < descendants.length; i += 1) {
        elements.push(descendants[i]);
      }
    }

    const immediate = Math.min(elements.length, 800);
    for (let i = 0; i < immediate; i += 1) {
      processElement(elements[i]);
    }

    if (immediate < elements.length) {
      scanQueue.push(...elements.slice(immediate));
      if (scanRafId === null) {
        scanRafId = requestAnimationFrame(flushScanQueue);
      }
    }
  }

  function flushMutations() {
    mutationRafId = null;
    const shouldRecheck = pendingRootRecheck;
    pendingRootRecheck = false;

    const nodes = Array.from(mutationBatch);
    mutationBatch.clear();

    if (shouldRecheck && currentSettings && currentSettings.enabled) {
      const newDetected = detectNativeDarkTheme();
      if (newDetected !== detectedNativeDark) {
        detectedNativeDark = newDetected;
        applyCurrentState();
        return;
      }
    }

    if (!isApplied || activeMode !== "smart") return;

    for (const node of nodes) {
      if (node.isConnected) {
        scanTree(node);
      }
    }
  }

  function startObserver() {
    if (observer || !document.documentElement) return;
    observer = new MutationObserver((mutations) => {
      let dirty = false;

      for (const m of mutations) {
        if (m.type === "childList") {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1 && node.id !== STYLE_ID) {
              mutationBatch.add(node);
              dirty = true;
            }
          }
        } else if (m.type === "attributes" && m.target && m.target.nodeType === 1) {
          if (m.target === document.documentElement || m.target === document.body) {
            pendingRootRecheck = true;
          }
          mutationBatch.add(m.target);
          dirty = true;
        }
      }

      if (dirty && mutationRafId === null) {
        mutationRafId = requestAnimationFrame(flushMutations);
      }
    });

    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      // Explicitly exclude "style" and "data-tdm-*" to prevent infinite mutation loops.
      attributeFilter: ["class", "data-theme", "data-bs-theme", "data-color-mode"]
    });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
  }

  // --- Cleanup & Mode Application ---

  function clearSmartMarkers() {
    const selector = SMART_ATTRS.map((attr) => `[${attr}]`).join(",");
    const marked = document.querySelectorAll(selector);
    for (let i = 0; i < marked.length; i += 1) {
      const el = marked[i];
      for (const attr of SMART_ATTRS) {
        el.removeAttribute(attr);
      }
      for (const cssVar of SMART_VARS) {
        el.style.removeProperty(cssVar);
      }
    }
  }

  function cleanupAll() {
    cancelPendingWork();
    stopObserver();

    const docEl = document.documentElement;
    if (docEl) {
      docEl.removeAttribute("data-tdm-mode");
      docEl.removeAttribute("data-tdm-tuned");
      docEl.style.removeProperty("--tdm-brightness");
      docEl.style.removeProperty("--tdm-contrast");
      docEl.style.removeProperty("--tdm-sepia");
    }

    clearSmartMarkers();

    if (styleEl && styleEl.parentNode) {
      styleEl.parentNode.removeChild(styleEl);
    }
    const stray = document.getElementById(STYLE_ID);
    if (stray && stray.parentNode) {
      stray.parentNode.removeChild(stray);
    }
    styleEl = null;

    isApplied = false;
    activeMode = null;
  }

  function applySliders(settings) {
    const docEl = document.documentElement;
    if (!docEl) return;

    const brightness = Number.isFinite(Number(settings.brightness))
      ? clamp(Math.round(Number(settings.brightness)), 70, 130)
      : 100;
    const contrast = Number.isFinite(Number(settings.contrast))
      ? clamp(Math.round(Number(settings.contrast)), 70, 130)
      : 100;
    const sepia = Number.isFinite(Number(settings.sepia))
      ? clamp(Math.round(Number(settings.sepia)), 0, 60)
      : 0;

    docEl.style.setProperty("--tdm-brightness", `${brightness}%`);
    docEl.style.setProperty("--tdm-contrast", `${contrast}%`);
    docEl.style.setProperty("--tdm-sepia", `${sepia}%`);

    if (brightness !== 100 || contrast !== 100 || sepia !== 0) {
      docEl.setAttribute("data-tdm-tuned", "1");
    } else {
      docEl.removeAttribute("data-tdm-tuned");
    }
  }

  function reportStateToBackground() {
    let state = "OFF";
    if (currentSettings && currentSettings.enabled) {
      state = detectedNativeDark && !currentSettings.forceDark ? "AUTO_SKIP" : "ON";
    }
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
        const res = chrome.runtime.sendMessage({ type: "TDM_REPORT_STATE", state });
        if (res && typeof res.catch === "function") {
          res.catch(() => {});
        }
      }
    } catch {
      // Extension context may be invalidated during reload.
    }
  }

  function applyCurrentState() {
    if (!currentSettings || !currentSettings.enabled) {
      cleanupAll();
      reportStateToBackground();
      return getStatus();
    }

    detectedNativeDark = detectNativeDarkTheme();
    if (detectedNativeDark && !currentSettings.forceDark) {
      cleanupAll();
      startObserver();
      reportStateToBackground();
      return getStatus();
    }

    const mode = currentSettings.mode === "invert" ? "invert" : "smart";
    const docEl = document.documentElement;
    if (!docEl) return getStatus();

    const switchingModes = activeMode !== mode;
    if (switchingModes) {
      cancelPendingWork();
      clearSmartMarkers();
    }

    ensureStyleElement();
    applySliders(currentSettings);

    if (mode === "invert") {
      docEl.setAttribute("data-tdm-mode", "invert");
      activeMode = "invert";
      isApplied = true;
      startObserver();
    } else {
      docEl.setAttribute("data-tdm-mode", "smart");
      activeMode = "smart";
      isApplied = true;
      if (switchingModes || !document.body) {
        if (document.body) {
          scanTree(document.body);
        }
      } else {
        scanTree(document.body || docEl);
      }
      startObserver();
    }

    reportStateToBackground();
    return getStatus();
  }

  function applySettings(settings) {
    currentSettings = settings
      ? {
          enabled: Boolean(settings.enabled),
          mode: settings.mode === "invert" ? "invert" : "smart",
          forceDark: Boolean(settings.forceDark),
          brightness: Number.isFinite(Number(settings.brightness))
            ? clamp(Math.round(Number(settings.brightness)), 70, 130)
            : 100,
          contrast: Number.isFinite(Number(settings.contrast))
            ? clamp(Math.round(Number(settings.contrast)), 70, 130)
            : 100,
          sepia: Number.isFinite(Number(settings.sepia))
            ? clamp(Math.round(Number(settings.sepia)), 0, 60)
            : 0
        }
      : { enabled: false, mode: "smart", forceDark: false, brightness: 100, contrast: 100, sepia: 0 };

    return applyCurrentState();
  }

  function getStatus() {
    return {
      detectedNativeDark,
      applied: isApplied,
      mode: activeMode || currentSettings?.mode || "smart",
      settings: currentSettings
    };
  }

  async function refreshFromStorage() {
    const hostname = (location.hostname || "").toLowerCase();
    if (!hostname) return;
    try {
      if (typeof chrome === "undefined" || !chrome.storage || !chrome.storage.local) {
        return;
      }
      const data = await chrome.storage.local.get(STORAGE_KEY);
      const sites = data && data[STORAGE_KEY];
      const site = sites && sites[hostname];
      if (site && site.enabled) {
        applySettings(site);
      } else {
        applySettings({ enabled: false });
      }
    } catch {
      // Ignore storage access errors if extension context restarted.
    }
  }

  // Expose controller for idempotent re-injection and diagnostics.
  window.__TDM_CONTROLLER__ = {
    refreshFromStorage,
    applySettings,
    getStatus,
    detectNativeDarkTheme,
    cleanupAll
  };

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (!message || typeof message.type !== "string") return false;

      if (message.type === "TDM_GET_STATUS") {
        // Re-evaluate detection accurately if body is now available and theme isn't applied.
        if (document.body) {
          detectedNativeDark = detectNativeDarkTheme();
        }
        sendResponse(getStatus());
        return false;
      }

      if (message.type === "TDM_APPLY") {
        const status = applySettings(message.settings);
        sendResponse(status);
        return false;
      }

      return false;
    });
  }

  // Initial load & re-verification once DOM finishes parsing.
  refreshFromStorage();

  if (document.readyState === "loading") {
    document.addEventListener(
      "DOMContentLoaded",
      () => {
        if (currentSettings && currentSettings.enabled) {
          applyCurrentState();
        } else {
          detectedNativeDark = detectNativeDarkTheme();
        }
      },
      { once: true }
    );
  }

  if (window.matchMedia) {
    const schemeQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const onSchemeChange = () => {
      if (currentSettings && currentSettings.enabled) {
        applyCurrentState();
      }
    };
    if (typeof schemeQuery.addEventListener === "function") {
      schemeQuery.addEventListener("change", onSchemeChange);
    }
  }
})();
