// Card game mode: play cards from your collection onto the board.
//
// Rules
// - A deck is shuffled from the cards you own (each owned copy counts).
// - You start with HAND_SIZE cards. Each turn you make up to PLAYS_PER_TURN
//   plays (play a card or an item, place work force on the bench, build a
//   facility, discard), then draw one card. You can end your turn earlier, or
//   pass without playing. "Play alone" special cards (e.g. Draw 3 cards) don't
//   count as a play.
// - Every card has a "cost". To play it you need that much work force:
//     * permanent work force cards sit on the work force board and give their
//       full value again every turn (unspent work force does not carry over);
//     * single-use work force cards stay in your hand and are consumed when
//       they are used to pay.
//   Payment is automatic: the board pays first, then the cheapest combination
//   of single-use cards in your hand covers the rest (any excess is lost).
// - Placing a permanent work force card on the work force board is one of the
//   plays of the turn (and its cost, if any, must be paid).
// - Facilities ("special": "facility") are work force cards that create a new
//   board slot: see the Facilities section below.
// - A card can go on an empty board slot, or on top of a stack whose top card
//   SHARES A TYPE OR SUBTYPE with it and has a STRICTLY HIGHER degree.
//   Subtypes are listed as "subtypes": ["a", "b"] in cards_data.json.
// - Item cards ("type": "item") change the robustness of a card on the board
//   by their "improve robustness" value (positive or negative). Using one is
//   one of your plays for the turn, and it is paid like any other card.
//     * permanent items attach to the targeted card (any card in a stack) and
//       modify its robustness for as long as that card stays on the board;
//     * single-use items can only be used on a card they would destroy.
//   When a card's robustness drops to 0 or below, it is destroyed together
//   with every card stacked above it (and the items attached to them).
//   Cards without a "robustness" stat cannot be destroyed.
//   Items with an "improve budget" stat work the same way on the permanent
//   work force cards on the work force board: their "budget" is changed, and a
//   work force card whose budget drops to 0 or below is destroyed.
// - Conditional effects: a card with
//     "condition": ["text1", "text2"],
//     "effect": [["reach", "+10"], ["robustness", "-5"]]
//   gets the effect while it is on a board AND at least one OTHER card of the
//   same stack has "text1" or "text2" in its name (case-insensitive). All the
//   cards on the work force board count as one stack. Any numeric stat can be
//   changed (reach, robustness, budget, workforce, degree, ...). A card without
//   "condition" but with "effect" has its effect always on while on a board.
//   If an effect drops a robustness or budget to 0 or below, the card is
//   destroyed like with items.
// - Score = sum of the reach of every card on the main board.
// - The game ends when your hand is empty, when the deck is empty and no card
//   can be played, or when you press "End game".
// - Two-player games ("Play against someone online"): one player hosts and
//   sends an invitation link, the other joins. Each plays from their own
//   collection; players alternate turns until a player starts a turn with an
//   empty deck: that round is the last one (both players get a last turn),
//   then the highest total reach wins. Cards can also be played on the
//   opponent's board or bench (they then belong to the opponent). Items can target cards on either side.
//   Connection: PeerJS (browser to browser; peerjs.min.js must sit next to
//   index.html). Add ?local=1 to the address to test with two tabs instead.

import { cards, typeInfo, collection, openCardInspection } from "./script.js";
// (namespace import: still loads if the browser has an older script.js cached)
import * as mainScript from "./script.js";
import { deckForGame, renderPlayDeckLine, renderDeckBuilder } from "./deck.js?v=2026-12-12b";
import { renderExchange } from "./exchange.js?v=2026-12-12";
import { specialFor } from "./special_cards/index.js?v=2026-12-12b";

const GAME_VERSION = "2026-12-12";

// ---- Tunable settings -------------------------------------------------------
const HAND_SIZE = 5;          // cards in hand at the start
const DECK_SIZE = 20;         // cards dealt into the deck (if you own enough)
const BOARD_SLOTS = 4;        // number of stacks that fit on the main board
const WORKFORCE_TYPE = "workforce";
const ITEM_TYPE = "item";
const ROBUSTNESS_FIELD = "robustness";
const IMPROVE_FIELD = "improve robustness";
const BUDGET_FIELD = "budget";
const IMPROVE_BUDGET_FIELD = "improve budget";
const IMPROVE_WORKFORCE_FIELD = "improve workforce";
const PLAYS_PER_TURN = 2;     // plays per turn (a card, an item, work force on the bench, a discard)
const BEST_KEY = "my-gacha-best-score-v1";
const STACK_BONUS = 5;        // the k-th card stacked above the first adds +STACK_BONUS*k reach
                              // (stack of 2: +5, of 3: +5+10 = +15, of 4: +30, ...)
const PEER_PREFIX = "physics-card-game-";  // PeerJS ids are this + the room code
// PeerJS 1.5.4 (MIT licence): local copy first, CDN as a fallback.
const PEERJS_URLS = ["peerjs.min.js", "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js"];
// -----------------------------------------------------------------------------

const $ = id => document.getElementById(id);

