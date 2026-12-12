export const cards = await fetch("cards_data.json").then(r => r.json());

export const STORAGE_KEY = "my-gacha-collection-v1";
const $ = id => document.getElementById(id);

const typeOrder = [
  "workforce",
  "item",
  "particle",
  "astro",
  "gravity",
  "condmatt",
  "thermo",
  "electromag",
  "hydro"
];

const rarityOrder = {
  "Legendary": 3,
  "Rare": 2,
  "Common": 1
};

export const typeInfo = {
  "particle": {
    name: "Particle Physics",
    logo: "type_logos/quantumsymbol.png"
  },
  "electromag": {
    name: "Electromagnetism",
    logo: "type_logos/electromagsymbol.png"
  },
  "gravity": {
    name: "Gravitation",
    logo: "type_logos/gravitysymbol.png"
  },
  "thermo": {
    name: "Thermodynamics",
    logo: "type_logos/thermosymbol.png"
  },
  "astro": {
    name: "Astrophysics",
    logo: "type_logos/cosmologysymbol.png"
  },
  "condmatt": {
    name: "Condensed Matter",
    logo: "type_logos/condmattsymbol.png"
  },
  "workforce": {
    name: "Work Force",
    logo: "type_logos/workforcesymbol.png"
  },
  "item": {
    name: "Items & Events",
    logo: "type_logos/itemsymbol.png"
  }
};

// Logos of all the types of a card (main type first, then its subtypes).
function typeLogos(card) {
  const norm = t => String(t ?? "").toLowerCase().replace(/[\s_-]+/g, "");
  const keys = Object.keys(typeInfo);
  const wanted = [card.type];
  for (const key of Object.keys(card)) {
    if (!/^sub[\s_-]?types?$/i.test(key.trim())) continue;
    const v = card[key];
    wanted.push(...(Array.isArray(v) ? v : v == null ? [] : String(v).split(/[,;]/)));
  }
  const out = [];
  for (const t of wanted) {
    const k = keys.find(k => norm(k) === norm(t));
    const logo = k && typeInfo[k].logo;
    if (logo && !out.includes(logo)) out.push(logo);
  }
  return out;
}

function loadCollection() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return {};
    const clean = {};
    for (const card of cards) {
      const n = saved[card.id];
      if (Number.isSafeInteger(n) && n > 0) clean[card.id] = n;
    }
    return clean;
  } catch {
    return {};
  }
}

export let collection = loadCollection();

// Card exchange (exchange.js): give the cards of `give` and receive those of
// `get` ({ cardId: copies }). Returns false (and changes nothing) if you don't
// own the cards to give anymore.
export function exchangeCards(give, get) {
  for (const [id, n] of Object.entries(give)) {
    if ((collection[id] || 0) < n) return false;
  }
  for (const id of Object.keys(get)) {
    if (!cards.some(c => String(c.id) === String(id))) return false;
  }
  const before = { ...collection };
  for (const [id, n] of Object.entries(give)) {
    collection[id] -= n;
    if (collection[id] <= 0) delete collection[id];
  }
  for (const [id, n] of Object.entries(get)) collection[id] = (collection[id] || 0) + n;
  if (!saveCollection()) { collection = before; return false; }
  renderCollection();
  return true;
}

function saveCollection() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(collection));
    return true;
  } catch {
    $("status").textContent =
      "Your browser couldn't save the collection. Storage may be disabled or full.";
    return false;
  }
}

// Lottery weight of each rarity. A card can still override it with its own
// "weight" field in cards_data.json (e.g. "weight": 0 to keep it out of boosters).
const RARITY_WEIGHTS = { common: 20, rare: 10, legendary: 1 };

function weightOf(card) {
  if (card.weight !== undefined && card.weight !== null && String(card.weight).trim() !== "") {
    const w = Number(card.weight);
    return Number.isFinite(w) && w > 0 ? w : 0;
  }
  return RARITY_WEIGHTS[String(card.rarity ?? "").trim().toLowerCase()] ?? 0;
}

// Weighted random selection. Each draw is independent,
// so duplicate cards can appear in the same pack.
function pickCard(pool = cards) {
  const eligible = pool.filter(c => weightOf(c) > 0);

  const total = eligible.reduce((sum, c) => sum + weightOf(c), 0);
  if (!total) throw new Error("No cards have a positive weight.");

  let roll = Math.random() * total;

  for (const card of eligible) {
    roll -= weightOf(card);
    if (roll < 0) return card;
  }
  return eligible[eligible.length - 1];
}

