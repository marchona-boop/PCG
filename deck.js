// Deck builder: each player picks the cards of their decks from their own
// collection. Several decks can be saved in this browser; the selected one is
// used by solo and online games (game.js calls deckForGame()).

import { cards, typeInfo, collection, openCardInspection } from "./script.js";

// ---- Tunable settings -------------------------------------------------------
// A deck has exactly DECK_SIZE cards (set DECK_MIN lower to allow smaller decks).
export const DECK_MAX = 20;
export const DECK_MIN = DECK_MAX;
const DECKS_KEY = "my-gacha-decks-v1";
const OLD_DECK_KEY = "my-gacha-deck-v1";      // single deck of older versions (imported once)
export const MAX_DECKS = 12;
// At most this many cards of each rarity in a deck (rarities not listed: no limit).
export const RARITY_LIMITS = { Legendary: 5, Rare: 10 };
// At most this many copies of a same card of these rarities.
export const MAX_COPIES = { Legendary: 1 };
// -----------------------------------------------------------------------------

const $ = id => document.getElementById(id);
const norm = t => String(t ?? "").toLowerCase().replace(/[\s_-]+/g, "");
const typeOrder = ["workforce", "item", "particle", "astro", "gravity", "condmatt", "thermo", "electromag", "hydro"];
const rarityRank = { Legendary: 3, Rare: 2, Common: 1 };

// Folded type groups in the deck builder (remembered in this browser).
const DECK_FOLD_KEY = "my-gacha-deck-folded-v1";
const folded = new Set((() => {
  try { return JSON.parse(localStorage.getItem(DECK_FOLD_KEY) || "[]"); } catch { return []; }
})());
function saveFolded() {
  try { localStorage.setItem(DECK_FOLD_KEY, JSON.stringify([...folded])); } catch { /* ignore */ }
}

// store = { active: deck id, decks: [{ id, name, cards: { cardId: copies } }] }
// deck = the cards of the selected deck (the one being edited and played).
let store = loadStore();
let deck = activeDeck().cards;

function cleanCards(saved) {
  const clean = {};
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return clean;
  for (const [id, n] of Object.entries(saved)) {
    if (Number.isSafeInteger(n) && n > 0) clean[id] = n;
  }
  return clean;
}

function newDeckId() {
  return "d" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

function loadStore() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(DECKS_KEY) || "null"); } catch { /* ignore */ }
  const decks = saved && Array.isArray(saved.decks)
    ? saved.decks
      .filter(d => d && typeof d === "object")
      .map((d, i) => ({ id: String(d.id || newDeckId()), name: String(d.name || `Deck ${i + 1}`).slice(0, 30), cards: cleanCards(d.cards) }))
    : [];
  if (!decks.length) {
    // First time: import the single deck of older versions.
    let old = {};
    try { old = cleanCards(JSON.parse(localStorage.getItem(OLD_DECK_KEY) || "{}")); } catch { /* ignore */ }
    decks.push({ id: newDeckId(), name: "Deck 1", cards: old });
  }
  const active = saved && decks.some(d => d.id === saved.active) ? saved.active : decks[0].id;
  return { active, decks };
}

function activeDeck() {
  return store.decks.find(d => d.id === store.active) || store.decks[0];
}

function saveDeck() {
  activeDeck().cards = deck;
  try { localStorage.setItem(DECKS_KEY, JSON.stringify(store)); } catch { /* ignore */ }
}

// ---- several decks ----
export function deckList() {
  return store.decks.map(d => ({ id: d.id, name: d.name, active: d.id === store.active, ...deckStatus(d.cards) }));
}

export function selectDeck(id) {
  if (!store.decks.some(d => d.id === id)) return;
  store.active = id;
  deck = activeDeck().cards;
  saveDeck();
  renderDeckBuilder();
  renderPlayDeckLine();
}

