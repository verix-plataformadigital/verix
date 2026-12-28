import fs from "node:fs";

const read = (file) => fs.readFileSync(file, "utf8");

const app = read("verix-app.html");
const admin = read("admin_v2.html");
const mobileAdapter = read("verix-mobile.js");

const appMarkupAndScripts = app.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
const adminMarkupAndScripts = admin.replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "");
const rawRuntime = [
  appMarkupAndScripts,
  adminMarkupAndScripts,
  mobileAdapter
].join("\n");

const cssSources = [
  { file: "verix-mobile.css", css: read("verix-mobile.css"), order: -1 },
  { file: "verix-app.html", css: null, order: 0 },
  { file: "verix-depth-ui.css", css: read("verix-depth-ui.css"), order: 10000 },
  { file: "verix-mobile-final.css", css: read("verix-mobile-final.css"), order: 10001 }
];

function extractStyleBlocks(html, file) {
  const blocks = [];
  const pattern = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
  let match;

  while ((match = pattern.exec(html))) {
    const id = (match[1].match(/\bid=["']([^"']+)["']/i) || [])[1] ||
      `style_${blocks.length + 1}`;
    const cssStart = match.index + match[0].indexOf(">") + 1;
    const css = match[2];

    if (!css.trim()) {
      throw new Error(`${file}: empty style block "${id}"`);
    }

    blocks.push({
      file,
      id,
      css,
      order: blocks.length,
      base: cssStart
    });
  }

  return blocks;
}

function splitSelectors(text) {
  const selectors = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let quote = "";

  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];

    if (quote) {
      if (char === "\\") i += 1;
      else if (char === quote) quote = "";
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "(") {
      paren += 1;
    } else if (char === ")") {
      paren -= 1;
    } else if (char === "[") {
      bracket += 1;
    } else if (char === "]") {
      bracket -= 1;
    } else if (char === "," && paren === 0 && bracket === 0) {
      selectors.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }

  if (text.slice(start).trim()) selectors.push(text.slice(start).trim());
  return selectors;
}

function parseDeclarations(body) {
  const declarations = [];
  let start = 0;
  let paren = 0;
  let bracket = 0;
  let quote = "";

  for (let i = 0; i <= body.length; i += 1) {
    const char = body[i] || ";";

    if (quote) {
      if (char === "\\") i += 1;
      else if (char === quote) quote = "";
      continue;
    }

    if (char === "'" || char === '"') {
      quote = char;
    } else if (char === "(") {
      paren += 1;
    } else if (char === ")") {
      paren -= 1;
    } else if (char === "[") {
      bracket += 1;
    } else if (char === "]") {
      bracket -= 1;
    } else if (char === ";" && paren === 0 && bracket === 0) {
      const part = body.slice(start, i).trim();
      start = i + 1;
      const colon = part.indexOf(":");

      if (colon > 0) {
        const prop = part.slice(0, colon).trim().toLowerCase();
        let value = part.slice(colon + 1).trim();
        const important = /\s*!important\s*$/i.test(value);
        value = value.replace(/\s*!important\s*$/i, "").trim();
        if (prop) declarations.push({ prop, important });
      }
    }
  }

  return declarations;
}