function makeCardElement(card, count = null) {
  const article = document.createElement("article");

  const rarityClass = String(card.rarity)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-");

  article.className = `card rarity-${rarityClass}`;

  const img = document.createElement("img");
  img.src = card.image;
  img.alt = card.name;
  img.loading = "lazy";
  img.onerror = () => {
    img.alt = "Image not found: " + card.image;
  };

  const name = document.createElement("h3");
  name.textContent = card.name;

  const rarity = document.createElement("p");
  rarity.className = "rarity";
  rarity.textContent = card.rarity;

  article.append(img, name, rarity);

  if (card.description) {
    const description = document.createElement("p");
    description.className = "description";
    description.textContent = card.description;
    article.append(description);
  }

  if (count !== null) {
    const copies = document.createElement("p");
    copies.className = "count";
    copies.textContent = "Owned: " + count;
    article.append(copies);
  }


if (count !== null) {
  article.tabIndex = 0;
  article.setAttribute("role", "button");
  article.setAttribute(
    "aria-label",
    `Inspect ${card.name}, ${card.rarity}, owned: ${count}`
  );

  article.addEventListener("click", () => {
    openCardInspection(card);
  });

  article.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openCardInspection(card);
    }
  });
}

  return article;
}

const modal = $("card-modal");
let lastFocusedCard = null;

export function openCardInspection(card) {
  lastFocusedCard = document.activeElement;

  $("modal-image").src = card.image;
  $("modal-image").alt = card.name;
  $("modal-title").textContent = card.name;
  $("modal-rarity").textContent = card.rarity;
  $("modal-description").textContent =
    card.description || "No description available yet.";
  $("modal-count").textContent =
    `Owned: ${collection[card.id] || 0}`;

  const typeName = (typeInfo[card.type] || {}).name || card.type || "Unclassified";
  const stats = [typeName];
  if (card.degree !== undefined && card.degree !== "") stats.push(`Degree ${card.degree}`);
  if (card.reach !== undefined && card.reach !== "") stats.push(`Reach ${card.reach}`);
  if (card.cost !== undefined && card.cost !== "") stats.push(`Cost ${card.cost}`);
  if (card.robustness !== undefined && card.robustness !== "") stats.push(`Robustness ${card.robustness}`);
  if (card["improve robustness"] !== undefined && card["improve robustness"] !== "") {
    const permanent = String(card.permanent).toLowerCase() === "true";
    const v = String(card["improve robustness"]).trim();
    stats.push(`Robustness ${v.startsWith("-") ? v : "+" + v} (${permanent ? "permanent" : "single use"})`);
  }
  if (card.budget !== undefined && card.budget !== "") stats.push(`Budget ${card.budget}`);
  if (card["improve budget"] !== undefined && card["improve budget"] !== "") {
    const permanent = String(card.permanent).toLowerCase() === "true";
    const v = String(card["improve budget"]).trim();
    stats.push(`Budget ${v.startsWith("-") ? v : "+" + v} (${permanent ? "permanent" : "single use"})`);
  }
  if (card.workforce !== undefined && card.workforce !== "") {
    const permanent = String(card.permanent).toLowerCase() === "true";
    stats.push(`Work force +${card.workforce} (${permanent ? "permanent" : "single use"})`);
  }
  if (card.effect) {
    const pairs = Array.isArray(card.effect)
      ? (Array.isArray(card.effect[0]) ? card.effect : [card.effect])
      : Object.entries(card.effect);
    const what = pairs.map(([stat, v]) => {
      const t = String(v).trim();
      return `${stat} ${t.startsWith("-") || t.startsWith("+") ? t : "+" + t}`;
    }).join(", ");
    const conds = [].concat(card.condition ?? []).filter(Boolean);
    stats.push(conds.length
      ? `Effect: ${what} when “${conds.join("” or “")}” is in play`
      : `Effect: ${what} (always)`);
  }
  $("modal-stats").textContent = stats.join(" · ");

  modal.hidden = false;
  $("modal-close").focus();
}

function closeCardInspection() {
  modal.hidden = true;

  if (lastFocusedCard?.isConnected) {
    lastFocusedCard.focus();
  }
}

$("modal-close").addEventListener(
  "click",
  closeCardInspection
);

modal.addEventListener("click", event => {
  if (event.target === modal) {
    closeCardInspection();
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && !modal.hidden) {
    closeCardInspection();
  }
});