// Parse stat values: numbers, "infinity", "∞", or fractions "1/2".
function parseStat(value) {
  if (typeof value === "number") return value;
  const s = String(value ?? "").trim().toLowerCase();
  if (["infinity", "+infinity", "inf", "∞"].includes(s)) return Infinity;
  if (["-infinity", "-inf", "-∞"].includes(s)) return -Infinity;
  const frac = s.match(/^(-?\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const n = Number(s);
  return s !== "" && !Number.isNaN(n) ? n : NaN;
}

function formatStat(n) {
  if (n === Infinity) return "∞";
  if (n === -Infinity) return "−∞";
  if (Number.isNaN(n)) return "?";
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}

const nonNegative = n => (Number.isNaN(n) || n < 0 ? 0 : n);

const degreeOf = card => parseStat(card.degree);
const reachOf = card => nonNegative(parseStat(card.reach));
const costOf = card => nonNegative(parseStat(card.cost));
const workforceOf = card => nonNegative(parseStat(card.workforce));
const isWorkforce = card => normType(card.type) === normType(WORKFORCE_TYPE);
const isPermanent = card => {
  const p = card.permanent;
  return p === true || p === 1 ||
    ["true", "yes", "1"].includes(String(p ?? "").trim().toLowerCase());
};
// A facility ("special": "facility") is a work force card played on the main
// board: it starts a new stack, and its work force can only pay for the
// physics cards stacked on it (see the Facilities section below).
const isFacility = card => isWorkforce(card) &&
  String(card.special || "").toLowerCase().replace(/[\s_-]+/g, "") === "facility";
const isPermanentWf = card => isWorkforce(card) && isPermanent(card) && !isFacility(card);
// A regular card with "workforce" among its subtypes: it can go either on the
// main board (as a normal card) or on the work force bench (as permanent work force).
const isHybridWf = card => isPlayCard(card) && typesOf(card).has(normType(WORKFORCE_TYPE));
// A permanent item with "workforce" among its subtypes can be set up on the
// work force bench (e.g. a coffee machine). It provides its "workforce" stat
// (0 if none) plus any conditional effect it has there.
const isBenchItem = card =>
  isItem(card) && isPermanent(card) && typesOf(card).has(normType(WORKFORCE_TYPE));
const canJoinBench = card => isPermanentWf(card) || isHybridWf(card) || isBenchItem(card);
const onBench = inst => states().some(st => st.wfBoard.includes(inst));
const isSingleUseWf = card => isWorkforce(card) && !isPermanent(card) && !isFacility(card);
const isItem = card => normType(card.type) === normType(ITEM_TYPE);
const isPlayCard = card => !isWorkforce(card) && !isItem(card);
const improveOf = card => {
  const n = parseStat(card[IMPROVE_FIELD]);
  return Number.isNaN(n) ? 0 : n;
};
const baseRobustnessOf = card => {
  const n = parseStat(card[ROBUSTNESS_FIELD]);
  return Number.isNaN(n) ? Infinity : n; // no robustness = indestructible
};
const hasStat = (card, field) => card[field] !== undefined && String(card[field]).trim() !== "";
const affectsRobustness = item => hasStat(item, IMPROVE_FIELD);
const affectsBudget = item => hasStat(item, IMPROVE_BUDGET_FIELD);
const affectsWorkforce = item => hasStat(item, IMPROVE_WORKFORCE_FIELD);
const improveWorkforceOf = card => {
  const n = parseStat(card[IMPROVE_WORKFORCE_FIELD]);
  return Number.isNaN(n) ? 0 : n;
};
const improveBudgetOf = card => {
  const n = parseStat(card[IMPROVE_BUDGET_FIELD]);
  return Number.isNaN(n) ? 0 : n;
};
const baseBudgetOf = card => {
  const n = parseStat(card[BUDGET_FIELD]);
  return Number.isNaN(n) ? Infinity : n; // no budget = indestructible
};
// Current budget of a work force card on its board, including attached items.
const budgetOf = inst =>
  baseBudgetOf(inst.card) + (inst.items || []).reduce((s, it) => s + improveBudgetOf(it.card), 0) +
  effectBonus(inst, "budget");

// Current robustness of a card on the board, including attached items.
const robustnessOf = inst =>
  baseRobustnessOf(inst.card) + (inst.items || []).reduce((s, it) => s + itemRobustness(it), 0) +
  effectBonus(inst, "robustness");
// Robustness change given by an attached item: its "improve robustness", or
// the value a special card stored in its data (e.g. "Decisive discovery").
const itemRobustness = it =>
  it.data && Number.isFinite(it.data.robustness) ? it.data.robustness : improveOf(it.card);
const typeName = type => (typeInfo[type] || {}).name || type || "Unclassified";

// ---- Conditional effects ------------------------------------------------------
// Accepted "effect" formats:
//   [["reach", "+1"], ["robustness", "-1"]]   (list of pairs)
//   ["reach", "+1"]                          (a single pair)
//   {"reach": "+1", "robustness": -1}         (object)
function effectsOf(card) {
  const e = card.effect;
  if (!e) return [];
  let pairs;
  if (Array.isArray(e)) {
    pairs = e.length && !Array.isArray(e[0]) && typeof e[0] === "string" ? [e] : e;
  } else if (typeof e === "object") {
    pairs = Object.entries(e);
  } else {
    return [];
  }
  return pairs
    .filter(p => Array.isArray(p) && p.length >= 2)
    .map(([stat, value]) => ({ stat: String(stat).trim().toLowerCase(), delta: parseStat(value) }))
    .filter(x => x.stat && !Number.isNaN(x.delta));
}

function conditionsOf(card) {
  const c = card.condition;
  const list = Array.isArray(c) ? c : c === undefined || c === null ? [] : [c];
  return list.map(x => String(x).trim().toLowerCase()).filter(Boolean);
}

// The group a board card belongs to: its stack, or the whole work force board.
function groupOf(inst) {
  for (const st of states()) {
    for (const stack of st.stacks) if (stack && stack.includes(inst)) return stack;
    if (st.wfBoard.includes(inst)) return st.wfBoard;
  }
  return null;
}

// Both players' states (just yours in solo mode).
function states() {
  return [game, opp].filter(Boolean);
}

// The player who owns a card instance (the uid starts with the player's side).
function ownerOf(inst) {
  for (const st of states()) {
    if (st.hand.includes(inst) || st.deck.includes(inst) || st.wfBoard.includes(inst) ||
        st.stacks.some(stack => stack && stack.includes(inst))) return st;
  }
  // attached items: the player who played them
  return opp && String(inst.uid)[0] === opp.side ? opp : game;
}

// Is this board card's effect currently active?
function nameMatches(other, conds) {
  const name = String((other.base || other.card).name || "").toLowerCase();
  return conds.some(text => name.includes(text));
}

// Is this board card's effect currently active? (cards in a stack or on the
// work force bench: the condition is checked within that stack / the bench)
function effectActive(inst) {
  const base = inst.base || inst.card;
  if (!effectsOf(base).length) return false;
  const group = groupOf(inst);
  if (!group) return false;
  const conds = conditionsOf(base);
  if (!conds.length) return true;
  return group.some(other => other !== inst && nameMatches(other, conds));
}

// Effect of a card that is NOT in a stack or on the bench (in the hand, or an
// item attached to a card): the condition is checked against every card on
// both boards.
function looseEffectActive(inst) {
  const base = inst.base;
  const owner = ownerOf(inst);
  if (!owner || !effectsOf(base).length) return false;
  const conds = conditionsOf(base);
  if (!conds.length) return true;
  const onBoards = [...owner.stacks.flatMap(st => st || []), ...owner.wfBoard];
  return onBoards.some(other => other !== inst && nameMatches(other, conds));
}

// The card as it currently is for a hand card / attached item: a copy of the
// base card with the active effect applied to its stats.
function effectiveCard(inst) {
  const base = inst.base;
  if (!looseEffectActive(inst)) return base;
  const view = { ...base, effectActive: true };
  for (const { stat, delta } of effectsOf(base)) {
    const key = Object.keys(base).find(k => k.trim().toLowerCase() === stat) || stat;
    const current = parseStat(view[key]);
    view[key] = (Number.isNaN(current) ? 0 : current) + delta;
  }
  return view;
}

// Card instances: `base` is the card from cards_data.json; `card` gives the
// base card while the instance is on a board (board effects are added by the
// stat functions), and the effect-adjusted card everywhere else.
function makeInst(card, uid = mySide + ++uidCounter) {
  const inst = { uid, base: card };
  Object.defineProperty(inst, "card", {
    enumerable: true,
    get() { return groupOf(inst) ? inst.base : effectiveCard(inst); }
  });
  return inst;
}

// Total change applied to `stat` of a board card by its own active effect.
function effectBonus(inst, stat) {
  if (!inst || !effectActive(inst)) return 0;
  return effectsOf(inst.card)
    .filter(e => e.stat === stat)
    .reduce((sum, e) => sum + e.delta, 0);
}

function describeEffects(card) {
  const effects = effectsOf(card);
  if (!effects.length) return "";
  const sign = n => (n >= 0 ? "+" : "") + formatStat(n);
  const what = effects.map(e => `${e.stat} ${sign(e.delta)}`).join(", ");
  const conds = conditionsOf(card);
  return conds.length
    ? `${what} when “${conds.join("” or “")}” is in play (same stack on the board; anywhere on the boards from your hand)`
    : `${what} (always)`;
}

// Effective stats of cards ON A BOARD (base value + items + active effect).
const boardReach = inst => shownReach(inst.card) + effectBonus(inst, "reach");
const boardDegree = inst => degreeOf(inst.card) + effectBonus(inst, "degree");
// Work force of a card on a bench or a facility: its stat + effects + attached
// "improve workforce" items (never below 0).
const boardWorkforce = inst => Math.max(0, workforceOf(inst.card) + effectBonus(inst, "workforce") +
  (inst.items || []).reduce((s, it) => s + improveWorkforceOf(it.card), 0));

// All types of a card: its primary "type" plus any subtypes. Accepts
// "subtypes": ["a", "b"], "subtype": "a" or "subtype": ["a", "b"].
// Type names are compared ignoring case, spaces, "-" and "_", so
// "workforce", "Workforce", "work force" and "work_force" all match.
function normType(t) {
  return String(t ?? "").toLowerCase().replace(/[\s_-]+/g, "");
}

// Accepts "subtypes" or "subtype" (any case), as a list ["a", "b"] or as
// text "a" / "a, b".
function typesOf(card) {
  const set = new Set();
  if (card.type) set.add(normType(card.type));
  for (const key of Object.keys(card)) {
    if (!/^sub[\s_-]?types?$/i.test(key.trim())) continue;
    const v = card[key];
    const list = Array.isArray(v) ? v : v === undefined || v === null ? [] : String(v).split(/[,;]/);
    for (const t of list) {
      const name = normType(t);
      if (name) set.add(name);
    }
  }
  return set;
}

// Two cards can be stacked if they share at least one type or subtype.
function sharesType(a, b) {
  const typesB = typesOf(b);
  for (const t of typesOf(a)) if (typesB.has(t)) return true;
  return false;
}

const typeListName = card => [...typesOf(card)].map(typeName).join(" / ");

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function loadBest() {
  try {
    const n = Number(localStorage.getItem(BEST_KEY));
    return Number.isFinite(n) || n === Infinity ? n : 0;
  } catch {
    return 0;
  }
}

function saveBest(n) {
  try { localStorage.setItem(BEST_KEY, String(n)); } catch { /* ignore */ }
}

// ---- Weekly bonus --------------------------------------------------------------
// Every week (Monday 00:00 UTC to Sunday), one physics category is drawn at
// random: its cards (main type or subtype) get +WEEKLY_BONUS reach. The draw
// only depends on the week, so every player gets the same category. Online,
// the host's category is used for the whole game.
const WEEKLY_BONUS = 5;
const physicsTypes = Object.keys(typeInfo).filter(k => k !== "workforce" && k !== "item");
function weekNumber(date = new Date()) {
  // days since 1970-01-01 (a Thursday) + 3 -> weeks starting on Monday
  return Math.floor((Math.floor(date.getTime() / 86400000) + 3) / 7);
}
function weeklyCategory(date = new Date()) {
  if (!physicsTypes.length) return null;
  let x = (weekNumber(date) + 0x9e3779b9) >>> 0;   // small integer hash
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return physicsTypes[x % physicsTypes.length];
}
// The category in force: the current game's, or this week's.
function featuredType() {
  if (match && match.featured !== undefined) return match.featured;
  if (game && game.featured !== undefined) return game.featured;
  return weeklyCategory();
}
const weeklyBonus = card =>
  isPlayCard(card) && featuredType() && typesOf(card).has(normType(featuredType())) ? WEEKLY_BONUS : 0;
// Reach printed on a card, with the weekly bonus.
const shownReach = card => reachOf(card) + weeklyBonus(card);

function renderWeekly() {
  const el = $("weekly-bonus");
  if (!el) return;
  const t = featuredType();
  el.hidden = !t;
  if (!t) return;
  const info = typeInfo[t] || {};
  el.replaceChildren();
  if (info.logo) {
    const img = document.createElement("img");
    img.src = info.logo;
    img.alt = "";
    img.onerror = () => img.remove();
    el.append(img);
  }
  const text = document.createElement("span");
  const thisWeek = t === weeklyCategory();
  text.innerHTML = `${thisWeek ? "This week" : "This game"}: <strong></strong> cards get +${WEEKLY_BONUS} reach`;
  text.querySelector("strong").textContent = info.name || t;
  el.append(text);
  el.title = "A physics category is drawn every week (from Monday): its cards, by main type or subtype, get a reach bonus.";
}

// ---- Game state -------------------------------------------------------------
let game = null;        // your state: deck, hand, boards...
let opp = null;         // opponent's state (two-player games only)
let match = null;       // null in solo; { me, turn, round, rounds, names, over, ... } in versus
let mySide = "s";       // uid prefix of the cards you create ("s" solo, "a" host, "b" guest)
let selected = null;    // index in game.hand, or null
let best = loadBest();
let uidCounter = 0;

function newGame() {
  const chosen = deckForGame();
  const pool = chosen.ids.map(id => cardById.get(id)).filter(Boolean).map(card => makeInst(card));

  if (!pool.length) {
    game = null;
    selected = null;
    render();
    setStatus("Your collection is empty — open some boosters first!");
    return;
  }

  const deck = pool;
  match = null;
  opp = null;
  game = {
    side: mySide,
    deck,
    hand: deck.splice(0, HAND_SIZE),
    stacks: Array(BOARD_SLOTS).fill(null),
    wfBoard: [],        // permanent work force cards in play
    wfSpent: 0,         // board work force spent this turn
    plays: 0,           // plays made this turn (PLAYS_PER_TURN per turn)
    turn: 1,
    discarded: 0,
    consumed: 0,
    destroyed: 0,
    itemsUsed: 0,
    over: false,
    lastDrawn: null,
    featured: weeklyCategory()
  };
  selected = null;
  render();
  setStatus((chosen.custom ? "" : "Your deck isn't ready (Deck tab): playing with a random deck from your collection. ") +
    `You have ${PLAYS_PER_TURN} plays per turn: pick a card to play.`);
  checkStuck();
}

// ---- Work force & payment ---------------------------------------------------
const boardWfTotal = (st = game) => Math.max(0, st.wfBoard.reduce((s, inst) => s + boardWorkforce(inst), 0));
const boardWfAvailable = () => Math.max(0, boardWfTotal() - game.wfSpent);
const handWfInsts = () => game.hand.filter(inst => isSingleUseWf(inst.card));
const handWfTotal = () => handWfInsts().reduce((s, inst) => s + workforceOf(inst.card), 0);

// Work out how to pay `cost`. Returns null if it can't be paid, otherwise
// { cost, fromBoard, consume: [hand instances], fromHand, wasted }.
// `facility`: the facility at the bottom of the stack the card goes on (its
// work force pays first), or null.
function paymentPlan(cost, facility = null) {
  const fromFacility = Math.min(cost, facilityWfLeft(facility));
  const fromBoard = Math.min(cost - fromFacility, boardWfAvailable());
  const need = cost - fromFacility - fromBoard;
  if (need <= 0) return { cost, facility, fromFacility, fromBoard, consume: [], fromHand: 0, wasted: 0 };

  const temps = handWfInsts().filter(inst => workforceOf(inst.card) > 0);
  let bestSet = null, bestSum = Infinity;

  if (temps.length <= 15) {
    // Exact search: smallest total that covers the need, then fewest cards.
    for (let mask = 1; mask < (1 << temps.length); mask++) {
      let sum = 0, count = 0;
      for (let i = 0; i < temps.length; i++) {
        if (mask & (1 << i)) { sum += workforceOf(temps[i].card); count++; }
      }
      if (sum >= need && (sum < bestSum || (sum === bestSum && count < bestSet.length))) {
        bestSum = sum;
        bestSet = temps.filter((_, i) => mask & (1 << i));
      }
    }
  } else {
    // Greedy fallback for very large hands.
    const sorted = [...temps].sort((a, b) => workforceOf(b.card) - workforceOf(a.card));
    let sum = 0;
    bestSet = [];
    for (const inst of sorted) {
      if (sum >= need) break;
      bestSet.push(inst);
      sum += workforceOf(inst.card);
    }
    bestSum = sum;
    if (sum < need) bestSet = null;
  }

  if (!bestSet) return null;
  return { cost, facility, fromFacility, fromBoard, consume: bestSet, fromHand: bestSum, wasted: bestSum - need };
}

function applyPayment(plan) {
  if (plan.fromFacility) plan.facility.spent = (plan.facility.spent || 0) + plan.fromFacility;
  game.wfSpent += plan.fromBoard;
  const ids = new Set(plan.consume.map(inst => inst.uid));
  game.hand = game.hand.filter(inst => !ids.has(inst.uid));
  game.consumed += plan.consume.length;
}

function describePayment(plan) {
  if (!plan || plan.cost === 0) return "free";
  const parts = [];
  if (plan.fromFacility) parts.push(`${formatStat(plan.fromFacility)} from ${plan.facility.card.name}`);
  if (plan.fromBoard) parts.push(`${formatStat(plan.fromBoard)} from the work force board`);
  if (plan.consume.length) {
    parts.push(
      "consumes " + plan.consume
        .map(inst => `${inst.card.name} (${formatStat(workforceOf(inst.card))})`)
        .join(", ")
    );
  }
  let text = `cost ${formatStat(plan.cost)}: ${parts.join(" + ")}`;
  if (plan.wasted > 0) text += ` — ${formatStat(plan.wasted)} wasted`;
  return text;
}

function shortfall(card, facility = null) {
  return costOf(card) - facilityWfLeft(facility) - boardWfAvailable() - handWfTotal();
}

// ---- Facilities -----------------------------------------------------------------
// A facility creates a new slot on a board (after the standard ones) and
// stays at the bottom of that stack. Any physics card can go on it; the next ones follow the usual
// stacking rule. Its work force (refreshed every turn) only pays for cards
// stacked on it by its owner. It adds no reach and doesn't count in the stack
// bonus. Budget items can target it; when its budget drops to 0 it is
// destroyed, but the cards on it stay: the stack is then frozen (no new card).
const facilityOf = stack => (stack && stack[0] && isFacility(stack[0].card) ? stack[0] : null);
const isFrozen = stack => !!(facilityOf(stack) && facilityOf(stack).ruined);
const physicsOf = stack => (stack || []).filter(inst => !isFacility(inst.card));
function facilityWfLeft(fac) {
  if (!fac || fac.ruined || !game || !game.stacks.some(s => s && s[0] === fac)) return 0;
  return Math.max(0, boardWorkforce(fac) - (fac.spent || 0));
}
// The facility that can help pay for a card put on this stack of player st.
const payingFacility = (stack, st) => (st === game ? facilityOf(stack) : null);
const canAffordOn = (card, stack, st) => paymentPlan(costOf(card), payingFacility(stack, st)) !== null;

// The facility at the bottom of a stack is destroyed: the cards on it stay.
function ruinFacility(st, slot) {
  const fac = facilityOf(st.stacks[slot]);
  if (!fac) return;
  fac.ruined = true;
  fac.items = [];
  st.destroyed++;
  tidySlot(st, slot);
}
// Empty the slot when nothing (or only a destroyed facility) is left on it.
// The extra slots created by facilities (after the BOARD_SLOTS standard ones)
// disappear instead.
function tidySlot(st, slot) {
  const stack = st.stacks[slot];
  if (!stack || !stack.length || (stack.length === 1 && stack[0].ruined)) {
    if (slot >= BOARD_SLOTS) st.stacks.splice(slot, 1);
    else st.stacks[slot] = null;
  }
}

// ---- Special cards (see special_cards/index.js) ------------------------------
const specialApi = {
  onBench: inst => onBench(inst),
  ownerOf: inst => ownerOf(inst),
  specialId: card => String((card && card.special) || "").toLowerCase().replace(/[\s_-]+/g, ""),
  attach(holder, itemInst) {
    holder.items = holder.items || [];
    holder.items.push(itemInst);
  },
  detach(holder, itemInst) {
    holder.items = (holder.items || []).filter(it => it !== itemInst);
  },
  discardFromBench(st, inst) {
    const i = st.wfBoard.indexOf(inst);
    if (i !== -1) { st.wfBoard.splice(i, 1); st.destroyed++; }
  },
  // Draw up to n cards from st's deck into their hand; returns the cards drawn.
  draw(st, n) {
    const drawn = st.deck.splice(0, Math.max(0, n));
    st.hand.push(...drawn);
    return drawn;
  },
  // The player st skips their next turn ("Skip turn" card).
  skipTurn(st, itemInst) {
    st.skip = { item: itemInst, pending: true };
  },
  robustnessOf: inst => robustnessOf(inst),
  // A physics card in a stack of a main board (not on a bench, not a facility).
  isPhysicsOnBoard: inst => !!inst && isPlayCard(inst.base || inst.card) && !onBench(inst) && !!groupOf(inst),
  isFacility: inst => !!inst && isFacility(inst.base || inst.card),
  // Discard a work force card from wherever it is: its bench, or the board for
  // a facility (destroyed: the cards on it stay, the stack is frozen).
  discardWorkforce(st, inst) {
    if (st.wfBoard.includes(inst)) specialApi.discardFromBench(st, inst);
    else specialApi.discardFromBoard(st, inst);
  },
  discardFromBoard(st, inst) {
    for (let slot = 0; slot < st.stacks.length; slot++) {
      const stack = st.stacks[slot];
      const i = stack ? stack.indexOf(inst) : -1;
      if (i === -1) continue;
      if (isFacility(inst.card)) { ruinFacility(st, slot); continue; }
      const gone = stack.splice(i);
      st.destroyed += gone.length;
      tidySlot(st, slot);
    }
  },
  formatStat
};

// Every special card currently attached to a card on a board.
function attachedSpecials() {
  const out = [];
  for (const st of states()) {
    const holders = [...st.stacks.flatMap(stack => stack || []), ...st.wfBoard];
    for (const holder of holders) {
      for (const item of holder.items || []) {
        const sp = specialFor(item.base || item.card);
        if (sp) out.push({ sp, item, holder, holderOwner: st });
      }
    }
  }
  return out;
}

// Run a hook ("onCardPlayed" / "onTurnEnd") of every attached special card.
function runSpecialHook(hook, extra) {
  const notes = [];
  for (const a of attachedSpecials()) {
    if (typeof a.sp[hook] !== "function") continue;
    try {
      const msg = a.sp[hook](specialApi, { ...a, ...extra });
      if (msg) notes.push(msg);
    } catch (err) {
      console.error(`special card ${a.sp.id}:`, err);
    }
  }
  return notes.length ? " " + notes.join(" ") : "";
}

const cardPlayed = played => runSpecialHook("onCardPlayed", { player: game, played });

// The card itself has just been put on a board or bench (e.g. "Spy").
function specialOnPlay(inst, owner) {
  const sp = specialFor(inst.base || inst.card);
  if (sp && typeof sp.onPlay === "function") {
    try { sp.onPlay(specialApi, { inst, player: game, owner }); } catch (err) { console.error(err); }
  }
}

// Can `viewer` see the hand of `target`? (a "Spy" card on target's side)
function handRevealed(target, viewer) {
  if (!target || !viewer || target === viewer) return false;
  const onSide = [...target.stacks.flatMap(st => st || []), ...target.wfBoard];
  return onSide.some(inst => {
    const sp = specialFor(inst.base || inst.card);
    return sp && typeof sp.revealsHandTo === "function" &&
      sp.revealsHandTo(specialApi, { inst, owner: target, viewer });
  });
}

// Special cards played on their own with the "Play" button (e.g. "Draw 3 cards").
const isPlayAlone = card => !!(specialFor(card) && specialFor(card).playAlone);
function canPlayAlone(card) {
  const sp = specialFor(card);
  if (!sp || !sp.playAlone || !game || game.over || !myTurn()) return false;
  return typeof sp.canPlay !== "function" || !!sp.canPlay(specialApi, { item: card, player: game });
}

function playAloneSelected() {
  const itemInst = selectedInst();
  if (!itemInst || !isPlayAlone(itemInst.card)) return;
  const card = itemInst.card;
  if (!canPlayAlone(card)) { setStatus(`${card.name} can't be played right now.`); return; }
  const plan = paymentPlan(costOf(card));
  if (!plan) {
    setStatus(`Not enough work force for ${card.name}: you are ${formatStat(shortfall(card))} short.`);
    return;
  }
  applyPayment(plan);
  game.hand = game.hand.filter(i => i.uid !== itemInst.uid);
  selected = null;
  let msg = specialFor(card).play(specialApi, { itemInst, player: game }) || "";
  if (plan.cost > 0) msg += ` (${describePayment(plan)})`;
  msg += cardPlayed(itemInst);
  msg += resolveDestruction();
  render();
  setStatus(msg + " Your turn goes on.");
  if (match) sendState(msg.replace(/you drew [^.]*\./, `${match.names[match.me]} drew some cards.`));
  checkStuck();
}

// Special cards played on the opponent's whole area (e.g. "Skip turn").
const isAreaItem = card => !!(specialFor(card) && specialFor(card).targetsOpponentArea);
function canUseOnOpponent(card) {
  const sp = specialFor(card);
  if (!sp || !sp.targetsOpponentArea || !opp || !match || match.over) return false;
  return typeof sp.canUseOnOpponent !== "function" ||
    !!sp.canUseOnOpponent(specialApi, { item: card, opponent: opp, player: game });
}

function useOnOpponentArea() {
  if (!game || game.over || !opp || !myTurn()) return;
  const itemInst = selectedInst();
  if (!itemInst || !isAreaItem(itemInst.card)) return;
  const card = itemInst.card;
  if (!canUseOnOpponent(card)) { setStatus(`${card.name} can't be used now.`); return; }
  const plan = paymentPlan(costOf(card));
  if (!plan) {
    setStatus(`Not enough work force for ${card.name}: you are ${formatStat(shortfall(card))} short.`);
    return;
  }
  applyPayment(plan);
  game.hand = game.hand.filter(i => i.uid !== itemInst.uid);
  let msg = specialFor(card).useOnOpponent(specialApi,
    { itemInst, opponent: opp, opponentName: opponentName(), player: game }) || "";
  if (plan.cost > 0) msg += ` (${describePayment(plan)})`;
  afterPlay(msg + cardPlayed(itemInst));
}

// ---- Rules ------------------------------------------------------------------
function canPlaceOn(card, stack) {
  if (isFacility(card)) return false;    // a facility creates its own new slot
  if (!stack) return true; // empty slot
  if (isFrozen(stack)) return false;     // its facility was destroyed
  if (stack.length === 1 && facilityOf(stack)) return true;  // any card on a facility
  const top = stack[stack.length - 1].card;
  return sharesType(card, top) && degreeOf(card) < boardDegree(stack[stack.length - 1]);
}

function canAfford(card) {
  return paymentPlan(costOf(card)) !== null;
}

function canPlaceWorkforce() {
  return !!game && (game.plays || 0) < PLAYS_PER_TURN;
}

// The stat an item changes on a given board card, or null if it can't target it.
function itemStatFor(item, inst) {
  if (!inst || inst.ruined) return null;
  if (specialFor(item)) return null;
  if (!onBench(inst) && isPlayCard(inst.card) && affectsRobustness(item)) {
    return { label: "robustness", now: robustnessOf(inst), delta: improveOf(item), destroys: true };
  }
  if ((onBench(inst) || isFacility(inst.card)) && affectsBudget(item)) {
    return { label: "budget", now: budgetOf(inst), delta: improveBudgetOf(item), destroys: true };
  }
  // "improve workforce": changes the work force a card gives (never destroys it).
  if ((onBench(inst) || isFacility(inst.card)) && affectsWorkforce(item)) {
    return { label: "work force", now: boardWorkforce(inst), delta: improveWorkforceOf(item), destroys: false };
  }
  return null;
}

// Can this item be used on this board card?
function canUseItemOn(item, inst) {
  const sp = specialFor(item);
  if (inst && inst.ruined) return false;
  if (sp) {
    if (!inst || typeof sp.canTarget !== "function") return false;
    return !!sp.canTarget(specialApi, { item, target: inst, targetOwner: ownerOf(inst) });
  }
  const stat = itemStatFor(item, inst);
  if (!stat) return false;
  if (!Number.isFinite(stat.now)) return false;   // no budget / robustness: nothing to change
  if (!stat.destroys) return stat.delta > 0 || stat.now > 0;   // work force: nothing to remove at 0
  if (isPermanent(item)) return true;
  return stat.now + stat.delta <= 0; // single use: must destroy
}

function itemTargets(item) {
  const out = [];
  for (const st of states()) {
    const side = st === game ? "me" : "opp";
    st.stacks.forEach((stack, slot) => {
      (stack || []).forEach((inst, index) => {
        if (canUseItemOn(item, inst)) out.push({ side, kind: "stack", slot, index });
      });
    });
    st.wfBoard.forEach((inst, index) => {
      if (canUseItemOn(item, inst)) out.push({ side, kind: "wf", index });
    });
  }
  return out;
}

// Text describing what an item would do to a board card.
function itemEffectText(item, inst, above = 0) {
  const sp = specialFor(item);
  if (sp) return typeof sp.describeTarget === "function"
    ? sp.describeTarget(specialApi, { item, target: inst, targetOwner: ownerOf(inst) }) : "";
  const stat = itemStatFor(item, inst);
  if (!stat) return "";
  const after = stat.now + stat.delta;
  if (!stat.destroys) {
    return `${stat.label} ${formatStat(stat.now)} → ${formatStat(Math.max(0, after))}` +
      (isPermanent(item) ? "" : ownerOf(inst) === game ? " for this turn" : " during its owner's next turn");
  }
  if (!isPermanent(item) || after <= 0) {
    if (isFacility(inst.card)) return `destroys ${inst.card.name} (the cards on it stay, but the stack is frozen)`;
    return `destroys ${inst.card.name}${above ? ` and ${above} card(s) above it` : ""}`;
  }
  return `${stat.label} ${formatStat(stat.now)} → ${formatStat(after)}`;
}

// Can this hand card do anything right now?
function hasLegalAction(card) {
  if (isSingleUseWf(card)) return false;
  if (isPlayCard(card)) {   // a facility's work force may help pay
    if (isHybridWf(card) && canAfford(card) && canPlaceWorkforce()) return true;
    return states().some(st => st.stacks.some(stack => canPlaceOn(card, stack) && canAffordOn(card, stack, st)));
  }
  if (!canAfford(card)) return false;
  if (isFacility(card)) return true;     // it always creates a new slot
  if (isPermanentWf(card)) return canPlaceWorkforce();
  if (isPlayAlone(card)) return canPlayAlone(card);
  if (isAreaItem(card)) return canUseOnOpponent(card);
  if (isItem(card)) return itemTargets(card).length > 0 || (isBenchItem(card) && canPlaceWorkforce());
  if (isHybridWf(card) && canPlaceWorkforce()) return true;
  return states().some(st => st.stacks.some(stack => canPlaceOn(card, stack)));
}

// Reach of a stack: its cards' reach + the stack bonus (+STACK_BONUS for the
// first card stacked, +2×STACK_BONUS for the second, ...).
// (A facility at the bottom of a stack adds no reach and doesn't count.)
function stackBonus(stack) {
  const k = physicsOf(stack).length - 1;          // cards above the first
  return k > 0 ? STACK_BONUS * k * (k + 1) / 2 : 0;
}
function stackReach(stack) {
  return stack ? physicsOf(stack).reduce((sum, inst) => sum + boardReach(inst), 0) + stackBonus(stack) : 0;
}

function totalScore(st = game) {
  return st ? st.stacks.reduce((sum, s) => sum + stackReach(s), 0) : 0;
}

// ---- Actions ----------------------------------------------------------------
function selectedInst() {
  return game && selected !== null ? game.hand[selected] : null;
}

// Play the selected card on a slot of your board (side "me") or of the
// opponent's board (side "opp": the card then belongs to the opponent).
function playTo(slot, side = "me") {
  if (!game || game.over) return;
  const inst = selectedInst();
  if (!inst || !(isPlayCard(inst.card) || isFacility(inst.card))) return;
  const card = inst.card;
  const st = side === "opp" && opp ? opp : game;
  const where = st === game ? "" : ` on ${opponentName()}'s board`;
  const stack = st.stacks[slot];

  if (isFacility(card)) {
    if (slot !== st.stacks.length) { setStatus(`${card.name} creates its own new slot: click “+ Build here” at the end of the board.`); return; }
    buildFacility(inst, st, slot, where);
    return;
  }
  const plan = paymentPlan(costOf(card), payingFacility(stack, st));
  if (!plan) {
    setStatus(`Not enough work force for ${card.name}: you are ` +
      `${formatStat(shortfall(card, payingFacility(stack, st)))} short.`);
    return;
  }
  if (isFrozen(stack)) {
    setStatus(`This stack is frozen: its facility (${stack[0].card.name}) was destroyed.`);
    return;
  }
  if (!canPlaceOn(card, stack)) {
    const top = stack[stack.length - 1].card;
    setStatus(
      !sharesType(card, top)
        ? `Can't stack: ${card.name} (${typeListName(card)}) shares no type or subtype with ${top.name} (${typeListName(top)}).`
        : `Can't stack: degree ${formatStat(degreeOf(card))} must be strictly lower than ${formatStat(boardDegree(stack[stack.length - 1]))}.`
    );
    return;
  }

  applyPayment(plan);
  game.hand = game.hand.filter(i => i.uid !== inst.uid);

  let message;
  inst.items = [];
  specialOnPlay(inst, st);
  if (stack && stack.length === 1 && facilityOf(stack)) {
    stack.push(inst);
    message = `Played ${card.name} on ${stack[0].card.name}${where}.`;
  } else if (stack) {
    stack.push(inst);
    const n = physicsOf(stack).length;
    message = `Stacked ${card.name}${where} — combo of ${n}, reach ${formatStat(stackReach(stack))}.`;
  } else {
    st.stacks[slot] = [inst];
    message = `Played ${card.name} on a new stack${where}.`;
  }
  if (plan.cost > 0) message += ` (${describePayment(plan)})`;
  afterPlay(message + cardPlayed(inst));
}

// Build a facility: it creates a new slot (after the standard ones) and
// becomes the base of a new stack.
function buildFacility(inst, st, slot, where) {
  const card = inst.card;
  const plan = paymentPlan(costOf(card));
  if (!plan) {
    setStatus(`Not enough work force for ${card.name}: you are ${formatStat(shortfall(card))} short.`);
    return;
  }
  applyPayment(plan);
  game.hand = game.hand.filter(i => i.uid !== inst.uid);
  inst.items = [];
  inst.spent = 0;
  specialOnPlay(inst, st);
  st.stacks.push([inst]);
  let message = `Built ${card.name}${where}: a new slot for physics cards` +
    (boardWorkforce(inst) ? ` (+${formatStat(boardWorkforce(inst))} work force per turn for the cards stacked on it).` : ".");
  if (plan.cost > 0) message += ` (${describePayment(plan)})`;
  afterPlay(message + cardPlayed(inst));
}

// Small dialog: pick one of several ways to use a card.
// options = [{ id, label, detail?, disabled?, reason? }]; onPick(id).
function showChoice(title, options, onPick) {
  closeChoice();
  const box = document.createElement("div");
  box.id = "choice-box";
  box.className = "choice-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", title);
  const h = document.createElement("p");
  h.className = "choice-title";
  h.textContent = title;
  box.append(h);
  for (const opt of options) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "choice-option";
    btn.disabled = !!opt.disabled;
    const label = document.createElement("strong");
    label.textContent = opt.label;
    btn.append(label);
    const detail = opt.disabled ? opt.reason : opt.detail;
    if (detail) {
      const d = document.createElement("span");
      d.textContent = detail;
      btn.append(d);
    }
    btn.addEventListener("click", () => { closeChoice(); onPick(opt.id); });
    box.append(btn);
  }
  const cancel = document.createElement("button");
  cancel.type = "button";
  cancel.className = "secondary choice-cancel";
  cancel.textContent = "Cancel";
  cancel.addEventListener("click", closeChoice);
  box.append(cancel);
  document.body.append(box);
  (box.querySelector(".choice-option:not(:disabled)") || cancel).focus();
}
function closeChoice() {
  const box = document.getElementById("choice-box");
  if (box) box.remove();
}

