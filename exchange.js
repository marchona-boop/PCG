// Card exchange with another player.
//
// One player creates an exchange and sends the code (or link) to the other,
// who joins with it (PeerJS, browser to browser, like online games). Each
// player picks the cards they offer; both see the two offers. When both
// players have accepted the same two offers, the cards are swapped in both
// collections. Changing an offer cancels the acceptances.
// The player who created the exchange checks the agreement and completes it,
// then tells the other player exactly which cards were swapped, so both
// collections always change the same way.
// Add ?local=1 to the address to test with two tabs of the same browser.

import { cards, typeInfo, collection, openCardInspection } from "./script.js";
// (namespace import: the page still loads if the browser has an older script.js cached)
import * as mainScript from "./script.js";
const exchangeCards = (give, get) =>
  typeof mainScript.exchangeCards === "function" && mainScript.exchangeCards(give, get);

// ---- Tunable settings -------------------------------------------------------
const PEER_PREFIX = "physics-card-trade-";
const PEERJS_URLS = ["peerjs.min.js", "https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js"];
const MAX_OFFER = 20;          // cards one player can offer at once
// -----------------------------------------------------------------------------

const $ = id => document.getElementById(id);
const cardById = new Map(cards.map(c => [String(c.id), c]));
const useLocal = new URLSearchParams(location.search).has("local");
const typeOrder = ["workforce", "item", "particle", "astro", "gravity", "condmatt", "thermo", "electromag", "hydro"];
const rarityRank = { Legendary: 3, Rare: 2, Common: 1 };
const norm = t => String(t ?? "").toLowerCase().replace(/[\s_-]+/g, "");

let net = null;            // { send, close } once connected
let busy = false;
let partner = null;        // partner's name once connected
let mine = {};             // my offer { id: copies }
let theirs = {};           // their offer
let myRev = 0, theirRev = 0;   // offer versions (any change cancels acceptances)
let iAccept = false;
let theyAccept = null;     // { mine: theirRev they saw for me, theirs: their own rev } or null
let filter = "";
let isHost = false;
let lastDone = null;       // creator only: the last swap, undone if the other side fails

const myName = () => ($("player-name") && $("player-name").value.trim()) || "Player";
const count = offer => Object.values(offer).reduce((a, b) => a + b, 0);

// ---- connection ---------------------------------------------------------------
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

function randomCode() {
  const abc = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from({ length: 6 }, () => abc[Math.floor(Math.random() * abc.length)]).join("");
}

function inviteLink(code) {
  const url = new URL(location.href);
  url.search = "";
  url.hash = "exchange";
  url.searchParams.set("trade", code);
  if (useLocal) url.searchParams.set("local", "1");
  return url.toString();
}

function setInfo(text) { $("ex-net").textContent = text; }

function wrap(conn, peer) {
  conn.on("data", onMessage);
  conn.on("close", onClosed);
  conn.on("error", err => setInfo("Connection error: " + err));
  return {
    send: msg => conn.open && conn.send(msg),
    close: () => { try { conn.close(); peer.destroy(); } catch { /* ignore */ } }
  };
}

function localTransport(code) {
  const ch = new BroadcastChannel(PEER_PREFIX + code);
  ch.onmessage = e => onMessage(e.data);
  return { send: msg => ch.postMessage(msg), close: () => ch.close() };
}

async function host() {
  leave(false);
  isHost = true;
  const code = randomCode();
  busy = true;
  $("ex-invite").hidden = false;
  $("ex-invite-link").value = inviteLink(code);
  $("ex-invite-code").textContent = code;
  render();
  if (useLocal) {
    net = localTransport(code);
    busy = false;
    setInfo(`Waiting for a second tab to join with code ${code}…`);
    render();
    return;
  }
  try {
    setInfo("Connecting…");
    await loadPeerJs();
    const peer = new window.Peer(PEER_PREFIX + code);
    peer.on("open", () => setInfo(`Waiting for the other player… Send them the link or the code ${code}.`));
    peer.on("error", err => { busy = false; setInfo("Network error: " + (err.type || err)); render(); });
    peer.on("connection", conn => {
      if (net) { conn.on("open", () => conn.close()); return; }
      conn.on("open", () => {
        net = wrap(conn, peer);
        busy = false;
        net.send({ t: "hello", name: myName() });
      });
    });
  } catch (err) {
    busy = false;
    setInfo("Error: " + err.message);
    render();
  }
}