// Folded type sections of the collection (remembered in this browser).
const FOLD_KEY = "my-gacha-collection-folded-v1";
const folded = new Set((() => {
  try { return JSON.parse(localStorage.getItem(FOLD_KEY) || "[]"); } catch { return []; }
})());
function saveFolded() {
  try { localStorage.setItem(FOLD_KEY, JSON.stringify([...folded])); } catch { /* ignore */ }
}

function renderCollection() {
  const area = $("collection");
  area.replaceChildren();

  const owned = cards
    .filter(c => (collection[c.id] || 0) > 0)
    .sort((a, b) => {
      // Sort by type first.
      const typeA = typeOrder.indexOf(a.type);
      const typeB = typeOrder.indexOf(b.type);

      const orderA = typeA === -1 ? Infinity : typeA;
      const orderB = typeB === -1 ? Infinity : typeB;

      if (orderA !== orderB) {
        return orderA - orderB;
      }

      // Then sort by rarity, highest first.
      const rarityA = rarityOrder[a.rarity] || 0;
      const rarityB = rarityOrder[b.rarity] || 0;

      if (rarityA !== rarityB) {
        return rarityB - rarityA;
      }

      return a.name.localeCompare(b.name);
    });

  const totalCopies = Object.values(collection)
    .reduce((a, b) => a + b, 0);

  $("summary").textContent =
    `${owned.length} / ${cards.length} unique cards discovered · ` +
    `${totalCopies} total cards`;

  if (!owned.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent =
      "Your collection is empty. Draw some cards to begin!";
    area.append(empty);
    return;
  }

  // Group owned cards by type.
  const groups = new Map();

  for (const card of owned) {
    const type = card.type || "Unclassified";

    if (!groups.has(type)) {
      groups.set(type, []);
    }

    groups.get(type).push(card);
  }

  // Display a heading and a separate grid for each type.
  for (const [type, typeCards] of groups) {
    // Each type is a foldable section: click its heading to fold / unfold it.
    const section = document.createElement("details");
    section.className = "collection-type";
    section.dataset.type = type;
    section.open = !folded.has(type);
    section.addEventListener("toggle", () => {
      if (section.open) folded.delete(type); else folded.add(type);
      saveFolded();
    });

    const heading = document.createElement("summary");
    heading.className = "collection-type-heading";

    const info = typeInfo[type] || {
    name: type,
    logo: ""
    };

    if (info.logo) {
    const logo = document.createElement("img");
    logo.className = "type-logo";
    logo.src = info.logo;
    logo.alt = "";
    logo.onerror = () => logo.remove();
    heading.append(logo);
    }

    const label = document.createElement("span");
    label.textContent = info.name;
    const n = document.createElement("small");
    n.className = "type-count";
    n.textContent = `${typeCards.length} card${typeCards.length > 1 ? "s" : ""}`;
    heading.append(label, n);

    const grid = document.createElement("div");
    grid.className = "collection-type-grid";

    for (const card of typeCards) {
      grid.append(
        makeCardElement(card, collection[card.id])
      );
    }

    section.append(heading, grid);
    area.append(section);
  }
}



let selectionStep = 0;
let selectionSession = 0;
let chosenCards = [];

// ---- Lottery credits --------------------------------------------------------
// One free booster per day (local date), plus one bonus booster per online win.
// A started booster is remembered ("pending") so a reload can't lose or redo it.
// Note: like the collection, this is only saved in this browser.
const LOTTERY_KEY = "my-gacha-lottery-v1";
const FREE_PER_DAY = 1;
const today = () => new Date().toLocaleDateString("en-CA");   // YYYY-MM-DD, local time

function loadLottery() {
  try {
    const o = JSON.parse(localStorage.getItem(LOTTERY_KEY) || "{}") || {};
    return {
      day: typeof o.day === "string" ? o.day : "",
      freeUsed: Number.isSafeInteger(o.freeUsed) ? o.freeUsed : 0,
      bonus: Number.isSafeInteger(o.bonus) && o.bonus > 0 ? o.bonus : 0,
      pending: Number.isSafeInteger(o.pending) && o.pending > 0 ? Math.min(o.pending, 3) : 0,
      codes: Array.isArray(o.codes) ? o.codes.map(String) : []
    };
  } catch {
    return { day: "", freeUsed: 0, bonus: 0, pending: 0, codes: [] };
  }
}
let lottery = loadLottery();
function saveLottery() {
  try { localStorage.setItem(LOTTERY_KEY, JSON.stringify(lottery)); } catch { /* ignore */ }
}
function freeLeft() {
  if (lottery.day !== today()) { lottery.day = today(); lottery.freeUsed = 0; }
  return Math.max(0, FREE_PER_DAY - lottery.freeUsed);
}
const boostersLeft = () => freeLeft() + lottery.bonus;