function useItemOn(slot, index, side = "me") {
  useItem({ side, kind: "stack", slot, index });
}

function useItemOnWorkforce(index, side = "me") {
  useItem({ side, kind: "wf", index });
}

function useItem(where) {
  if (!game || game.over) return;
  const itemInst = selectedInst();
  if (!itemInst || !isItem(itemInst.card)) return;
  const item = itemInst.card;
  const st = where.side === "opp" && opp ? opp : game;
  const whose = st === game ? "" : `${opponentName()}'s `;
  const stack = where.kind === "stack" ? st.stacks[where.slot] : null;
  const target = where.kind === "stack" ? stack && stack[where.index] : st.wfBoard[where.index];
  if (!target) return;

  const plan = paymentPlan(costOf(item));
  if (!plan) {
    setStatus(`Not enough work force for ${item.name}: you are ${formatStat(shortfall(item))} short.`);
    return;
  }
  const stat = itemStatFor(item, target);
  const spc = specialFor(item);
  if (spc && typeof spc.choices === "function" && canUseItemOn(item, target) && !where.choice) {
    // The card can be used in several ways: ask which one.
    const t = { item, target, targetOwner: st, whose, player: game };
    showChoice(`${item.name} on ${whose}${target.card.name}`, spc.choices(specialApi, t) || [],
      choice => useItem({ ...where, choice }));
    return;
  }
  if (!canUseItemOn(item, target)) {
    setStatus(
      !stat
        ? `${item.name} can't target ${target.card.name}.`
        : `${item.name} is single use: it can only be used on a card it would destroy ` +
          `(${target.card.name} has ${stat.label} ${formatStat(stat.now)}).`
    );
    return;
  }

  applyPayment(plan);
  game.hand = game.hand.filter(i => i.uid !== itemInst.uid);

  const sp = specialFor(item);
  if (sp) {
    let msg = typeof sp.use === "function"
      ? sp.use(specialApi, { itemInst, item, target, targetOwner: st, whose, player: game, choice: where.choice }) || ""
      : "";
    if (plan.cost > 0) msg += ` (${describePayment(plan)})`;
    afterPlay(msg + cardPlayed(itemInst));
    return;
  }

  let message;
  if (!stat.destroys) {
    // Work force items: attached; a single-use one lasts one turn (see
    // expireTemporaryItems).
    target.items = target.items || [];
    if (!isPermanent(item)) {
      itemInst.data = { temporary: true, victim: st.side, placedBy: game.side, placedTurn: game.turn };
      game.itemsUsed++;
    }
    target.items.push(itemInst);
    message = `${item.name} on ${whose}${target.card.name}: work force ${formatStat(stat.now)} → ` +
      `${formatStat(boardWorkforce(target))}${isPermanent(item) ? "" : st === game ? " for this turn" : " during their next turn"}.`;
    if (plan.cost > 0) message += ` (${describePayment(plan)})`;
    afterPlay(message + cardPlayed(itemInst));
    return;
  }
  if (isPermanent(item)) {
    target.items = target.items || [];
    target.items.push(itemInst);
    message = `${item.name} attached to ${whose}${target.card.name}: ${stat.label} ` +
      `${formatStat(stat.now)} → ${formatStat(itemStatFor(item, target).now)}.`;
  } else {
    game.itemsUsed++;
    message = `Used ${item.name} on ${whose}${target.card.name}.`;
  }

  const current = itemStatFor(item, target).now;
  if (!isPermanent(item) || current <= 0) {
    const scoreBefore = totalScore(st);
    const wfBefore = boardWfTotal(st);
    if (where.kind === "stack" && isFacility(target.card)) {
      ruinFacility(st, where.slot);
      message += ` ${target.card.name} was destroyed: the cards on it stay, but no card can be added to that stack any more.`;
    } else if (where.kind === "stack") {
      const destroyed = stack.splice(where.index);
      tidySlot(st, where.slot);
      st.destroyed += destroyed.length;
      const lost = scoreBefore - totalScore(st);
      message += destroyed.length > 1
        ? ` ${target.card.name} and the ${destroyed.length - 1} card(s) stacked on it were destroyed (−${formatStat(lost)} reach).`
        : ` ${target.card.name} was destroyed (−${formatStat(lost)} reach).`;
    } else {
      st.wfBoard.splice(where.index, 1);
      st.destroyed++;
      message += ` ${target.card.name} was destroyed (−${formatStat(wfBefore - boardWfTotal(st))} work force per turn).`;
    }
  }
  if (plan.cost > 0) message += ` (${describePayment(plan)})`;
  afterPlay(message + cardPlayed(itemInst));
}