function parseCss(css, source, block, order, base) {
  const rules = [];

  function findClosingBrace(open) {
    let i = open + 1;
    let depth = 1;
    let quote = "";

    while (i < css.length && depth > 0) {
      const char = css[i];

      if (quote) {
        if (char === "\\") {
          i += 2;
          continue;
        }
        if (char === quote) quote = "";
        i += 1;
        continue;
      }

      if (css.slice(i, i + 2) === "/*") {
        i += 2;
        while (i < css.length && css.slice(i, i + 2) !== "*/") i += 1;
        i = Math.min(css.length, i + 2);
        continue;
      }

      if (char === "'" || char === '"') quote = char;
      else if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;

      i += 1;
    }

    return i - 1;
  }

  function scan(start, end, context, inKeyframes = false) {
    let i = start;

    while (i < end) {
      while (i < end && /\s/.test(css[i])) i += 1;
      if (i >= end) break;

      if (css.slice(i, i + 2) === "/*") {
        i += 2;
        while (i < end && css.slice(i, i + 2) !== "*/") i += 1;
        i = Math.min(end, i + 2);
        continue;
      }

      const headStart = i;
      let quote = "";
      let paren = 0;
      let bracket = 0;

      while (i < end) {
        const char = css[i];

        if (quote) {
          if (char === "\\") {
            i += 2;
            continue;
          }
          if (char === quote) quote = "";
          i += 1;
          continue;
        }

        if (char === "'" || char === '"') quote = char;
        else if (char === "(") paren += 1;
        else if (char === ")") paren -= 1;
        else if (char === "[") bracket += 1;
        else if (char === "]") bracket -= 1;

        if (char === "{" && paren === 0 && bracket === 0) break;
        if (char === ";" && paren === 0 && bracket === 0) {
          i += 1;
          break;
        }

        i += 1;
      }

      if (i >= end || css[i] !== "{") continue;

      const head = css.slice(headStart, i).trim();
      const open = i;
      const close = findClosingBrace(open);
      if (close < open || close >= css.length) {
        throw new Error(`${source}: unbalanced CSS block in ${block}`);
      }

      if (head.startsWith("@")) {
        const keyframes = /@(?:-\w+-)?keyframes\b/i.test(head);
        if (!keyframes && !/@font-face\b/i.test(head)) {
          scan(open + 1, close, [...context, head], inKeyframes || keyframes);
        }
      } else if (!inKeyframes) {
        rules.push({
          source,
          block,
          order,
          context: context.join(" "),
          selector: head,
          selectors: splitSelectors(head),
          declarations: parseDeclarations(css.slice(open + 1, close)),
          offset: base + headStart
        });
      }

      i = close + 1;
    }
  }

  scan(0, css.length, []);
  return rules;
}

const appStyles = extractStyleBlocks(app, "verix-app.html");
const adminStyles = extractStyleBlocks(admin, "admin_v2.html");
const mobileRules = parseCss(
  cssSources[0].css,
  "verix-mobile.css",
  "file",
  -1,
  0
);
const appRules = appStyles.flatMap((block) =>
  parseCss(block.css, "verix-app.html", block.id, block.order, block.base)
);
appRules.push(
  ...parseCss(
    cssSources[2].css,
    "verix-depth-ui.css",
    "file",
    appStyles.length,
    0
  )
);
appRules.push(
  ...parseCss(
    cssSources[3].css,
    "verix-mobile-final.css",
    "file",
    appStyles.length + 1,
    0
  )
);
const adminRules = adminStyles.flatMap((block) =>
  parseCss(block.css, "admin_v2.html", block.id, block.order, block.base)
);

const canonicalSelector = (selector) =>
  selector.replace(/\s+/g, " ").replace(/\s*([>+~])\s*/g, "$1").trim();

function buildOverrideIndex(rules) {
  const index = new Map();

  for (const rule of rules) {
    for (const selector of rule.selectors) {
      const normalized = canonicalSelector(selector);
      for (const declaration of rule.declarations) {
        const key = `${rule.context}\u0000${normalized}\u0000${declaration.prop}`;
        let entry = index.get(key);
        if (!entry) {
          entry = { lastAny: null, lastImportant: null };
          index.set(key, entry);
        }

        const position = { order: rule.order, offset: rule.offset };
        entry.lastAny = position;
        if (declaration.important) entry.lastImportant = position;
      }
    }
  }

  return index;
}