// Spend one booster (the free one first). Returns false if none is left.
function spendBooster() {
  if (freeLeft() > 0) lottery.freeUsed++;
  else if (lottery.bonus > 0) lottery.bonus--;
  else return false;
  saveLottery();
  return true;
}

// Called by the game after an online win.
export function grantBoosters(n = 1) {
  lottery.bonus += Math.max(0, n | 0);
  saveLottery();
  renderLottery();
}

function timeToMidnight() {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const min = Math.max(1, Math.ceil((next - now) / 60000));
  return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min` : `${min} min`;
}

function renderLottery() {
  const btn = $("draw");
  const info = $("lottery-info");
  if (!btn || !info) return;
  const busy = selectionStep > 0;
  if (lottery.pending > 0 && !busy) {
    btn.disabled = false;
    btn.textContent = `Continue your booster (${lottery.pending} card${lottery.pending > 1 ? "s" : ""} left)`;
  } else {
    btn.textContent = "Open booster";
    btn.disabled = busy || boostersLeft() <= 0;
  }
  if (lottery.pending > 0 && !busy) {
    info.textContent = "You have a booster in progress: finish choosing its cards.";
    return;
  }
  const free = freeLeft(), bonus = lottery.bonus;
  const parts = [];
  if (free) parts.push("your free booster of the day is ready");
  if (bonus) parts.push(`${bonus} bonus booster${bonus > 1 ? "s" : ""} won in online games`);
  info.textContent = parts.length
    ? parts.join(" · ").replace(/^./, c => c.toUpperCase()) + "."
    : `No booster left today: next free booster in ${timeToMidnight()}. Win an online game to earn one more!`;
}
setInterval(renderLottery, 30000);

// ---- Codes (the list is in codes.js) ------------------------------------------
// Each code can be used once per browser.
const totalOwned = () => Object.values(collection).reduce((a, b) => a + b, 0);
const normKey = t => String(t ?? "").toLowerCase().replace(/[\s_&-]+/g, "");

// Main type and subtypes of a card, as type keys ("thermo", ...).
function cardTypeKeys(card) {
  const out = new Set([normKey(card.type)]);
  for (const key of Object.keys(card)) {
    if (!/^sub[\s_-]?types?$/i.test(key.trim())) continue;
    const v = card[key];
    for (const t of Array.isArray(v) ? v : v == null ? [] : String(v).split(/[,;]/)) out.add(normKey(t));
  }
  return out;
}
// "thermo" or "Thermodynamics" -> "thermo"
function typeKey(t) {
  const n = normKey(t);
  const k = Object.keys(typeInfo).find(k => normKey(k) === n || normKey(typeInfo[k].name) === n);
  return k ? normKey(k) : n;
}
const asList = v => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);

// The codes are in codes.js (a normal module, like the other files).
async function loadCodes() {
  const mod = await import("./codes.js");
  return (Array.isArray(mod.default) ? mod.default : []).filter(c => c && c.password);
}

async function redeemCode(raw) {
  const code = String(raw || "").trim().toLowerCase();
  const msg = $("code-message");
  if (!code) return;
  let list;
  try {
    list = await loadCodes();
  } catch (err) {
    console.error(err);
    msg.textContent = `The codes couldn't be loaded: ${err.message}`;
    return;
  }
  const def = list.find(c => String(c.password).trim().toLowerCase() === code);
  if (!def) { msg.textContent = "Unknown code."; return; }
  if (lottery.codes.includes(code)) { msg.textContent = "You have already used this code."; return; }

  let got = [];
  let title = "Your new cards";
  if (def.kind === "single") {
    const card = cards.find(c => String(c.id) === String(def.id)) ||
      cards.find(c => Number(c.id) === Number(def.id) && !Number.isNaN(Number(def.id)));   // 19 = "019"
    if (!card) { msg.textContent = `This code points to card "${def.id}", which doesn't exist.`; return; }
    got = [card];
    title = `You unlocked ${card.name}!`;
  } else {
    const opts = def.options || {};
    if (Number.isFinite(opts.onlyIfFewerThan) && totalOwned() >= opts.onlyIfFewerThan) {
      msg.textContent = `This code is only for players with fewer than ${opts.onlyIfFewerThan} cards.`;
      return;
    }
    const types = asList(def.types).map(typeKey);
    const rarities = asList(def.rarities).map(r => String(r).trim().toLowerCase());
    const pool = cards.filter(c =>
      (!types.length || types.some(t => cardTypeKeys(c).has(t))) &&
      (!rarities.length || rarities.includes(String(c.rarity || "").trim().toLowerCase())) &&
      weightOf(c) > 0);
    if (!pool.length) { msg.textContent = "No card matches this code."; return; }
    const n = Math.max(0, Math.min(100, Math.floor(Number(def.number) || 0)));
    got = Array.from({ length: n }, () => pickCard(pool));
    title = n === 1 ? "Your new card" : `Your ${n} new cards`;
  }

  for (const card of got) collection[card.id] = (collection[card.id] || 0) + 1;
  if (!saveCollection()) return;
  lottery.codes.push(code);
  saveLottery();
  renderCollection();
  $("code-input").value = "";
  msg.textContent = `Code accepted: ${got.length === 1 ? got[0].name + " was" : got.length + " new cards were"} added to your collection.`;
  // Show them in the "new cards" area.
  $("results").replaceChildren();
  $("choices-title").hidden = true;
  $("chosen-title").hidden = false;
  $("chosen-title").textContent = title;
  const area = $("chosen-cards");
  area.replaceChildren();
  got.forEach((card, i) => {
    const el = makeCardElement(card, collection[card.id]);
    el.classList.add("reveal");
    el.style.animationDelay = `${Math.min(i, 30) * 60}ms`;
    area.append(el);
  });
}