function placeWorkforce(side = "me") {
  if (!game || game.over) return;
  const inst = selectedInst();
  if (!inst || !canJoinBench(inst.card)) return;
  const st = side === "opp" && opp ? opp : game;

  const plan = paymentPlan(costOf(inst.card));
  if (!plan) {
    setStatus(`Not enough work force to recruit ${inst.card.name}.`);
    return;
  }

  applyPayment(plan);
  game.hand = game.hand.filter(i => i.uid !== inst.uid);
  inst.items = [];
  specialOnPlay(inst, st);
  st.wfBoard.push(inst);
  selected = null;

  const wf = boardWorkforce(inst);
  const whose = st === game ? "your" : `${opponentName()}'s`;
  let message = wf
    ? `${inst.card.name} joined ${whose} work force (+${formatStat(wf)} every turn${st === game ? ", starting now" : ""}).`
    : `${inst.card.name} was set up on ${st === game ? "the" : whose} work force board.`;
  message += cardPlayed(inst);
  if (plan.cost > 0) message += ` (${describePayment(plan)})`;
  afterPlay(message);
}

function discardSelected() {
  if (!game || game.over) return;
  const inst = selectedInst();
  if (!inst) return;
  game.hand = game.hand.filter(i => i.uid !== inst.uid);
  game.discarded++;
  afterPlay(`Discarded ${inst.card.name}.`);
}

// After each play: the turn goes on until PLAYS_PER_TURN plays were made (or
// there is no card left in the hand), then it ends automatically.
function afterPlay(message) {
  game.plays = (game.plays || 0) + 1;
  selected = null;
  message += resolveDestruction();
  if (game.plays >= PLAYS_PER_TURN || !game.hand.length || (match && match.over)) {
    endTurn(message);
    return;
  }
  const left = PLAYS_PER_TURN - game.plays;
  render();
  setStatus(message + ` ${left === 1 ? "One more play" : `${left} more plays`} this turn — or end your turn.`);
  if (match) sendState(message);
  checkStuck();
}

// Passing draws a card, so it is only possible while your deck has cards
// (or to end your turn once you have no card at all). With an empty deck you
// must play or discard a card every turn.
// Once you have made a play this turn, you can always end it.
const canPass = () => !!(game && !game.over && (!match || myTurn()) &&
  (game.deck.length > 0 || game.hand.length === 0 || (game.plays || 0) > 0));

function passTurn() {
  if (!canPass()) return;
  endTurn(game.plays ? "You ended your turn." : game.deck.length ? "You passed." : "You ended your turn.");
}

// Single-use work force items last one turn: the rest of the current turn when
// used on your own card, your opponent's next turn when used on theirs.
function expireTemporaryItems() {
  const notes = [];
  const holders = [...game.wfBoard, ...game.stacks.map(facilityOf).filter(Boolean)];
  for (const holder of holders) {
    for (const it of [...(holder.items || [])]) {
      const d = it.data;
      if (!d || !d.temporary || d.victim !== game.side) continue;
      holder.items = holder.items.filter(x => x !== it);
      notes.push(`${it.card.name} on ${holder.card.name} wore off`);
    }
  }
  return notes.length ? ` ${notes.join("; ")}.` : "";
}

function endTurn(message) {
  selected = null;
  game.lastDrawn = null;
  message += expireTemporaryItems();
  message += runSpecialHook("onTurnEnd", { player: game });
  message += resolveDestruction();

  if (game.deck.length) {
    const drawn = game.deck.shift();
    game.hand.push(drawn);
    game.lastDrawn = drawn.uid;
    message += ` You drew ${drawn.card.name}.`;
  }

  // New turn: the work force board refreshes.
  game.wfSpent = 0;
  game.plays = 0;
  for (const stack of game.stacks) { const fac = facilityOf(stack); if (fac) fac.spent = 0; }
  game.turn++;

  if (match) {
    // End of my bonus turn: the "Skip turn" card on the opponent is discarded.
    if (opp.skip && !opp.skip.pending) opp.skip = null;
    if (advanceTurn()) { finishMatch(message); return; }
    // The opponent has to skip this turn: it comes straight back to me.
    if (opp.skip && opp.skip.pending) {
      opp.skip.pending = false;
      message += ` ${opponentName()} skips a turn.`;
      if (advanceTurn()) { finishMatch(message); return; }
    }
    render();
    if (myTurn()) {
      setStatus(message + (opp.skip && !opp.skip.pending ? " — bonus turn for you" : ` — ${opponentName()} has no card left, your turn again`) +
        (isLastTurn() ? " (your last turn!)." : "."));
    } else {
      setStatus(message + ` — ${opponentName()}'s turn${isLastTurn() ? " (their last turn)" : ""}.`);
    }
    sendState(message);
    return;
  }

  render();
  setStatus(message);
  checkStuck(message);
}

// Destroy any board card whose robustness/budget is now 0 or below (e.g. after
// an effect changed). Repeats until stable, since destroying a card can switch
// other effects on or off. Returns a message ("" if nothing happened).
function resolveDestruction() {
  if (!game) return "";
  const notes = [];
  for (let guard = 0; guard < 200; guard++) {
    let hit = false;
    for (const st of states()) {
      for (let slot = 0; slot < st.stacks.length && !hit; slot++) {
        const stack = st.stacks[slot];
        if (!stack) continue;
        const index = stack.findIndex(inst => !inst.ruined &&
          (isFacility(inst.card) ? budgetOf(inst) <= 0 : robustnessOf(inst) <= 0));
        if (index === -1) continue;
        const name = stack[index].card.name;
        if (isFacility(stack[index].card)) {
          ruinFacility(st, slot);
          notes.push(`${name} ran out of budget (its stack is frozen)`);
          hit = true;
          continue;
        }
        const destroyed = stack.splice(index);
        tidySlot(st, slot);
        st.destroyed += destroyed.length;
        notes.push(destroyed.length > 1
          ? `${name} and ${destroyed.length - 1} card(s) on it collapsed`
          : `${name} collapsed`);
        hit = true;
      }
      if (!hit) {
        const index = st.wfBoard.findIndex(inst => budgetOf(inst) <= 0);
        if (index !== -1) {
          notes.push(`${st.wfBoard[index].card.name} ran out of budget`);
          st.wfBoard.splice(index, 1);
          st.destroyed++;
          hit = true;
        }
      }
      if (hit) break;
    }
    if (!hit) break;
  }
  return notes.length ? ` Effects: ${notes.join("; ")}.` : "";
}

// Two-player games: pass the turn to the other player. A round ends after the
// second player. When a player starts a turn with an empty deck, the current
// round becomes the last one. Returns true when the game is over.
// Two-player games: pass the turn to the other player (a round ends after the
// second player). A player who has played all their cards (empty deck and
// hand) is skipped. The game is over when both have played all their cards.
// Returns true when the game is over.
const isOut = st => !st.deck.length && !st.hand.length;
const playerOfTurn = () => (match.turn === match.me ? game : opp);
function advanceTurn() {
  if (isOut(game) && isOut(opp)) return true;
  if (match.turn === 1) match.round++;
  match.turn = 1 - match.turn;
  if (isOut(playerOfTurn())) {          // nothing left to play: turn skipped
    if (match.turn === 1) match.round++;
    match.turn = 1 - match.turn;
  }
  return false;
}
// The player whose turn it is can play all their remaining cards this turn.
const isLastTurn = () => !!(match && !match.over && !playerOfTurn().deck.length &&
  playerOfTurn().hand.length <= PLAYS_PER_TURN - (playerOfTurn().plays || 0));
const roundsPlayed = () => (match ? match.round : 0);

// End the game automatically when nothing more can happen.
function checkStuck(lastMessage = "") {
  if (!game || game.over || match) return; // two-player games end after the last round
  const prefix = lastMessage ? lastMessage + " " : "";
  if (!game.hand.length) {
    finishGame(prefix + "Your hand is empty.");
  } else if (!game.deck.length && !game.hand.some(inst => hasLegalAction(inst.card))) {
    finishGame(prefix + "The deck is empty and no card in your hand can be played.");
  }
}

function finishGame(prefix = "") {
  if (!game || game.over) return;
  game.over = true;
  selected = null;

  const score = totalScore();
  let message = `${prefix} Game over — final score ${formatStat(score)}.`.trim();
  if (score > best) {
    best = score;
    saveBest(best);
    message += " New best score!";
  }
  render();
  setStatus(message);
}