function newDeck(copyFrom = null) {
  if (store.decks.length >= MAX_DECKS) { flash(`You can keep at most ${MAX_DECKS} decks: delete one first.`); return; }
  const names = new Set(store.decks.map(d => d.name));
  let name;
  if (copyFrom) {
    name = `${copyFrom.name} (copy)`.slice(0, 30);
  } else {
    let i = store.decks.length + 1;
    while (names.has(`Deck ${i}`)) i++;
    name = `Deck ${i}`;
  }
  const d = { id: newDeckId(), name, cards: copyFrom ? { ...copyFrom.cards } : {} };
  store.decks.push(d);
  selectDeck(d.id);
  if (!copyFrom) $("deck-name").select();
}

function deleteDeck() {
  const d = activeDeck();
  if (store.decks.length <= 1) {
    if (Object.keys(d.cards).length && !confirm(`Empty “${d.name}”? (It is your only deck.)`)) return;
    deck = {};
    saveDeck();
    renderDeckBuilder();
    renderPlayDeckLine();
    return;
  }
  if (!confirm(`Delete the deck “${d.name}”?`)) return;
  const i = store.decks.indexOf(d);
  store.decks.splice(i, 1);
  selectDeck(store.decks[Math.max(0, i - 1)].id);
}

function renameDeck(name) {
  const d = activeDeck();
  d.name = String(name).trim().slice(0, 30) || d.name;
  saveDeck();
  renderDeckTabs();
  renderPlayDeckLine();
}

const owned = id => collection[id] || 0;

// Copies of each card actually usable: a card you own twice can be in the deck
// at most twice (the saved deck is trimmed, e.g. after a collection reset).
function usableDeck(d = deck) {
  const out = {};
  for (const [id, n] of Object.entries(d)) {
    const k = Math.min(n, owned(id));
    if (k > 0) out[id] = k;
  }
  return out;
}

const cardOf = id => cards.find(c => String(c.id) === String(id));
const rarityKey = card => {
  const r = String((card && card.rarity) || "").trim().toLowerCase();
  return Object.keys(RARITY_LIMITS).find(k => k.toLowerCase() === r) || null;
};

// Number of cards of each limited rarity in a deck ({ id: copies }).
function rarityCounts(d) {
  const out = Object.fromEntries(Object.keys(RARITY_LIMITS).map(k => [k, 0]));
  for (const [id, n] of Object.entries(d)) {
    const k = rarityKey(cardOf(id));
    if (k) out[k] += n;
  }
  return out;
}

const maxCopies = card => {
  const r = String((card && card.rarity) || "").trim().toLowerCase();
  const k = Object.keys(MAX_COPIES).find(x => x.toLowerCase() === r);
  return k ? MAX_COPIES[k] : Infinity;
};

// What breaks the rarity rules in a deck: [{ rarity, text }] (empty if fine).
function rarityProblems(d) {
  const counts = rarityCounts(d);
  const out = Object.entries(RARITY_LIMITS)
    .filter(([k, limit]) => counts[k] > limit)
    .map(([k, limit]) => ({
      rarity: k,
      text: `remove ${counts[k] - limit} ${k.toLowerCase()} card(s) (${counts[k]} in the deck, at most ${limit} allowed)`
    }));
  for (const [id, n] of Object.entries(d)) {
    const card = cardOf(id);
    const max = maxCopies(card);
    if (n > max) {
      out.push({
        rarity: card.rarity,
        text: `remove ${n - max} copy(ies) of ${card.name} (a ${String(card.rarity).toLowerCase()} card ` +
          `can be in a deck ${max === 1 ? "only once" : `at most ${max} times`})`
      });
    }
  }
  return out;
}

// Why one more copy of this card can't join the deck d ("" if it can).
function noRoomReason(d, id) {
  const card = cardOf(id);
  if ((d[id] || 0) >= maxCopies(card)) {
    const max = maxCopies(card);
    return `A ${String(card.rarity).toLowerCase()} card can be in a deck ${max === 1 ? "only once" : `at most ${max} times`}.`;
  }
  const k = rarityKey(card);
  if (k && rarityCounts(d)[k] >= RARITY_LIMITS[k]) {
    return `A deck can hold at most ${RARITY_LIMITS[k]} ${k.toLowerCase()} cards.`;
  }
  return "";
}
const rarityRoom = (d, id) => !noRoomReason(d, id);

const deckCount = () => Object.values(usableDeck()).reduce((a, b) => a + b, 0);