function isOverridden(rule, selector, declaration, index) {
  const key = `${rule.context}\u0000${canonicalSelector(selector)}\u0000${declaration.prop}`;
  const entry = index.get(key);
  const later = declaration.important ? entry?.lastImportant : entry?.lastAny;

  return Boolean(later && (
    later.order > rule.order ||
    (later.order === rule.order && later.offset > rule.offset)
  ));
}

function collectFullyOverridden(rules, overrideIndex) {
  return rules.filter((rule) =>
    rule.declarations.length > 0 &&
    rule.selectors.length > 0 &&
    rule.selectors.every((selector) =>
      rule.declarations.every((declaration) =>
        isOverridden(rule, selector, declaration, overrideIndex)
      )
    )
  );
}

const appCascadeRules = [...mobileRules, ...appRules];
const appOverrideIndex = buildOverrideIndex(appCascadeRules);
const adminOverrideIndex = buildOverrideIndex(adminRules);
const deadCascadeRules = [
  ...collectFullyOverridden(appCascadeRules, appOverrideIndex),
  ...collectFullyOverridden(adminRules, adminOverrideIndex)
];

function collectFullyOverriddenDeclarations(rules, overrideIndex) {
  const redundant = [];
  for (const rule of rules) {
    for (const declaration of rule.declarations) {
      if (rule.selectors.length > 0 && rule.selectors.every((selector) =>
        isOverridden(rule, selector, declaration, overrideIndex)
      )) {
        redundant.push({
          source: rule.source,
          block: rule.block,
          selector: rule.selector,
          property: declaration.prop
        });
      }
    }
  }
  return redundant;
}

const deadCascadeDeclarations = [
  ...collectFullyOverriddenDeclarations(appCascadeRules, appOverrideIndex),
  ...collectFullyOverriddenDeclarations(adminRules, adminOverrideIndex)
];