// ---- Rendering --------------------------------------------------------------
function setStatus(text) {
  $("game-status").textContent = text;
}

function badge(className, text, title) {
  const el = document.createElement("span");
  el.className = className;
  el.textContent = text;
  if (title) el.title = title;
  return el;
}

function makeGameCard(card) {
  const el = document.createElement("article");
  const rarityClass = String(card.rarity).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  el.className = `card game-card rarity-${rarityClass}`;
  el.dataset.type = card.type || "";
  if (isWorkforce(card)) {
    el.classList.add("wf-card", isPermanent(card) || isFacility(card) ? "wf-permanent" : "wf-single");
    if (isFacility(card)) el.classList.add("facility-card");
  }
  if (isItem(card)) {
    el.classList.add("item-card", isPermanent(card) ? "item-permanent" : "item-single");
  }

  const head = document.createElement("div");
  head.className = "gc-head";
  const name = document.createElement("span");
  name.className = "gc-name";
  name.textContent = card.name;
  head.append(name);
  if (isPlayCard(card)) {
    head.append(badge("gc-degree", formatStat(degreeOf(card)), "Degree"));
  }

  const art = document.createElement("div");
  art.className = "gc-art";
  const img = document.createElement("img");
  img.src = card.image;
  img.alt = card.name;
  img.loading = "lazy";
  art.append(img);

  const foot = document.createElement("div");
  foot.className = "gc-foot";
  const type = document.createElement("span");
  type.className = "gc-type";
  if (!isPlayCard(card)) {
    type.textContent = isFacility(card) ? "Facility"
      : (isItem(card) ? "Item · " : "") + (isPermanent(card) ? "Permanent" : "Single use");
    foot.append(type);
  } else {
    const info = typeInfo[card.type] || {};
    if (info.logo) {
      const logo = document.createElement("img");
      logo.className = "gc-type-logo";
      logo.src = info.logo;
      logo.alt = "";
      logo.onerror = () => logo.remove();
      type.append(logo);
    }
    type.append(document.createTextNode(info.name || card.type || ""));
    const bonus = weeklyBonus(card);
    const reach = badge("gc-reach", formatStat(shownReach(card)),
      bonus ? `Reach ${formatStat(reachOf(card))} +${bonus} (weekly bonus)` : "Reach");
    if (bonus) reach.classList.add("boosted");
    foot.append(type, reach);
  }

  el.append(head, art, foot);
  return el;
}

function makeActivatable(el, label, onActivate) {
  el.tabIndex = 0;
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", label);
  el.addEventListener("click", onActivate);
  el.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onActivate(event);
    }
  });
}

function render() {
  if (match && !myTurn()) selected = null;
  closeChoice();   // any change closes an open choice dialog
  renderWeekly();
  renderHud();
  renderWorkforceBoard();
  renderBoard();
  renderOpponent();
  renderHand();
  renderSelectionBar();
  const active = game && !game.over;
  const inMatch = match && !match.over;
  $("end-game").disabled = !active || !!match;
  $("pass-turn").disabled = !canPass();
  $("pass-turn").textContent = game && (game.plays || (!game.deck.length && !game.hand.length))
    ? (game.deck.length ? "End turn (draw)" : "End turn") : "Pass (draw)";
  $("new-game").disabled = !!inMatch;
  $("new-game").textContent = active && !match ? "Restart" : "New game";
  $("host-game").disabled = !!inMatch || netBusy;
  $("join-game").disabled = !!inMatch || netBusy;
}

// "Skip turn" card shown on top of the area of the player who skips.
function renderSkip(zone, st) {
  zone.querySelectorAll(":scope > .skip-overlay").forEach(el => el.remove());
  if (!st || !st.skip) return;
  const box = document.createElement("div");
  box.className = "skip-overlay";
  const img = document.createElement("img");
  img.src = st.skip.item.card.image;
  img.alt = st.skip.item.card.name;
  img.title = `${st.skip.item.card.name} — click to inspect`;
  img.addEventListener("click", e => { e.stopPropagation(); openCardInspection(st.skip.item.card); });
  const label = document.createElement("span");
  label.textContent = st.skip.pending ? "Skips the next turn" : "Turn skipped";
  box.append(img, label);
  zone.append(box);
}

// The opponent's hand, shown face up while you have a "Spy" on their side.
function renderOpponentHand() {
  const box = $("opp-hand");
  box.replaceChildren();
  const visible = !!(match && opp && handRevealed(opp, game));
  box.hidden = !visible;
  if (!visible) return;
  const label = document.createElement("p");
  label.className = "opp-hand-label";
  label.textContent = `${opponentName()}'s hand (spied)`;
  box.append(label);
  const row = document.createElement("div");
  row.className = "opp-hand-row";
  for (const inst of opp.hand) {
    const el = makeGameCard(inst.card);
    el.classList.add("spied");
    makeActivatable(el, `Inspect ${inst.card.name}`, event => {
      event.stopPropagation();
      openCardInspection(inst.card);
    });
    row.append(el);
  }
  box.append(row);
}

// Face-down deck pile: the physics logos in a circle and the cards left to draw.
const deckLogos = Object.entries(typeInfo)
  .filter(([key, info]) => key !== "item" && key !== "workforce" && info.logo)
  .map(([, info]) => info.logo);

function renderDeckPile(el, st, { clickable = false, owner = "" } = {}) {
  el.replaceChildren();
  el.hidden = !st;
  if (!st) return;
  const n = st.deck.length;
  el.classList.toggle("deck-empty", n === 0);
  el.classList.toggle("thick", n > 5);
  const back = document.createElement("div");
  back.className = "deck-back";
  const ring = document.createElement("div");
  ring.className = "deck-ring";
  deckLogos.forEach((src, i) => {
    const img = document.createElement("img");
    img.src = src;
    img.alt = "";
    img.onerror = () => img.remove();
    const a = 2 * Math.PI * i / deckLogos.length - Math.PI / 2;
    img.style.left = `${50 + 36 * Math.cos(a)}%`;
    img.style.top = `${50 + 36 * Math.sin(a)}%`;
    ring.append(img);
  });
  const count = document.createElement("strong");
  count.className = "deck-count-big";
  count.textContent = String(n);
  back.append(ring, count);
  const label = document.createElement("span");
  label.className = "deck-label";
  label.textContent = (owner ? `${owner}: ` : "") + (n ? `${n} card${n > 1 ? "s" : ""} to draw` : "deck empty");
  el.append(back, label);
  el.title = n ? `${n} card(s) left to draw` : "No card left to draw";
  const canClick = clickable && canPass() && n > 0;
  el.classList.toggle("clickable", canClick);
  el.onclick = canClick ? passTurn : null;
  if (canClick) el.title += " — click to draw (pass your turn)";
}

function renderOpponent() {
  renderDeckPile($("my-deck"), game, { clickable: true });
  renderDeckPile($("opp-deck"), match ? opp : null, { owner: match ? opponentName() : "" });
  const exposed = !!(match && opp && handRevealed(game, opp));
  $("my-hand-exposed").hidden = !exposed;
  if (exposed) $("my-hand-exposed").textContent = `A spy on your bench: ${opponentName()} can see your hand.`;
  renderOpponentHand();
  renderSkip($("my-zone"), match ? game : null);
  renderSkip($("opponent-zone"), match ? opp : null);
  const sel = selectedInst();
  const areaTarget = !!(sel && isAreaItem(sel.card) && canUseOnOpponent(sel.card) && canAfford(sel.card));
  $("opponent-zone").classList.toggle("area-target", areaTarget);
  const zone = $("opponent-zone");
  zone.hidden = !match || !opp;
  $("hud-round-box").hidden = !match;
  $("hud-h-box").hidden = !match;
  $("hud-opp-h-box").hidden = !match;
  $("hud-h").textContent = String(myH());
  $("hud-opp-box").hidden = !match;
  $("hud-best-box").hidden = !!match;
  if (!match || !opp) {
    $("turn-banner").hidden = true;   // no "your turn" / result banner outside online games
    return;
  }
  renderWorkforceBoard(opp, $("opp-wf-board"), "opp");
  renderBoard(opp, $("opp-board"), "opp");
  $("opp-title").textContent = opponentName();
  $("opp-summary").textContent =
    (oppHIndex() === null ? "" : `h± ${oppHIndex()} · `) +
    `score ${formatStat(totalScore(opp))} · work force ${formatStat(boardWfTotal(opp))}` +
    ` · ${opp.hand.length} card(s) in hand · deck ${opp.deck.length}`;
  $("hud-round").textContent = `${match.round}`;
  const oh = oppHIndex();
  $("hud-opp-h").textContent = oh === null ? "?" : String(oh);
  $("hud-opp").textContent = formatStat(totalScore(opp));
  $("turn-banner").hidden = false;
  $("turn-banner").className = "turn-banner " + (match.over ? "over" : myTurn() ? "mine" : "theirs");
  $("turn-banner").textContent = match.over
    ? matchResultText()
    : myTurn()
      ? (isLastTurn() ? "Your LAST turn!" : opp.skip && !opp.skip.pending ? "Your bonus turn"
        : !game.deck.length && !game.plays ? "Your turn — deck empty: play or discard a card" : "Your turn") +
        playsLeftText()
      : `${opponentName()}'s turn${isLastTurn() ? " (last turn)" : ""} — waiting…`;
  $("turn-banner").classList.toggle("last", !match.over && isLastTurn());
}

function playsLeftText() {
  const left = PLAYS_PER_TURN - ((game && game.plays) || 0);
  return ` · ${left} play${left > 1 ? "s" : ""} left`;
}

function renderHud() {
  $("hud-score").textContent = formatStat(totalScore());
  $("hud-best").textContent = formatStat(best);
  $("hud-turn").textContent = game ? game.turn : 0;
  $("hud-deck").textContent = game ? game.deck.length : 0;
  $("hud-wf").textContent = game
    ? `${formatStat(boardWfAvailable())}/${formatStat(boardWfTotal())}`
    : "0";
  $("hud-wf-hand").textContent = game ? "+" + formatStat(handWfTotal()) : "+0";
}

function renderWorkforceBoard(st = game, zone = $("wf-board"), side = "me") {
  zone.replaceChildren();
  zone.className = "wf-board" + (side === "opp" ? " opp" : "");

  const inst = selectedInst();
  const placing = !!(game && !game.over && inst && canJoinBench(inst.card));
  const ok = placing && canPlaceWorkforce() && canAfford(inst.card);
  if (placing) zone.classList.add(ok ? "valid-target" : "invalid-target");
  const selItem = inst && isItem(inst.card) && !isAreaItem(inst.card) ? inst.card : null;
  const affordable = selItem ? canAfford(selItem) : false;

  // Label in the middle of the bench (the cards cover it as the bench fills up).
  const label = document.createElement("p");
  label.className = "wf-empty";
  label.textContent = placing
    ? "Place work force here"
    : side === "opp" ? `${opponentName()}'s work force` : match ? "Your work force" : "Work force";
  zone.append(label);
  if (st && st.wfBoard.length) {
    st.wfBoard.forEach((w, index) => {
      const el = makeGameCard(w.card);
      addBoardOverlays(el, w);
      const benchItem = selItem && isBenchItem(selItem) && canUseItemOn(selItem, w) === false;
      if (benchItem) {
        // Setting up a bench item: clicking an existing bench card just places
        // it on the board (the click goes through to the work force zone).
      } else if (selItem) {
        const valid = affordable && canUseItemOn(selItem, w);
        el.classList.add(valid ? "item-target" : "item-invalid");
        const effect = itemEffectText(selItem, w);
        el.title = valid ? `Use ${selItem.name}: ${effect}` : `${selItem.name} can't be used on ${w.card.name}`;
        makeActivatable(el, `Use ${selItem.name} on ${w.card.name}${valid ? `: ${effect}` : " (not allowed)"}`, event => {
          event.stopPropagation();
          useItemOnWorkforce(index, side);
        });
      } else {
        el.addEventListener("click", event => {
          if (selected === null) {
            event.stopPropagation();
            openCardInspection(w.card);
          }
        });
      }
      zone.append(el);
    });
  }

  // The zone itself is a button only while placing a permanent work force card
  // (its click handler is attached once, in the wiring section below).
  if (placing) {
    zone.tabIndex = 0;
    zone.setAttribute("role", "button");
    zone.setAttribute("aria-label", `Place ${inst.card.name} on ${side === "opp" ? opponentName() + "'s" : "your"} work force board`);
  } else {
    zone.removeAttribute("role");
    zone.removeAttribute("tabindex");
    zone.removeAttribute("aria-label");
  }

}