function startBoosterSelection() {
  if (selectionStep > 0) return;
  if (lottery.pending <= 0) {
    if (!spendBooster()) { renderLottery(); return; }
    lottery.pending = 3;
    saveLottery();
  }
  const session = ++selectionSession;

  selectionStep = 4 - lottery.pending;
  chosenCards = [];
  $("chosen-title").textContent = "Your new cards";

  $("chosen-cards").replaceChildren();
  $("chosen-title").hidden = true;
  $("choices-title").hidden = false;

  $("draw").disabled = true;
  renderLottery();

  showMysteryChoices(session);
}


function showMysteryChoices(session) {
  if (session !== selectionSession) return;

  const results = $("results");
  results.replaceChildren();

  $("status").textContent =
    `Choose a card — ${selectionStep} of 3`;

  const choices = Array.from(
    { length: 3 },
    () => pickCard()
  );

  for (const card of choices) {
    const element = makeCardElement(card);

    element.classList.add("mystery");

    // Show the type logo(s) on top of the blurred card.
    const logos = typeLogos(card);
    if (logos.length) {
      element.classList.add("has-logos");
      const box = document.createElement("div");
      box.className = "mystery-logos";
      for (const src of logos) {
        const logo = document.createElement("img");
        logo.src = src;
        logo.alt = "";
        logo.onerror = () => {
          logo.remove();
          if (!box.children.length) element.classList.remove("has-logos");
        };
        box.append(logo);
      }
      element.append(box);
    }
    element.tabIndex = 0;
    element.setAttribute("role", "button");
    element.setAttribute(
      "aria-label",
      `Mystery card, ${card.rarity}. Select this card.`
    );

    element.addEventListener("click", () => {
      chooseMysteryCard(card, session);
    });

    element.addEventListener("keydown", event => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        chooseMysteryCard(card, session);
      }
    });

    results.append(element);
  }
}


function chooseMysteryCard(card, session) {
  if (session !== selectionSession) return;

  const results = $("results");
  results.replaceChildren();

  // Record and reveal the chosen card.
  chosenCards.push(card);

  collection[card.id] = (collection[card.id] || 0) + 1;
  saveCollection();
  lottery.pending = Math.max(0, 3 - selectionStep);
  saveLottery();
  renderCollection();

  const chosenArea = $("chosen-cards");
  const chosenTitle = $("chosen-title");

  chosenTitle.hidden = false;

  const revealed = makeCardElement(
    card,
    collection[card.id]
  );

  revealed.classList.add("reveal");
  chosenArea.append(revealed);

  const chosenStep = selectionStep;
  selectionStep++;

  if (chosenStep < 3) {
    $("choices-title").hidden = false;

    $("status").textContent =
      `Card ${chosenStep} of 3 selected!`;

    setTimeout(() => {
      if (session !== selectionSession) return;
      showMysteryChoices(session);
    }, 700);
  } else {
    $("choices-title").hidden = true;
    selectionStep = 0;
    renderLottery();

    $("status").textContent =
      "Booster opened.";
  }
}