// { count, valid } of a deck's cards (as usable with your collection).
function deckStatus(cardsOfDeck) {
  const u = usableDeck(cardsOfDeck);
  const count = Object.values(u).reduce((a, b) => a + b, 0);
  return { count, valid: count >= DECK_MIN && !rarityProblems(u).length };
}
const ownedTotal = () => Object.values(collection).reduce((a, b) => a + b, 0);

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

// The deck to play with, as a shuffled list of card ids.
// Returns { ids, custom } -- custom is false when a random deck from the
// whole collection is used because no valid deck was built.
export function deckForGame() {
  const chosen = usableDeck();
  const count = Object.values(chosen).reduce((a, b) => a + b, 0);
  const ids = [];
  if (count >= DECK_MIN && !rarityProblems(chosen).length) {
    for (const [id, n] of Object.entries(chosen)) for (let i = 0; i < n; i++) ids.push(String(id));
    return { ids: shuffle(ids).slice(0, DECK_MAX), custom: true };
  }
  // Random deck from the whole collection, within the rarity limits.
  for (const card of cards) for (let i = 0; i < owned(card.id); i++) ids.push(String(card.id));
  const picked = {};
  const out = [];
  for (const id of shuffle(ids)) {
    if (out.length >= DECK_MAX) break;
    if (!rarityRoom(picked, id)) continue;
    picked[id] = (picked[id] || 0) + 1;
    out.push(id);
  }
  return { ids: out, custom: false };
}

// Short description for the Play tab.
export function deckSummary() {
  const n = deckCount();
  const bad = rarityProblems(usableDeck());
  if (n >= DECK_MIN && bad.length) {
    return "breaks the rarity rules (see the Deck tab): a random deck will be used until it is fixed";
  }
  if (n >= DECK_MIN) return `${n} cards, ready`;
  if (!ownedTotal()) return "no cards yet — open some boosters";
  return n
    ? `${n}/${DECK_MAX} cards: a random deck will be used until it is complete`
    : "empty: a random deck from your collection will be used";
}

// ---- editing ----
function setCopies(id, n) {
  n = Math.max(0, Math.min(n, owned(id)));
  if (n > 0) deck[id] = n; else delete deck[id];
  saveDeck();
  renderDeckBuilder();
}

function add(id) {
  const now = usableDeck()[id] || 0;
  if (deckCount() >= DECK_MAX) { flash(`The deck is full (${DECK_MAX} cards): remove a card first.`); return; }
  if (now >= owned(id)) { flash("You don't own more copies of this card."); return; }
  const reason = noRoomReason(usableDeck(), id);
  if (reason) { flash(reason); return; }
  setCopies(id, now + 1);
}

function remove(id) {
  setCopies(id, (usableDeck()[id] || 0) - 1);
}

function autofill() {
  // Fill the free places with random cards you own and haven't put in yet.
  const current = usableDeck();
  const pool = [];
  for (const card of cards) {
    const free = owned(card.id) - (current[card.id] || 0);
    for (let i = 0; i < free; i++) pool.push(String(card.id));
  }
  shuffle(pool);
  let room = DECK_MAX - deckCount();
  deck = { ...current };
  for (const id of pool) {
    if (room <= 0) break;
    if (!rarityRoom(deck, id)) continue;
    deck[id] = (deck[id] || 0) + 1;
    room--;
  }
  saveDeck();
  renderDeckBuilder();
}

function clearDeck() {
  if (deckCount() && !confirm(`Remove all cards from “${activeDeck().name}”?`)) return;
  deck = {};
  saveDeck();
  renderDeckBuilder();
}

let flashTimer = null;
function flash(text) {
  $("deck-message").textContent = text;
  $("deck-pill-message").textContent = text;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => {
    $("deck-message").textContent = "";
    $("deck-pill-message").textContent = "";
  }, 2500);
}

// ---- rendering ----
function kindOf(card) {
  const t = norm(card.type);
  if (t === "workforce") return "workforce";
  if (t === "item") return "item";
  return "play";
}