async function join(code) {
  code = String(code || "").trim().toLowerCase().replace(/^.*trade=/, "").replace(/[^a-z0-9]/g, "");
  if (!code) { setInfo("Enter the code the other player gave you."); return; }
  leave(false);
  isHost = false;
  busy = true;
  render();
  if (useLocal) {
    net = localTransport(code);
    busy = false;
    net.send({ t: "hello", name: myName() });
    setInfo("Joining…");
    render();
    return;
  }
  try {
    setInfo("Connecting…");
    await loadPeerJs();
    const peer = new window.Peer();
    peer.on("error", err => {
      busy = false;
      setInfo(err.type === "peer-unavailable"
        ? "No exchange found with this code (the other player must keep the page open)."
        : "Network error: " + (err.type || err));
      render();
    });
    peer.on("open", () => {
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true });
      conn.on("open", () => {
        net = wrap(conn, peer);
        busy = false;
        net.send({ t: "hello", name: myName() });
        setInfo("Connected, waiting for the other player…");
        render();
      });
    });
  } catch (err) {
    busy = false;
    setInfo("Error: " + err.message);
    render();
  }
}

function resetOffers() {
  mine = {}; theirs = {};
  myRev = 0; theirRev = 0;
  iAccept = false; theyAccept = null;
}

function leave(notify = true) {
  if (net) {
    if (notify) net.send({ t: "bye" });
    net.close();
  }
  net = null;
  partner = null;
  busy = false;
  resetOffers();
  $("ex-invite").hidden = true;
  render();
}

function onClosed() {
  if (!net) return;
  net = null;
  const who = partner;
  partner = null;
  resetOffers();
  setInfo(`${who || "The other player"} left the exchange.`);
  render();
}

// ---- messages -------------------------------------------------------------------
function cleanOffer(o) {
  const out = {};
  if (!o || typeof o !== "object") return out;
  for (const [id, n] of Object.entries(o)) {
    if (cardById.has(String(id)) && Number.isSafeInteger(n) && n > 0) out[String(id)] = Math.min(n, MAX_OFFER);
  }
  return out;
}

function onMessage(msg) {
  if (!msg || typeof msg !== "object") return;
  if (msg.t === "hello") {
    const first = !partner;
    partner = String(msg.name || "Player").slice(0, 24);
    if (first) {
      net.send({ t: "hello", name: myName() });       // answer once so both know each other
      if (count(mine)) sendOffer();
      setInfo(`Connected with ${partner}. Choose the cards you offer.`);
    }
    $("ex-invite").hidden = true;
  } else if (msg.t === "offer") {
    $("ex-done").hidden = true;
    theirs = cleanOffer(msg.cards);
    theirRev = msg.rev | 0;
    iAccept = false;                 // any change cancels the acceptances
    theyAccept = null;
    if (net) net.send({ t: "accept", on: false });
    setInfo(`${partner} changed their offer.`);
  } else if (msg.t === "accept") {
    theyAccept = msg.on ? { mine: msg.mine | 0, theirs: msg.theirs | 0 } : null;
    if (msg.on) setInfo(`${partner} accepts the exchange.`);
    tryComplete();
  } else if (msg.t === "done" && !isHost) {
    // The creator of the exchange completed it: apply exactly the same swap.
    complete(cleanOffer(msg.guestGives), cleanOffer(msg.hostGives));
    return;
  } else if (msg.t === "fail") {
    if (isHost && msg.afterDone && lastDone) {      // undo our side of the swap
      exchangeCards(lastDone.get, lastDone.give);
      lastDone = null;
      $("ex-done").hidden = true;
    }
    iAccept = false;
    theyAccept = null;
    setInfo(`The exchange didn't happen: ${msg.reason || "a problem on the other side"}.`);
  } else if (msg.t === "bye") {
    onClosed();
    return;
  }
  render();
}

function sendOffer() {
  $("ex-done").hidden = true;
  myRev++;
  iAccept = false;
  theyAccept = null;
  if (net && partner) net.send({ t: "offer", cards: mine, rev: myRev });
  render();
}