function renderBoard(st = game, board = $("board"), side = "me") {
  board.replaceChildren();
  board.classList.toggle("opp", side === "opp");

  const stacks = st ? st.stacks : Array(BOARD_SLOTS).fill(null);
  const inst = selectedInst();
  // placing a card or a facility (either board)
  const selCard = inst && (isPlayCard(inst.card) || isFacility(inst.card)) ? inst.card : null;
  const selItem = inst && isItem(inst.card) && !isAreaItem(inst.card) ? inst.card : null;  // targeting with an item
  const affordable = inst ? canAfford(inst.card) : false;

  stacks.forEach((stack, slot) => {
    const slotEl = document.createElement("div");
    slotEl.className = "slot";

    const valid = selCard && canPlaceOn(selCard, stack) &&
      (isFacility(selCard) ? affordable : canAffordOn(selCard, stack, st));
    if (valid) slotEl.classList.add("valid-target");
    if (selCard && !valid) slotEl.classList.add("invalid-target");

    if (!stack) {
      slotEl.classList.add("empty-slot");
      const label = document.createElement("span");
      label.textContent = valid ? "Play here" : "Empty slot";
      slotEl.append(label);
    } else {
      const pile = document.createElement("div");
      pile.className = "stack";
      stack.forEach((s, i) => {
        const cardEl = makeGameCard(s.card);
        cardEl.style.setProperty("--i", i);
        if (i === stack.length - 1) cardEl.classList.add("top");
        addBoardOverlays(cardEl, s);
        if (isFacility(s.card)) cardEl.classList.add("facility-card");
        if (s.ruined) cardEl.classList.add("ruined");

        if (selItem) {
          const ok = affordable && canUseItemOn(selItem, s);
          cardEl.classList.add(ok ? "item-target" : "item-invalid");
          const effect = itemEffectText(selItem, s, stack.length - 1 - i);
          cardEl.title = ok ? `Use ${selItem.name}: ${effect}` : `${selItem.name} can't be used on ${s.card.name}`;
          makeActivatable(cardEl, `Use ${selItem.name} on ${s.card.name}${ok ? `: ${effect}` : " (not allowed)"}`, event => {
            event.stopPropagation();
            useItemOn(slot, i, side);
          });
        } else {
          cardEl.addEventListener("click", event => {
            if (selected === null) {
              event.stopPropagation();
              openCardInspection(s.card);
            }
          });
        }
        pile.append(cardEl);
      });

      const top = stack[stack.length - 1].card;
      const n = physicsOf(stack).length;
      const info = document.createElement("p");
      info.className = "stack-info";
      info.title = `${typeName(top.type)} · ${n} card(s)`;
      if (facilityOf(stack)) slotEl.classList.add("facility-slot");
      if (isFrozen(stack)) {
        slotEl.classList.add("frozen");
        info.title += " · frozen: its facility was destroyed, no card can be added";
      }
      const r = document.createElement("strong");
      r.textContent = `Reach ${formatStat(stackReach(stack))}`;
      info.append(r);
      if (n > 1) {
        const t = document.createElement("span");
        t.textContent = ` ×${n} (+${stackBonus(stack)})`;
        t.title = `Stack bonus: +${STACK_BONUS} for the 1st card stacked, +${2 * STACK_BONUS} for the 2nd, ` +
          `+${3 * STACK_BONUS} for the 3rd...`;
        info.append(t);
      }
      slotEl.append(pile, info);
      if (facilityOf(stack)) slotEl.append(facilityInfo(facilityOf(stack), st === game));
    }

    if (selCard) {
      makeActivatable(
        slotEl,
        `${isFacility(selCard) ? "Build" : "Play"} ${selCard.name} on ${side === "opp" ? opponentName() + "'s" : "your"} slot ${slot + 1}${valid ? "" : " (not allowed)"}`,
        () => playTo(slot, side)
      );
    }
    board.append(slotEl);
  });

  // Building a facility: an extra slot appears at the end of the board.
  if (st && selCard && isFacility(selCard)) {
    const slotEl = document.createElement("div");
    slotEl.className = "slot empty-slot new-slot " + (affordable ? "valid-target" : "invalid-target");
    const label = document.createElement("span");
    label.textContent = affordable ? "+ Build here (new slot)" : "Can't afford";
    slotEl.append(label);
    makeActivatable(slotEl,
      `Build ${selCard.name} as a new slot on ${side === "opp" ? opponentName() + "'s" : "your"} board`,
      () => playTo(st.stacks.length, side));
    board.append(slotEl);
  }
}

// Line under a facility stack: work force left this turn, or "frozen".
function facilityInfo(fac, mine) {
  const tag = document.createElement("p");
  tag.className = "facility-tag" + (fac.ruined ? " ruined" : "");
  if (fac.ruined) {
    tag.textContent = "Facility destroyed · frozen";
    tag.title = "This facility was destroyed: the cards on it stay, but no card can be added to this stack.";
  } else {
    const total = boardWorkforce(fac);
    const left = mine ? facilityWfLeft(fac) : total;
    tag.textContent = `⚒ ${formatStat(left)}/${formatStat(total)} work force`;
    tag.title = `${fac.card.name} (facility): ${formatStat(total)} work force per turn, only for the cards stacked on it` +
      (mine ? ` (${formatStat(left)} left this turn)` : "");
  }
  return tag;
}

// Attached item thumbnails and the modified robustness, drawn in the visible
// top strip of a board card.
function addBoardOverlays(cardEl, inst) {
  const items = inst.items || [];
  const active = effectActive(inst);
  if (effectsOf(inst.card).length) {
    cardEl.classList.toggle("effect-on", active);
    cardEl.title = `${active ? "Effect active" : "Effect inactive"}: ${describeEffects(inst.card)}`;
  }
  const isWfCard = onBench(inst) || isFacility(inst.card);
  const statBase = isWfCard ? baseBudgetOf(inst.card) : baseRobustnessOf(inst.card);
  const statNow = isWfCard ? budgetOf(inst) : robustnessOf(inst);
  const reachDelta = isWfCard ? 0 : boardReach(inst) - shownReach(inst.card);
  const wfDelta = isWfCard ? boardWorkforce(inst) - workforceOf(inst.card) : 0;
  if (!items.length && statNow === statBase && !reachDelta && !wfDelta) return;

  const strip = document.createElement("div");
  strip.className = "gc-attached";
  for (const it of items) {
    const chip = document.createElement("img");
    chip.className = "gc-item-chip";
    chip.src = it.card.image;
    chip.alt = it.card.name;
    const d = isWfCard ? improveBudgetOf(it.card) : itemRobustness(it);
    const sgn = n => `${n >= 0 ? "+" : ""}${formatStat(n)}`;
    chip.title = isWfCard && affectsWorkforce(it.card) && !affectsBudget(it.card)
      ? `${it.card.name} (${sgn(improveWorkforceOf(it.card))} work force` +
        `${it.data && it.data.temporary ? ", for one turn" : ""})`
      : `${it.card.name} (${sgn(d)} ${isWfCard ? "budget" : "robustness"})`;
    chip.addEventListener("click", event => {
      if (selected === null) {
        event.stopPropagation();
        openCardInspection(it.card);
      }
    });
    strip.append(chip);
    // Special cards can show a counter on their icon (e.g. turns left).
    const sp = specialFor(it.base || it.card);
    if (sp && typeof sp.chip === "function") {
      const info = sp.chip(specialApi, { item: it, holder: inst, holderOwner: ownerOf(inst) }) || {};
      if (info.title) chip.title = info.title;
      if (info.badge) {
        const b = document.createElement("span");
        b.className = "gc-chip-badge";
        b.textContent = info.badge;
        b.title = info.title || "";
        strip.append(b);
      }
    }
  }

  const isWf = isWfCard;
  const base = statBase;
  const now = statNow;
  const spacer = document.createElement("span");
  spacer.className = "gc-spacer";
  strip.append(spacer);
  if (reachDelta) {
    const r = document.createElement("span");
    r.className = "gc-rob reach " + (reachDelta > 0 ? "up" : "down");
    r.textContent = formatStat(boardReach(inst));
    r.title = `Reach ${formatStat(shownReach(inst.card))} → ${formatStat(boardReach(inst))}`;
    strip.append(r);
  }
  if (wfDelta) {
    const w = document.createElement("span");
    w.className = "gc-rob workforce " + (wfDelta > 0 ? "up" : "down");
    w.textContent = "⚒" + formatStat(boardWorkforce(inst));
    w.title = `Work force ${formatStat(workforceOf(inst.card))} → ${formatStat(boardWorkforce(inst))}`;
    strip.append(w);
  }
  const changesStat = it => !specialFor(it.base || it.card) &&
    (isWf ? affectsBudget(it.card) : affectsRobustness(it.card));
  if (items.some(changesStat) || now !== base) {
    const rob = document.createElement("span");
    rob.className = "gc-rob " + (isWf ? "budget " : "") + (now > base ? "up" : now < base ? "down" : "");
    rob.textContent = formatStat(now);
    rob.title = `${isWf ? "Budget" : "Robustness"} ${formatStat(base)} → ${formatStat(now)}`;
    strip.append(rob);
  }

  cardEl.append(strip);
}

function renderHand() {
  const hand = $("hand");
  hand.replaceChildren();

  if (!game) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = "Open “Solo game” and press “New game”, or play against someone online.";
    hand.append(empty);
    return;
  }

  if (game.over) {
    const over = document.createElement("p");
    over.className = "empty";
    over.textContent = match
      ? `${matchResultText()} Host or join a new game, or press “New game” to play solo.`
      : `Game over — final score ${formatStat(totalScore())}. Press “New game” to play again.`;
    hand.append(over);
    return;
  }

  game.hand.forEach((inst, index) => {
    const card = inst.card;
    const el = makeGameCard(card);
    el.classList.add("in-hand");
    if (index === selected) el.classList.add("selected");
    if (isSingleUseWf(card)) el.classList.add("resource");
    else if (!hasLegalAction(card)) el.classList.add("no-move");
    if (inst.uid === game.lastDrawn) el.classList.add("reveal");
    if (effectsOf(inst.base).length) {
      el.classList.toggle("effect-on", !!card.effectActive);
      el.title = `${card.effectActive ? "Effect active" : "Effect inactive"}: ${describeEffects(inst.base)}`;
    }

    const desc = isFacility(card)
      ? `${card.name}, facility, work force +${formatStat(workforceOf(card))} for the cards stacked on it, cost ${formatStat(costOf(card))}`
      : isWorkforce(card)
      ? `${card.name}, work force +${formatStat(workforceOf(card))}, ${isPermanent(card) ? "permanent" : "single use"}`
      : isItem(card)
      ? `${card.name}, item, ${isPermanent(card) ? "permanent" : "single use"}, robustness ${formatStat(improveOf(card))}, budget ${formatStat(improveBudgetOf(card))}, cost ${formatStat(costOf(card))}`
      : `${card.name}, ${typeName(card.type)}, cost ${formatStat(costOf(card))}, degree ${formatStat(degreeOf(card))}, reach ${formatStat(shownReach(card))}`;

    if (match && !myTurn()) {
      // Not your turn: cards can still be inspected.
      el.classList.add("waiting");
      makeActivatable(el, `Inspect ${card.name}`, () => openCardInspection(card));
      el.title = "Click to inspect";
      hand.append(el);
      return;
    }
    makeActivatable(el, `${desc}. ${index === selected ? "Selected." : "Select."}`, () => {
      selected = selected === index ? null : index;
      render();
      if (selected !== null) setStatus(hintFor(card));
    });
    el.setAttribute("aria-pressed", String(index === selected));
    hand.append(el);
  });
}

function hintFor(card) {
  if (card.special && !specialFor(card)) {
    return `This card has "special": "${card.special}", but no special card with that name is loaded. ` +
      "Check the spelling, and that its file is in the special_cards folder and listed in special_cards/index.js.";
  }
  if (isSingleUseWf(card)) {
    return "Single-use work force is spent automatically when you play a card. You can also discard it.";
  }
  if (isPlayCard(card) && !canAfford(card) && hasLegalAction(card)) {
    return "Choose a highlighted slot: the work force of the facility under it helps pay for this card.";
  }
  if (!canAfford(card)) {
    return `Not enough work force: you are ${formatStat(shortfall(card))} short. Pass or discard to move on.`;
  }
  if (isFacility(card)) {
    return hasLegalAction(card)
      ? "Click “+ Build here” at the end of the board: the facility creates a new slot, and its work force pays for the cards stacked on it."
      : "You can't build this facility right now.";
  }
  if (isPermanentWf(card)) return "Click the work force board to place it.";
  if (isHybridWf(card)) {
    const board = states().some(st => st.stacks.some(stack => canPlaceOn(card, stack) && canAffordOn(card, stack, st)));
    return board
      ? "Choose a highlighted slot on the board, or click the work force board to recruit it as work force."
      : "No legal place on the board, but you can click the work force board to recruit it as work force.";
  }
  if (isBenchItem(card)) {
    return itemTargets(card).length > 0
      ? "Click the work force board to set it up there, or a highlighted card to use it on."
      : "Click the work force board to set it up there.";
  }
  if (isPlayAlone(card)) {
    return canPlayAlone(card) ? "Press “Play” to use it." : "It can't be played right now.";
  }
  if (isAreaItem(card)) {
    if (!match || !opp) return "This card can only be played against an opponent (online game).";
    return canUseOnOpponent(card)
      ? `Click anywhere on ${opponentName()}'s area to play it.`
      : "It can't be played right now.";
  }
  if (isItem(card)) {
    if (hasLegalAction(card)) return "Click a highlighted card on the board to use this item on it.";
    return isPermanent(card)
      ? "There is no card on the boards this item can be attached to."
      : "This single-use item can't destroy any card on the boards right now.";
  }
  return hasLegalAction(card)
    ? "Choose a highlighted slot on the board."
    : "No legal place for this card on the board — you can discard it.";
}