$("draw").addEventListener("click", startBoosterSelection);
$("code-form").addEventListener("submit", event => {
  event.preventDefault();
  redeemCode($("code-input").value);
});

function foldAll(fold) {
  document.querySelectorAll("#collection .collection-type").forEach(d => { d.open = !fold; });
}
$("fold-all").addEventListener("click", () => foldAll(true));
$("unfold-all").addEventListener("click", () => foldAll(false));

$("reset").addEventListener("click", () => {
  if (!confirm("Delete your saved collection from this browser?")) return;

  selectionSession++;
  selectionStep = 0;
  lottery.pending = 0;
  saveLottery();
  renderLottery();

  collection = {};
  saveCollection();
  $("results").replaceChildren();
  renderCollection();
  $("status").textContent = "Your collection has been reset.";

  $("chosen-cards").replaceChildren();
  $("chosen-title").hidden = true;
  $("choices-title").hidden = true;
  $("results").replaceChildren(); 
});

renderCollection();
renderLottery();

// ---- Physics logos orbiting the title ------------------------------------------
// The logos of the physics types (not items / work force) move along an
// ellipse around the page title: behind it on the upper half, in front of it
// (and a bit larger) on the lower half. Still for visitors who asked their
// system for reduced motion.
const ORBIT_SECONDS = 28;   // time for one full turn

function setupTitleOrbit() {
  const header = document.querySelector("header");
  const title = header && header.querySelector("h1");
  if (!title) return;
  if (header.querySelector(".title-orbit")) return;   // already running (never draw it twice)
  const sources = Object.entries(typeInfo)
    .filter(([key, info]) => key !== "item" && key !== "workforce" && info.logo)
    .map(([, info]) => info.logo);
  if (!sources.length) return;

  const layer = document.createElement("div");
  layer.className = "title-orbit";
  layer.setAttribute("aria-hidden", "true");
  let logos = sources.map(src => {
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    img.onerror = () => { img.remove(); logos = logos.filter(l => l !== img); };
    layer.append(img);
    return img;
  });
  header.append(layer);
  header.classList.add("has-orbit");

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  let start = performance.now();

  function frame(now) {
    const h = header.getBoundingClientRect();
    // size of the title text itself (the h1 element spans the whole width)
    const range = document.createRange();
    range.selectNodeContents(title);
    const t = range.getBoundingClientRect();
    if (t.width && logos.length) {
      const cx = t.left - h.left + t.width / 2;
      const cy = t.top - h.top + t.height / 2;
      const size = Math.max(18, Math.min(48, t.height * 0.75));
      const a = Math.min(t.width / 2 + size * 0.9,         // horizontal radius,
        Math.min(cx, h.width - cx) - size * 0.6);          // kept inside the screen
      const b = Math.min(t.height / 2 + size * 0.55,       // vertical radius, kept
        Math.max(cy, h.height - cy) - size * 0.2);         // inside the header
      const turn = still.matches ? 0 : ((now - start) / 1000) / ORBIT_SECONDS;
      logos.forEach((img, i) => {
        const angle = 2 * Math.PI * (turn + i / logos.length);
        const depth = Math.sin(angle);                     // -1 back ... +1 front
        const scale = 0.78 + 0.22 * (depth + 1) / 2;
        const x = cx + a * Math.cos(angle) - size / 2;
        const y = cy + b * depth - size / 2;
        img.style.width = img.style.height = `${size}px`;
        img.style.transform = `translate(${x}px, ${y}px) scale(${scale}) rotate(-90deg)`;
        img.style.zIndex = depth > 0 ? "3" : "1";
        img.style.opacity = String(0.55 + 0.45 * (depth + 1) / 2);
      });
    }
    if (!still.matches) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
  still.addEventListener?.("change", () => { start = performance.now(); requestAnimationFrame(frame); });
  window.addEventListener("resize", () => { if (still.matches) requestAnimationFrame(frame); });
  // The header changes size when switching tabs (compact header on Deck / Play).
  new ResizeObserver(() => { if (still.matches) requestAnimationFrame(frame); }).observe(header);
}

setupTitleOrbit();