function setAccept(on) {
  if (!net || !partner) return;
  if (on && !count(mine) && !count(theirs)) { setInfo("Both offers are empty."); return; }
  iAccept = on;
  // "mine"/"theirs" from the other player's point of view
  net.send({ t: "accept", on, mine: theirRev, theirs: myRev });
  tryComplete();
  render();
}

// Both players accepted exactly the current offers: the creator of the
// exchange swaps the cards and tells the other player to do the same.
function tryComplete() {
  if (!isHost || !net) return;
  const agreed = iAccept && theyAccept && theyAccept.mine === myRev && theyAccept.theirs === theirRev;
  if (!agreed) return;
  const give = { ...mine }, get = { ...theirs };
  if (complete(give, get)) {
    lastDone = { give, get };
    net.send({ t: "done", hostGives: give, guestGives: get });
  }
}

// Swap the cards in this browser. Returns true if it worked.
function complete(give, get) {
  if (!exchangeCards(give, get)) {
    iAccept = false;
    theyAccept = null;
    if (net) net.send({ t: "fail", afterDone: !isHost, reason: `${myName()} doesn't own the offered cards anymore` });
    setInfo("The exchange failed: you don't own all the cards you offered anymore.");
    render();
    return false;
  }
  const gotNames = Object.entries(get).map(([id, n]) => (n > 1 ? `${n}× ` : "") + cardById.get(id).name);
  showDone(get);
  resetOffers();
  setInfo(`Exchange done with ${partner}!` + (gotNames.length ? ` You received ${gotNames.join(", ")}.` : ""));
  render();
  return true;
}

// ---- rendering -------------------------------------------------------------------
function tile(card, { badge = "", button = null, isNew = false } = {}) {
  const el = document.createElement("article");
  const rarityClass = String(card.rarity).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  el.className = `card ex-card rarity-${rarityClass}`;
  const img = document.createElement("img");
  img.src = card.image;
  img.alt = card.name;
  img.loading = "lazy";
  img.title = "Click to inspect";
  img.addEventListener("click", () => openCardInspection(card));
  const name = document.createElement("h3");
  name.textContent = card.name;
  el.append(img, name);
  if (isNew) {
    const n = document.createElement("span");
    n.className = "ex-new";
    n.textContent = "New!";
    n.title = "You don't own this card yet";
    el.append(n);
  }
  if (badge || button) {
    const row = document.createElement("div");
    row.className = "ex-row";
    if (badge) {
      const b = document.createElement("span");
      b.className = "ex-badge";
      b.textContent = badge;
      row.append(b);
    }
    if (button) row.append(button);
    el.append(row);
  }
  return el;
}

function smallButton(text, label, onClick, disabled = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "secondary deck-btn";
  b.textContent = text;
  b.setAttribute("aria-label", label);
  b.disabled = disabled;
  b.addEventListener("click", onClick);
  return b;
}

function sortCards(list) {
  return list.sort((a, b) => {
    const ta = typeOrder.indexOf(norm(a.type)), tb = typeOrder.indexOf(norm(b.type));
    if (ta !== tb) return (ta === -1 ? 99 : ta) - (tb === -1 ? 99 : tb);
    const ra = rarityRank[a.rarity] || 0, rb = rarityRank[b.rarity] || 0;
    if (ra !== rb) return rb - ra;
    return String(a.name).localeCompare(String(b.name));
  });
}

function renderOffer(box, offer, editable) {
  box.replaceChildren();
  const ids = Object.keys(offer);
  if (!ids.length) {
    const p = document.createElement("p");
    p.className = "ex-empty";
    p.textContent = editable ? "Nothing yet — add cards from your collection below." : "Nothing yet.";
    box.append(p);
    return;
  }
  for (const card of sortCards(ids.map(id => cardById.get(id)).filter(Boolean))) {
    const id = String(card.id);
    const n = offer[id];
    box.append(tile(card, {
      badge: n > 1 ? `×${n}` : "",
      isNew: !editable && !(collection[id] > 0),
      button: editable ? smallButton("−", `Remove one ${card.name} from your offer`, () => {
        if (mine[id] > 1) mine[id]--; else delete mine[id];
        sendOffer();
      }) : null
    }));
  }
}