function cardTile(card, inDeck) {
  const el = document.createElement("article");
  const rarityClass = String(card.rarity).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  el.className = `card deck-card rarity-${rarityClass}` + (inDeck ? " in-deck" : "");

  const img = document.createElement("img");
  img.src = card.image;
  img.alt = card.name;
  img.loading = "lazy";
  img.title = "Click to inspect";
  img.addEventListener("click", () => openCardInspection(card));

  const name = document.createElement("h3");
  name.textContent = card.name;

  const row = document.createElement("div");
  row.className = "deck-count-row";
  const minus = document.createElement("button");
  minus.type = "button";
  minus.className = "secondary deck-btn";
  minus.textContent = "−";
  minus.disabled = !inDeck;
  minus.setAttribute("aria-label", `Remove one ${card.name} from the deck`);
  minus.addEventListener("click", () => remove(String(card.id)));
  const count = document.createElement("span");
  count.className = "deck-count";
  count.textContent = `${inDeck} / ${owned(card.id)}`;
  count.title = "In deck / owned";
  const plus = document.createElement("button");
  plus.type = "button";
  plus.className = "secondary deck-btn";
  plus.textContent = "+";
  const noRoom = noRoomReason(usableDeck(), String(card.id));
  plus.disabled = inDeck >= owned(card.id) || deckCount() >= DECK_MAX || !!noRoom;
  if (noRoom && inDeck < owned(card.id)) plus.title = noRoom;
  plus.setAttribute("aria-label", `Add one ${card.name} to the deck`);
  plus.addEventListener("click", () => add(String(card.id)));
  row.append(minus, count, plus);

  el.append(img, name, row);
  return el;
}

// Deck tabs at the top of the Deck view.
function renderDeckTabs() {
  const box = $("deck-tabs");
  if (!box) return;
  box.replaceChildren(...store.decks.map(d => {
    const st = deckStatus(d.cards);
    const b = document.createElement("button");
    b.type = "button";
    b.className = "deck-tab" + (d.id === store.active ? " active" : "") + (st.valid ? " valid" : "");
    b.setAttribute("aria-pressed", String(d.id === store.active));
    const name = document.createElement("span");
    name.className = "deck-tab-name";
    name.textContent = d.name;
    const count = document.createElement("span");
    count.className = "deck-tab-count";
    count.textContent = st.valid ? "✓" : `${st.count}/${DECK_MAX}`;
    b.title = st.valid ? "Ready to play" : `${st.count}/${DECK_MAX} cards — not ready yet`;
    b.append(name, count);
    b.addEventListener("click", () => selectDeck(d.id));
    return b;
  }));
  const add = document.createElement("button");
  add.type = "button";
  add.className = "deck-tab deck-tab-new";
  add.textContent = "+ New deck";
  add.disabled = store.decks.length >= MAX_DECKS;
  add.addEventListener("click", () => newDeck());
  box.append(add);
  const name = $("deck-name");
  if (name && document.activeElement !== name) name.value = activeDeck().name;
  $("deck-delete").textContent = store.decks.length > 1 ? "Delete deck" : "Empty deck";
  $("deck-duplicate").disabled = store.decks.length >= MAX_DECKS;
}

// Deck chooser on the Play tab.
export function renderPlayDeckLine() {
  const sel = $("deck-select");
  if (!sel) return;
  sel.replaceChildren(...store.decks.map(d => {
    const o = document.createElement("option");
    const st = deckStatus(d.cards);
    o.value = d.id;
    o.textContent = `${d.name}${st.valid ? "" : ` (${st.count}/${DECK_MAX})`}`;
    o.selected = d.id === store.active;
    return o;
  }));
  $("deck-line-text").textContent = deckSummary();
}