function collectOrphanClassSelectors(rules, runtime) {
  const orphaned = [];
  const dynamicClass = (name) =>
    /^ui-scale-(?:80|90|100|110|120)$/.test(name);

  for (const rule of rules) {
    for (const selector of rule.selectors) {
      // Functional selectors and class-substring attribute selectors need
      // runtime-aware evaluation; leave them to browser-level coverage.
      if (/(?:\\:|:)(?:is|where|not|has)\(/.test(selector)) continue;
      if (/\[\s*(?:class|id)\s*[*^$~|]?=/.test(selector)) continue;

      const classes = [...selector.matchAll(/\.([A-Za-z_-][\w-]*)/g)]
        .map((match) => match[1]);
      if (!classes.length) continue;

      const hasNoProducer = classes.every((name) =>
        !dynamicClass(name) && !runtime.includes(name)
      );
      if (hasNoProducer) {
        orphaned.push({
          source: rule.source,
          block: rule.block,
          selector
        });
      }
    }
  }

  return orphaned;
}

const orphanClassSelectors = [
  ...collectOrphanClassSelectors(appCascadeRules, rawRuntime),
  ...collectOrphanClassSelectors(adminRules, rawRuntime)
];

const retiredSelectors = [
  "#vxMobileTop",
  "#vxMobileBar",
  ".vx-active",
  ".vx-icon",
  ".vx-hide-mobile",
  ".vx-full-mobile",
  ".vx-mobile-drawer",
  ".asf-app-error",
  ".operational-strip",
  ".vx-home-brand-divider",
  "#opsHotkeysHint",
  ".sr-only",
  "#historyRail",
  ".consultation-history-tool",
  ".retomar-consulta",
  ".history-retomar",
  '[onclick*="retomar"]',
  '[onclick*="Retomar"]',
  "consultaHistoryTool",
  "historyRail"
];

const cssText = [
  cssSources[0].css,
  appStyles.map((block) => block.css).join("\n"),
  cssSources[2].css,
  cssSources[3].css,
  adminStyles.map((block) => block.css).join("\n")
].join("\n");


const reintroducedCss = retiredSelectors.filter((selector) =>
  cssText.includes(selector)
);
const reintroducedRuntime = retiredSelectors.filter((selector) =>
  rawRuntime.includes(selector)
);

if (deadCascadeRules.length) {
  const examples = deadCascadeRules.slice(0, 12).map((rule) =>
    `${rule.source} [${rule.block}] ${rule.selector}`
  );
  throw new Error(
    `Fully superseded CSS rules remain (${deadCascadeRules.length}):\n${examples.join("\n")}`
  );
}

if (deadCascadeDeclarations.length) {
  const examples = deadCascadeDeclarations.slice(0, 12).map((entry) =>
    `${entry.source} [${entry.block}] ${entry.selector} — ${entry.property}`
  );
  throw new Error(
    `Superseded CSS declarations remain (${deadCascadeDeclarations.length}):\n${examples.join("\n")}`
  );
}

if (orphanClassSelectors.length) {
  const examples = orphanClassSelectors.slice(0, 20).map((entry) =>
    `${entry.source} [${entry.block}] ${entry.selector}`
  );
  throw new Error(
    `Orphan CSS class selectors remain (${orphanClassSelectors.length}):\n${examples.join("\n")}`
  );
}

if (reintroducedCss.length) {
  throw new Error(
    `Retired CSS selectors were reintroduced: ${reintroducedCss.join(", ")}`
  );
}

if (reintroducedRuntime.length) {
  throw new Error(
    `Retired UI components were reintroduced in runtime markup/scripts: ${reintroducedRuntime.join(", ")}`
  );
}

const retiredScripts = [
  "v72-navigation-fix",
  "v76-history-cleanup",
  "verix-fx-holo-scan-inject"
];
const cinOverrides = [
  "window.cinLimitePadrao=function",
  "window.cinAtualizarLimite=function",
  "window.cinClassificarExcesso=function",
  "window.cinCodigoOperacional=function",
  "window.cinMontarTexto=function"
];
for (const marker of cinOverrides) {
  const count = app.split(marker).length - 1;
  if (count !== 1) {
    throw new Error(`Cinemometer must have one final implementation for ${marker}; found ${count}`);
  }
}
const obsoleteCinWrappers = [
  "_cinV44AtualizarLimite",
  "_origClass",
  "_origCode",
  "_origTexto",
  "_v44Class",
  "_v44Code",
  "_v44Texto",
  "cinV44AtualizarRegimeVisual"
];
const obsoleteCinFound = obsoleteCinWrappers.filter((marker) => app.includes(marker));
if (obsoleteCinFound.length) {
  throw new Error(`Superseded Cinemometer wrappers were reintroduced: ${obsoleteCinFound.join(", ")}`);
}
if (!app.includes("window.cinAtualizarRegime=function")) {
  throw new Error("Cinemometer vehicle selector handler is missing");
}
const statusNoticeStart = app.lastIndexOf('<div id="verixAsfServiceStatusOverlay"');
const statusNotice = statusNoticeStart >= 0 ? app.slice(statusNoticeStart) : "";
if (!statusNotice.includes("VÉRIX operacional — tudo regular e em funcionamento")) {
  throw new Error("The VÉRIX operational status notice is missing or has reverted");
}
if (statusNotice.includes("temporariamente indisponível")) {
  throw new Error("The retired ASF outage notice has been reintroduced");
}
if (!statusNotice.includes("identificador de versão/build inválido")) {
  throw new Error("The ASF build-validation monitoring note is missing");
}
const reintroducedScripts = retiredScripts.filter((id) =>
  app.includes(`<script id="${id}"`)
);
if (reintroducedScripts.length) {
  throw new Error(`Retired no-op scripts were reintroduced: ${reintroducedScripts.join(", ")}`);
}

console.log(
  `CSS/JS hygiene OK — ${mobileRules.length + appRules.length} app/mobile rules, ${adminRules.length} Admin rules; no fully superseded rules or retired components.`
);