function renderCollectionPicker() {
  const box = $("ex-collection");
  box.replaceChildren();
  const q = filter.trim().toLowerCase();
  const owned = sortCards(cards.filter(c => (collection[c.id] || 0) > 0 &&
    (!q || String(c.name).toLowerCase().includes(q) || norm((typeInfo[c.type] || {}).name).includes(norm(q)) ||
      String(c.rarity).toLowerCase().includes(q))));
  if (!owned.length) {
    const p = document.createElement("p");
    p.className = "ex-empty";
    p.textContent = q ? "No card matches." : "Your collection is empty.";
    box.append(p);
    return;
  }
  for (const card of owned) {
    const id = String(card.id);
    const left = (collection[id] || 0) - (mine[id] || 0);
    const full = count(mine) >= MAX_OFFER;
    box.append(tile(card, {
      badge: `${left} / ${collection[id]}`,
      button: smallButton("+", `Offer one ${card.name}`, () => {
        if (left <= 0 || full) return;
        mine[id] = (mine[id] || 0) + 1;
        sendOffer();
      }, left <= 0 || full || !partner)
    }));
  }
}

// The cards just received, shown for a moment.
function showDone(get) {
  const box = $("ex-done");
  box.replaceChildren();
  const ids = Object.keys(get);
  if (!ids.length) { box.hidden = true; return; }
  const h = document.createElement("h3");
  h.textContent = "You received";
  const grid = document.createElement("div");
  grid.className = "ex-grid";
  for (const id of ids) {
    const el = tile(cardById.get(id), { badge: get[id] > 1 ? `×${get[id]}` : "" });
    el.classList.add("reveal");
    grid.append(el);
  }
  box.append(h, grid);
  box.hidden = false;
}

export function renderExchange() { render(); }

function render() {
  if (!$("exchange-view")) return;
  const connected = !!(net && partner);
  $("ex-host").disabled = busy || !!net;
  $("ex-join").disabled = busy || !!net;
  $("ex-leave").hidden = !net;
  $("ex-table").hidden = !connected;
  if (!connected) return;
  $("ex-their-title").textContent = `${partner} gives`;
  renderOffer($("ex-mine"), mine, true);
  renderOffer($("ex-theirs"), theirs, false);
  renderCollectionPicker();
  const theyOk = !!(theyAccept && theyAccept.mine === myRev && theyAccept.theirs === theirRev);
  $("ex-accept").textContent = iAccept ? "Cancel my acceptance" : "Accept the exchange";
  $("ex-accept").classList.toggle("secondary", iAccept);
  $("ex-accept").disabled = !count(mine) && !count(theirs);
  $("ex-state").replaceChildren(
    stateChip("You", iAccept),
    stateChip(partner, theyOk)
  );
}

function stateChip(who, ok) {
  const s = document.createElement("span");
  s.className = "ex-chip" + (ok ? " ok" : "");
  s.textContent = `${who}: ${ok ? "accepted ✓" : "not yet"}`;
  return s;
}

// ---- wiring ------------------------------------------------------------------------
$("ex-host").addEventListener("click", host);
$("ex-join").addEventListener("click", () => join($("ex-code").value));
$("ex-code").addEventListener("keydown", e => { if (e.key === "Enter") join($("ex-code").value); });
$("ex-leave").addEventListener("click", () => { leave(true); setInfo("You left the exchange."); });
$("ex-accept").addEventListener("click", () => setAccept(!iAccept));
$("ex-filter").addEventListener("input", e => { filter = e.target.value; renderCollectionPicker(); });
$("ex-copy").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText($("ex-invite-link").value);
    $("ex-copy").textContent = "Copied!";
  } catch {
    $("ex-invite-link").select();
  }
  setTimeout(() => { $("ex-copy").textContent = "Copy link"; }, 1500);
});
window.addEventListener("beforeunload", () => { if (net) net.send({ t: "bye" }); });
{
  const code = new URLSearchParams(location.search).get("trade");
  if (code) {
    $("ex-code").value = code;
    setInfo("You were invited to exchange cards: press “Join”.");
  }
}
render();