export function renderDeckBuilder() {
  renderDeckTabs();
  const area = $("deck-cards");
  if (!area) return;
  area.replaceChildren();
  const current = usableDeck();
  const n = deckCount();

  // header: count + validity + composition
  const kinds = { play: 0, workforce: 0, item: 0 };
  for (const [id, k] of Object.entries(current)) {
    const card = cards.find(c => String(c.id) === id);
    if (card) kinds[kindOf(card)] += k;
  }
  $("deck-size").textContent = `${n} / ${DECK_MAX}`;
  const bad = rarityProblems(current);
  const valid = n >= DECK_MIN && !bad.length;
  $("deck-size").className = valid ? "ok" : "short";
  $("deck-pill-count").textContent = `${n} / ${DECK_MAX}`;
  $("deck-pill-count").className = valid ? "ok" : "short";
  const total = ownedTotal();
  const fix = bad.map(b => b.text).join("; ");
  $("deck-validity").textContent = bad.length
    ? `This deck breaks the rarity rules: ${fix}. Until then a random deck is used.`
    : n >= DECK_MIN
      ? "Ready to play."
      : total < DECK_MAX
        ? `A deck needs ${DECK_MAX} cards and you own ${total}: open more boosters. Until then a random deck is used.`
        : `Add ${DECK_MAX - n} more card(s): a deck needs exactly ${DECK_MAX}.`;
  $("deck-validity").classList.toggle("deck-problem", bad.length > 0);
  $("deck-play").disabled = !valid;
  $("deck-play").title = bad.length ? "The deck breaks the rarity rules"
    : n < DECK_MIN ? `The deck needs exactly ${DECK_MAX} cards` : "";
  const rc = rarityCounts(current);
  const legendaryOnce = Object.keys(MAX_COPIES).length ? " · legendary cards: one copy each" : "";
  $("deck-composition").textContent =
    `${kinds.play} regular · ${kinds.workforce} work force · ${kinds.item} item(s) · ` +
    Object.entries(RARITY_LIMITS).map(([k, limit]) => `${rc[k]}/${limit} ${k.toLowerCase()}`).join(" · ") + legendaryOnce;

  const ownedCards = cards.filter(c => owned(c.id) > 0);
  if (!ownedCards.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Your collection is empty. Open some boosters first!";
    area.append(empty);
    return;
  }

  // group by type, like the collection
  ownedCards.sort((a, b) => {
    const ta = typeOrder.indexOf(norm(a.type)), tb = typeOrder.indexOf(norm(b.type));
    const oa = ta === -1 ? 99 : ta, ob = tb === -1 ? 99 : tb;
    if (oa !== ob) return oa - ob;
    const ra = rarityRank[a.rarity] || 0, rb = rarityRank[b.rarity] || 0;
    if (ra !== rb) return rb - ra;
    return String(a.name).localeCompare(String(b.name));
  });
  const groups = new Map();
  for (const card of ownedCards) {
    const t = card.type || "Unclassified";
    if (!groups.has(t)) groups.set(t, []);
    groups.get(t).push(card);
  }
  for (const [type, list] of groups) {
    const section = document.createElement("details");
    section.className = "deck-type";
    section.open = !folded.has(type);
    section.addEventListener("toggle", () => {
      if (section.open) folded.delete(type); else folded.add(type);
      saveFolded();
    });
    const h = document.createElement("summary");
    h.className = "deck-type-heading";
    const inType = list.reduce((s, c) => s + (current[String(c.id)] || 0), 0);
    h.textContent = `${(typeInfo[type] || {}).name || type}` + (inType ? ` · ${inType} in deck` : "");
    const grid = document.createElement("div");
    grid.className = "deck-grid";
    for (const card of list) grid.append(cardTile(card, current[String(card.id)] || 0));
    section.append(h, grid);
    area.append(section);
  }
}

// ---- wiring ----
$("deck-autofill").addEventListener("click", autofill);
$("deck-name").addEventListener("input", e => renameDeck(e.target.value));
$("deck-name").addEventListener("change", e => { renameDeck(e.target.value); e.target.value = activeDeck().name; });
$("deck-duplicate").addEventListener("click", () => newDeck(activeDeck()));
$("deck-delete").addEventListener("click", deleteDeck);
$("deck-select").addEventListener("change", e => selectDeck(e.target.value));
$("deck-clear").addEventListener("click", clearDeck);
renderDeckBuilder();
renderPlayDeckLine();

// The small pinned counter only shows once the deck header has scrolled away.
{
  const header = document.querySelector("#deck-view .deck-header");
  const pill = document.querySelector("#deck-view .deck-pill");
  if (header && pill && "IntersectionObserver" in window) {
    new IntersectionObserver(([entry]) => {
      pill.classList.toggle("shown", !entry.isIntersecting);
    }).observe(header);
  } else if (pill) {
    pill.classList.add("shown");
  }
}