function renderSelectionBar() {
  const bar = $("selection-bar");
  const inst = selectedInst();
  if (!game || game.over || !inst) {
    bar.hidden = true;
    return;
  }
  const card = inst.card;
  bar.hidden = false;

  let text;
  if (isFacility(card)) {
    const plan = paymentPlan(costOf(card));
    text = `${card.name} — facility · a new slot on the board · work force +${formatStat(workforceOf(card))} ` +
      "per turn, only for the cards stacked on it" +
      (baseBudgetOf(card) !== Infinity ? ` · budget ${formatStat(baseBudgetOf(card))}` : "") + " · " +
      (plan ? describePayment(plan) : `cost ${formatStat(costOf(card))} (can't afford)`);
  } else if (isWorkforce(card)) {
    text = `${card.name} — work force +${formatStat(workforceOf(card))} · ` +
      (isPermanent(card) ? "permanent" : "single use") +
      (isPermanent(card) && baseBudgetOf(card) !== Infinity ? ` · budget ${formatStat(baseBudgetOf(card))}` : "");
    if (isPermanentWf(card) && costOf(card) > 0) {
      const plan = paymentPlan(costOf(card));
      text += plan ? ` · ${describePayment(plan)}` : ` · cost ${formatStat(costOf(card))} (can't afford)`;
    }
  } else if (isItem(card)) {
    const plan = paymentPlan(costOf(card));
    const effects = [];
    const sign = n => (n >= 0 ? "+" : "") + formatStat(n);
    if (affectsRobustness(card)) effects.push(`robustness ${sign(improveOf(card))}`);
    if (affectsBudget(card)) effects.push(`budget ${sign(improveBudgetOf(card))}`);
    if (affectsWorkforce(card)) effects.push(`work force ${sign(improveWorkforceOf(card))}` +
      (isPermanent(card) ? "" : " for one turn"));
    const spc = specialFor(card);
    if (spc && typeof spc.describe === "function") effects.push(spc.describe(card));
    text = `${card.name} — item · ${isPermanent(card) ? "permanent" : "single use"}` +
      (effects.length ? ` · ${effects.join(" · ")}` : "") + " · " +
      (plan ? describePayment(plan) : `cost ${formatStat(costOf(card))} (can't afford)`);
  } else {
    const plan = paymentPlan(costOf(card));
    const rob = baseRobustnessOf(card);
    text = `${card.name} — ${typeName(card.type)} · degree ${formatStat(degreeOf(card))}` +
      ` · reach ${formatStat(shownReach(card))}` + (weeklyBonus(card) ? " (weekly bonus)" : "") +
      (rob === Infinity ? "" : ` · robustness ${formatStat(rob)}`) + " · " +
      (plan ? describePayment(plan) : `cost ${formatStat(costOf(card))} (can't afford)`);
  }
  if (isBenchItem(card)) {
    text += " · can be set up on the work force board" +
      (workforceOf(card) ? ` (+${formatStat(workforceOf(card))})` : "");
  }
  if (isHybridWf(card)) {
    text += ` · can also join the work force (+${formatStat(workforceOf(card))}` +
      (baseBudgetOf(card) !== Infinity ? `, budget ${formatStat(baseBudgetOf(card))}` : "") + ")";
  }
  const eff = describeEffects(inst.base);
  if (eff) text += ` · effect${card.effectActive ? " (active)" : ""}: ${eff}`;
  const spc = specialFor(card);
  if (spc && typeof spc.describe === "function" && !isItem(card) && !isFacility(card)) text += ` · ${spc.describe(card)}`;
  $("sel-play").hidden = !isPlayAlone(card);
  $("sel-play").disabled = !(canPlayAlone(card) && canAfford(card));
  $("selection-text").textContent = text;
}

// ---- Two-player games ---------------------------------------------------------
// One player hosts (side "a", plays first), the other joins (side "b"). Both
// browsers hold the full game; the player whose turn it is applies their
// actions and sends the new state to the other after each action.
let net = null;        // { send(msg), close() } once connected
let netBusy = false;   // connecting

// ---- h± index: personal ranking, saved in this browser ----
// h± = the largest number h such that you have won at least h online games by
// a margin of at least H_STEP*h points. Example (H_STEP = 10): wins by 100, 2,
// 10, 20, 20 -> h± = 2 (two wins by >= 20); to reach 3 you need three wins by
// >= 30, i.e. two more. Only games played to the end count.
const H_STEP = 10;
const HINDEX_KEY = "my-gacha-hindex-v2";
// Ranking of the players you have met online (saved in this browser).
const MET_KEY = "my-gacha-players-met-v1";
const PLAYER_ID_KEY = "my-gacha-player-id";
const RANKING_SIZE = 3;
const playerId = (() => {
  try {
    let id = localStorage.getItem(PLAYER_ID_KEY);
    if (!id) {
      id = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, "0")).join("");
      localStorage.setItem(PLAYER_ID_KEY, id);
    }
    return id;
  } catch {
    return "anon-" + Math.random().toString(36).slice(2);
  }
})();
function loadMet() {
  try {
    const o = JSON.parse(localStorage.getItem(MET_KEY) || "{}");
    return o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch { return {}; }
}
let playersMet = loadMet();
// Remember the opponent of the current online game and their h±.
function rememberOpponent() {
  if (!match || !match.names) return;
  const h = oppHIndex();
  if (h === null) return;
  const name = String(match.names[1 - match.me] || "Opponent").slice(0, 24);
  let key = (match.ids && match.ids[1 - match.me]) || "name:" + name;
  if (key === playerId) key = "name:" + name;   // two tabs of the same browser (?local=1 tests)
  playersMet[key] = { name, h, at: Date.now() };
  const keys = Object.keys(playersMet).sort((a, b) => playersMet[b].at - playersMet[a].at);
  for (const k of keys.slice(200)) delete playersMet[k];
  try { localStorage.setItem(MET_KEY, JSON.stringify(playersMet)); } catch { /* ignore */ }
  renderRanking();
}
function renderRanking() {
  const box = $("ranking-list");
  if (!box) return;
  const me = { name: ($("player-name").value.trim() || "You"), h: myH(), me: true, at: Infinity };
  const all = [...Object.values(playersMet).filter(p => p && Number.isFinite(p.h)), me]
    .sort((a, b) => b.h - a.h || (b.at || 0) - (a.at || 0));
  const rows = all.slice(0, RANKING_SIZE).map((p, i) => ({ ...p, rank: i + 1 }));
  const myRank = all.indexOf(me) + 1;
  if (myRank > RANKING_SIZE) rows.push({ ...me, rank: myRank, gap: true });
  box.replaceChildren(...rows.map(p => {
    const li = document.createElement("li");
    li.className = (p.me ? "me" : "") + (p.gap ? " gap" : "");
    const rank = document.createElement("span");
    rank.className = "rk";
    rank.textContent = `#${p.rank}`;
    const name = document.createElement("span");
    name.className = "nm";
    name.textContent = p.me ? `${p.name} (you)` : p.name;
    const h = document.createElement("strong");
    h.textContent = String(p.h);
    h.title = "h± index";
    li.append(rank, name, h);
    return li;
  }));
  $("ranking-note").textContent = all.length > 1
    ? `Among you and the ${all.length - 1} player(s) you have played online.`
    : "Play online games: the players you meet appear here.";
}
function loadHIndex() {
  try {
    const o = JSON.parse(localStorage.getItem(HINDEX_KEY) || "{}");
    return {
      wins: Array.isArray(o.wins) ? o.wins.filter(Number.isFinite) : [],   // winning margins
      games: Number.isSafeInteger(o.games) ? o.games : 0,
      // losses were not counted before: older games without a win count as losses
      losses: Number.isSafeInteger(o.losses) ? o.losses
        : Math.max(0, (Number.isSafeInteger(o.games) ? o.games : 0) - (Array.isArray(o.wins) ? o.wins.length : 0)),
      recorded: Array.isArray(o.recorded) ? o.recorded.slice(-50) : []
    };
  } catch {
    return { wins: [], games: 0, losses: 0, recorded: [] };
  }
}
let hindex = loadHIndex();
function saveHIndex() {
  try { localStorage.setItem(HINDEX_KEY, JSON.stringify(hindex)); } catch { /* ignore */ }
}

// h± of a list of winning margins.
function hOf(wins) {
  const sorted = [...wins].filter(m => m > 0).sort((a, b) => b - a);
  let h = 0;
  while (h < sorted.length && sorted[h] >= H_STEP * (h + 1)) h++;
  return h;
}
const myH = () => hOf(hindex.wins);

// What is needed to reach h+1.
function nextHText(wins) {
  const h = hOf(wins), need = H_STEP * (h + 1);
  const have = wins.filter(m => m >= need).length;
  const missing = h + 1 - have;
  return `${missing} more win${missing > 1 ? "s" : ""} by ≥ ${need} for h± = ${h + 1}`;
}

// Add the result of the finished match to your record (once per match).
// Returns a short message, or "" if nothing changed.
function recordMatch() {
  if (!match || !match.over || !opp || !match.id) return "";
  rememberOpponent();
  if (match.resigned !== undefined && match.resigned !== null) return ""; // abandoned games don't count
  if (hindex.recorded.includes(match.id)) return "";
  const margin = totalScore() - totalScore(opp);
  if (!Number.isFinite(margin)) return "";
  const before = myH();
  if (margin > 0) hindex.wins.push(margin);
  hindex.games++;
  if (margin < 0) hindex.losses++;
  hindex.recorded = [...hindex.recorded, match.id].slice(-50);
  saveHIndex();
  renderHIndex();
  const after = myH();
  let bonus = "";
  if (margin > 0) {
    if (typeof mainScript.grantBoosters === "function") mainScript.grantBoosters(1);
    bonus = " You won a bonus booster (Boosters tab)!";
  }
  if (after > before) celebrateH(before, after);
  return (after !== before
    ? ` Your h± index: ${before} → ${after}!`
    : ` Your h± index: ${after} (${nextHText(hindex.wins)}).`) + bonus;
}

// Small celebration when your h± index goes up.
function celebrateH(before, after) {
  document.querySelectorAll(".h-celebrate").forEach(el => el.remove());
  const box = document.createElement("div");
  box.className = "h-celebrate";
  box.setAttribute("role", "status");
  box.innerHTML = `
    <div class="h-cel-rays" aria-hidden="true"></div>
    <div class="h-cel-card">
      <div class="h-cel-symbol" aria-hidden="true">
        <span class="h-cel-h">h<span class="pm"><sup>+</sup><sub>−</sub></span></span><span class="h-cel-slot"><span class="h-cel-old"></span><span class="h-cel-new"></span></span>
      </div>
      <p class="h-cel-text">Level up!</p>
    </div>`;
  box.setAttribute("aria-label", `h± index ${before} → ${after}`);
  box.querySelector(".h-cel-old").textContent = String(before);
  box.querySelector(".h-cel-new").textContent = String(after);
  for (let i = 0; i < 14; i++) {
    const spark = document.createElement("span");
    spark.className = "h-cel-spark";
    spark.style.setProperty("--a", `${(360 / 14) * i}deg`);
    spark.style.setProperty("--d", `${90 + (i % 3) * 30}px`);
    spark.style.animationDelay = `${1.3 + (i % 4) * 0.05}s`;
    box.append(spark);
  }
  const close = () => box.remove();
  box.addEventListener("click", close);
  setTimeout(close, 4000);
  document.body.append(box);
  const stat = $("my-hindex");
  if (stat) {
    stat.classList.remove("h-bump");
    void stat.offsetWidth;            // restart the animation
    stat.classList.add("h-bump");
  }
}

// The opponent's h± index (updated with this game's result once it is over).
function oppHIndex() {
  if (!match || !match.hw) return null;
  const wins = [...(match.hw[1 - match.me] || [])];
  if (match.over && (match.resigned === undefined || match.resigned === null)) {
    const m = totalScore(opp) - totalScore();
    if (Number.isFinite(m) && m > 0) wins.push(m);
  }
  return hOf(wins);
}

function renderHIndex() {
  renderRanking();
  $("my-hindex").textContent = String(myH());
  $("stat-games").textContent = String(hindex.games);
  $("stat-wins").textContent = String(hindex.wins.length);
  $("stat-losses").textContent = String(hindex.losses);
  const draws = hindex.games - hindex.wins.length - hindex.losses;
  $("my-hindex-games").textContent = hindex.games
    ? (draws > 0 ? `${draws} draw${draws > 1 ? "s" : ""} · ` : "") + `next: ${nextHText(hindex.wins)}`
    : "Online games played to the end count for your h± index.";
}

const myTurn = () => !match || match.turn === match.me;
const opponentName = () => (match && match.names[1 - match.me]) || "Opponent";
const myName = () => (match && match.names[match.me]) || "You";
const cardById = new Map(cards.map(c => [String(c.id), c]));

function matchResultText() {
  if (!match || !opp) return "";
  const mine = totalScore(), theirs = totalScore(opp);
  const scores = `${formatStat(mine)} – ${formatStat(theirs)}`;
  if (match.resigned !== undefined && match.resigned !== null) {
    return match.resigned === match.me
      ? `You left the game (${scores}).`
      : `${opponentName()} left the game — you win (${scores})!`;
  }
  if (mine > theirs) return `You win ${scores}!`;
  if (mine < theirs) return `${opponentName()} wins ${scores}.`;
  return `Draw ${scores}.`;
}

function finishMatch(message = "", { send = true } = {}) {
  if (!match) return;
  match.over = true;
  game.over = true;
  if (opp) opp.over = true;
  selected = null;
  const h = recordMatch();
  render();
  setStatus(`${message} ${match.resigned != null ? "" : roundsPlayed() + " rounds played — "}${matchResultText()}${h}`.trim());
  if (send) sendState(message);
}

// Build a deck (list of card ids) from your own collection.
function deckIdsFromCollection() {
  return deckForGame().ids;
}

function newPlayerState(side, deckIds) {
  const deck = deckIds
    .map(id => cardById.get(String(id)))
    .filter(Boolean)
    .map((card, i) => makeInst(card, side + (i + 1)));
  return {
    side, deck, hand: deck.splice(0, HAND_SIZE),
    stacks: Array(BOARD_SLOTS).fill(null), wfBoard: [],
    wfSpent: 0, plays: 0, turn: 1, discarded: 0, consumed: 0,
    destroyed: 0, itemsUsed: 0, over: false, lastDrawn: null, skip: null
  };
}

// ---- (de)serialisation of the game state ----
function serInst(inst) {
  const o = { u: inst.uid, id: inst.base.id };
  if (inst.data) o.d = inst.data;
  if (inst.ruined) o.r = 1;
  if (inst.spent) o.s = inst.spent;
  if (inst.items && inst.items.length) o.it = inst.items.map(serInst);
  return o;
}

function deInst(o) {
  const card = cardById.get(String(o.id));
  if (!card) throw new Error(`Unknown card id ${o.id} (are both players on the same version of the site?)`);
  const inst = makeInst(card, o.u);
  inst.items = (o.it || []).map(deInst);
  if (o.d) inst.data = o.d;
  if (o.r) inst.ruined = true;
  if (o.s) inst.spent = o.s;
  return inst;
}

function serPlayer(st) {
  return {
    side: st.side,
    deck: st.deck.map(serInst), hand: st.hand.map(serInst),
    stacks: st.stacks.map(stack => (stack ? stack.map(serInst) : null)),
    wfBoard: st.wfBoard.map(serInst),
    wfSpent: st.wfSpent, plays: st.plays || 0, turn: st.turn, discarded: st.discarded,
    consumed: st.consumed, destroyed: st.destroyed, itemsUsed: st.itemsUsed,
    over: st.over, lastDrawn: st.lastDrawn,
    skip: st.skip ? { item: serInst(st.skip.item), pending: !!st.skip.pending } : null
  };
}

function dePlayer(o) {
  return {
    ...o,
    deck: o.deck.map(deInst), hand: o.hand.map(deInst),
    stacks: o.stacks.map(stack => (stack ? stack.map(deInst) : null)),
    wfBoard: o.wfBoard.map(deInst),
    skip: o.skip ? { item: deInst(o.skip.item), pending: !!o.skip.pending } : null
  };
}

function sendState(log = "") {
  if (!net || !match) return;
  const players = [];
  players[match.me] = serPlayer(game);
  players[1 - match.me] = serPlayer(opp);
  const { me, ...shared } = match;
  net.send({ t: "state", players, match: shared, log, from: match.me });
}

function receiveState(msg) {
  const me = match ? match.me : (mySide === "a" ? 0 : 1);
  const wasMyTurn = match && myTurn();
  const firstState = !match;
  match = { ...msg.match, me };
  game = dePlayer(msg.players[me]);
  opp = dePlayer(msg.players[1 - me]);
  selected = null;
  if (firstState) rememberOpponent();
  const h = match.over ? recordMatch() : "";
  render();
  const what = msg.log ? `${opponentName()}: ${opponentView(msg.log)}` : "";
  if (match.over) {
    setStatus(`${what} ${match.resigned != null ? "" : roundsPlayed() + " rounds played — "}${matchResultText()}${h}`.trim());
  } else if (myTurn() && !wasMyTurn) {
    setStatus(`${what} — ${isLastTurn() ? "your LAST turn" : "your turn"} (round ${match.round})` +
      (!game.deck.length && game.hand.length > 1 ? " — your deck is empty: play or discard a card." : ".").replace(/^ — /, ""));
  } else if (what) {
    setStatus(what);
  }
}

// Rewrite the active player's message for the opponent: hide what they drew
// and switch "you"/"your" to the right person.
function opponentView(log) {
  return log
    .replace(/ You drew [^.]*\./g, "")
    .replace(/^You passed\./, "passed.")
    .replace(/\byour work force\b/g, "their work force")
    .replace(/ Now play a card, pass or discard\./g, "")
    .replace(/^You ended your turn\./, "ended their turn.")
    .split(`${myName()}'s `).join("your ")
    .trim();
}

// ---- messages ----
function onNetMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  try {
    if (msg.t === "hello" && mySide === "a" && !match) {
      // Host: the guest sent their name and deck -> set up the game.
      match = {
        id: randomCode() + Date.now().toString(36),
        featured: weeklyCategory(),
        ids: [playerId, String(msg.id || "")],
        me: 0, turn: 0, round: 1, lastRound: null, over: false, resigned: null,
        names: [$("player-name").value.trim() || "Host", String(msg.name || "Guest").slice(0, 24)],
        hw: [hindex.wins, Array.isArray(msg.wins) ? msg.wins.filter(Number.isFinite).slice(-500) : []]
      };
      game = newPlayerState("a", deckIdsFromCollection());
      opp = newPlayerState("b", Array.isArray(msg.deck) ? msg.deck : []);
      selected = null;
      setNet(`Connected to ${opponentName()}.`);
      rememberOpponent();
      $("versus-panel").open = false;
      showView("play-view");
      render();
      setStatus("Game on! The game ends when both players have played all their cards — you start.");
      sendState("");
    } else if (msg.t === "state") {
      if (!match) { setNet("Connected."); $("versus-panel").open = false; }
      showView("play-view");
      receiveState(msg);
    } else if (msg.t === "bye" && match && !match.over) {
      match.resigned = 1 - match.me;
      finishMatch("", { send: false });
    }
  } catch (err) {
    console.error(err);
    setNet("Error: " + err.message);
  }
}

function onNetClosed() {
  net = null;
  netBusy = false;
  if (match && !match.over) {
    match.resigned = 1 - match.me;
    finishMatch("Connection lost.", { send: false });
  }
  setNet("Disconnected.");
  render();
}

function setNet(text) {
  $("net-status").textContent = text;
}

// ---- transports ----
// PeerJS (browser-to-browser over the internet). Loaded only when needed.
async function loadPeerJs() {
  for (const src of PEERJS_URLS) {
    if (window.Peer) return;
    await new Promise(resolve => {
      const el = document.createElement("script");
      el.src = src;
      el.onload = el.onerror = () => resolve();
      document.head.append(el);
    });
  }
  if (!window.Peer) throw new Error("could not load PeerJS (are you online?)");
}

function wrapPeerConnection(conn, peer) {
  conn.on("data", onNetMessage);
  conn.on("close", onNetClosed);
  conn.on("error", err => setNet("Connection error: " + err));
  return {
    send: msg => conn.open && conn.send(msg),
    close: () => { try { conn.close(); peer.destroy(); } catch { /* ignore */ } }
  };
}

// Local transport between two tabs of the same browser (for testing):
// add ?local=1 to the address of both tabs.
function localTransport(code) {
  const ch = new BroadcastChannel(PEER_PREFIX + code);
  ch.onmessage = e => onNetMessage(e.data);
  return { send: msg => ch.postMessage(msg), close: () => ch.close() };
}
const useLocalTransport = new URLSearchParams(location.search).has("local");

function randomCode() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 6 }, () => abc[Math.floor(Math.random() * abc.length)]).join("");
}

function inviteLink(code) {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "play";
  url.searchParams.set("join", code);
  if (useLocalTransport) url.searchParams.set("local", "1");
  return url.toString();
}

async function hostGame() {
  if (!deckIdsFromCollection().length) {
    setNet("Your collection is empty — open some boosters first!");
    return;
  }
  leaveGame(false);
  mySide = "a";
  netBusy = true;
  render();
  const code = randomCode();
  $("invite").hidden = false;
  $("invite-link").value = inviteLink(code);
  $("invite-code").textContent = code;

  if (useLocalTransport) {
    net = localTransport(code);
    setNet(`Waiting for a second tab to join with code ${code}…`);
    netBusy = false;
    render();
    return;
  }
  try {
    setNet("Connecting to the matchmaking service…");
    await loadPeerJs();
    const peer = new window.Peer(PEER_PREFIX + code);
    peer.on("open", () => setNet(`Waiting for your opponent… Send them the link or the code ${code}.`));
    peer.on("error", err => { netBusy = false; setNet("Network error: " + (err.type || err)); render(); });
    peer.on("connection", conn => {
      if (net) { conn.on("open", () => conn.close()); return; } // only one opponent
      conn.on("open", () => {
        net = wrapPeerConnection(conn, peer);
        netBusy = false;
        setNet("Opponent connected, setting up the game…");
      });
    });
  } catch (err) {
    netBusy = false;
    setNet("Error: " + err.message);
    render();
  }
}

async function joinGame(code) {
  code = String(code || "").trim().toLowerCase().replace(/^.*join=/, "").replace(/[^a-z0-9]/g, "");
  if (!code) { setNet("Enter the code your opponent gave you."); return; }
  const deck = deckIdsFromCollection();
  if (!deck.length) { setNet("Your collection is empty — open some boosters first!"); return; }
  leaveGame(false);
  mySide = "b";
  netBusy = true;
  render();
  const hello = { t: "hello", name: $("player-name").value.trim() || "Guest", deck, wins: hindex.wins, id: playerId };

  if (useLocalTransport) {
    net = localTransport(code);
    netBusy = false;
    setNet("Joining…");
    net.send(hello);
    render();
    return;
  }
  try {
    setNet("Connecting…");
    await loadPeerJs();
    const peer = new window.Peer();
    peer.on("error", err => {
      netBusy = false;
      setNet(err.type === "peer-unavailable"
        ? "No game found with this code (the host must keep the page open)."
        : "Network error: " + (err.type || err));
      render();
    });
    peer.on("open", () => {
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
      conn.on("open", () => {
        net = wrapPeerConnection(conn, peer);
        netBusy = false;
        setNet("Connected, waiting for the host to start…");
        net.send(hello);
      });
    });
  } catch (err) {
    netBusy = false;
    setNet("Error: " + err.message);
    render();
  }
}

// Leave the current two-player game (tells the opponent).
function leaveGame(notify = true) {
  if (net) {
    if (notify && match && !match.over) net.send({ t: "bye" });
    net.close();
    net = null;
  }
  if (match && !match.over && notify) {
    match.resigned = match.me;
    finishMatch("", { send: false });
  }
  netBusy = false;
  $("invite").hidden = true;
}

// ---- Wiring -----------------------------------------------------------------
$("new-game").addEventListener("click", () => {
  if (game && !game.over && !confirm("Abandon the current game and start a new one?")) return;
  if (net) leaveGame(false);
  mySide = "s";
  $("versus-panel").open = false;
  newGame();
  $("solo-panel").open = false;
});
$("end-game").addEventListener("click", () => finishGame());
$("host-game").addEventListener("click", hostGame);
$("deck-play").addEventListener("click", () => {
  history.replaceState(null, "", "#play");
  showView("play-view");
  if (!(match && !match.over)) {
    if (game && !game.over && !confirm("Abandon the current game and start a new one with this deck?")) return;
    if (net) leaveGame(false);
    mySide = "s";
    newGame();
  }
});
$("join-game").addEventListener("click", () => joinGame($("join-code").value));
$("join-code").addEventListener("keydown", e => { if (e.key === "Enter") joinGame($("join-code").value); });
$("leave-game").addEventListener("click", () => {
  if (match && !match.over && !confirm("Leave the game? Your opponent wins.")) return;
  leaveGame(true);
  setNet("You left the game.");
  render();
});
$("copy-invite").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("invite-link").value);
    $("copy-invite").textContent = "Copied!";
  } catch {
    $("invite-link").select();
  }
  setTimeout(() => { $("copy-invite").textContent = "Copy link"; }, 1500);
});
window.addEventListener("beforeunload", () => {
  if (net && match && !match.over) net.send({ t: "bye" });
});
try {
  const saved = localStorage.getItem("my-gacha-player-name");
  if (saved) $("player-name").value = saved;
} catch { /* ignore */ }
$("player-name").addEventListener("change", () => {
  try { localStorage.setItem("my-gacha-player-name", $("player-name").value.trim()); } catch { /* ignore */ }
});
renderHIndex();
renderRanking();
$("player-name").addEventListener("input", renderRanking);
// Opened from an invitation link: prefill the code.
{
  const code = new URLSearchParams(location.search).get("join");
  if (code) {
    $("versus-panel").open = true;
    $("join-code").value = code;
    setNet("You were invited to a game: enter your name and press “Join”.");
  }
}
$("pass-turn").addEventListener("click", passTurn);
$("wf-board").addEventListener("click", () => {
  const inst = selectedInst();
  if (inst && canJoinBench(inst.card)) placeWorkforce();
});
$("opponent-zone").addEventListener("click", () => {
  const inst = selectedInst();
  if (inst && isAreaItem(inst.card)) useOnOpponentArea();
});
$("opp-wf-board").addEventListener("click", () => {
  const inst = selectedInst();
  if (inst && canJoinBench(inst.card)) placeWorkforce("opp");
});
$("wf-board").addEventListener("keydown", event => {
  const inst = selectedInst();
  if ((event.key === "Enter" || event.key === " ") && event.target === $("wf-board") &&
      inst && canJoinBench(inst.card)) {
    event.preventDefault();
    placeWorkforce();
  }
});
$("sel-cancel").addEventListener("click", () => {
  selected = null;
  render();
  setStatus("Pick a card from your hand.");
});
$("sel-discard").addEventListener("click", discardSelected);
$("sel-play").addEventListener("click", playAloneSelected);
$("sel-inspect").addEventListener("click", () => {
  const inst = selectedInst();
  if (inst) openCardInspection(inst.card);
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape" && document.getElementById("choice-box")) {
    closeChoice();
    return;
  }
  if (event.key === "Escape" && selected !== null && $("card-modal").hidden) {
    selected = null;
    render();
  }
});

// View tabs (Boosters & collection / Play)
const views = ["booster-view", "collection-view", "deck-view", "play-view", "exchange-view"];
const viewHashes = { "booster-view": "#", "collection-view": "#collection", "deck-view": "#deck", "play-view": "#play",
  "exchange-view": "#exchange" };
function showView(id) {
  if (!views.includes(id)) id = "booster-view";
  document.body.classList.toggle("playing", id === "play-view" || id === "deck-view" || id === "exchange-view");
  if (id === "deck-view") renderDeckBuilder();
  if (id === "play-view") renderPlayDeckLine();
  if (id === "exchange-view") renderExchange();
  for (const v of views) $(v).hidden = v !== id;
  document.querySelectorAll(".view-tabs .tab").forEach(tab => {
    tab.setAttribute("aria-pressed", String(tab.dataset.view === id));
  });
}
document.querySelectorAll(".view-tabs .tab").forEach(tab => {
  tab.addEventListener("click", () => {
    showView(tab.dataset.view);
    history.replaceState(null, "", viewHashes[tab.dataset.view] || "#");
  });
});
const viewFromHash = () =>
  showView({ "#play": "play-view", "#deck": "deck-view", "#collection": "collection-view",
    "#exchange": "exchange-view" }[location.hash] || "booster-view");
window.addEventListener("hashchange", viewFromHash);
viewFromHash();

render();

// Show which game version is running (helps spot an outdated cached file).
const footer = document.querySelector("footer");
if (footer) footer.append(` · Game version ${GAME_VERSION}`);