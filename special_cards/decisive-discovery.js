// "Decisive discovery"
//
// Item used on a physics card of a board (yours or your opponent's). When you
// click the target, a small dialog asks which effect you want:
//   - "Consolidate": the card is attached to the target and gives it
//     +BOOST robustness for as long as the target stays on the board;
//   - "Refute": the target is destroyed (with every card stacked on it) if
//     its robustness is below DESTROY_BELOW; this card is then discarded.
// It is paid like any other item (its "cost") and is one of your plays.
//
// Card in cards_data.json, for example:
//   { "id": "095", "name": "Decisive discovery", "type": "item",
//     "special": "decisive-discovery", "permanent": "true", "cost": "2",
//     "rarity": "Legendary", "image": "cards/discovery.png",
//     "description": "+20 robustness, or destroy a card with robustness below 80." }
// Optional fields to tune one card without editing this file:
//   "boost": 20             (overrides BOOST)
//   "destroy below": 80     (overrides DESTROY_BELOW)

// ---- Tunable settings -------------------------------------------------------
const BOOST = 20;
const DESTROY_BELOW = 80;
// -----------------------------------------------------------------------------

const numberOr = (value, fallback) => {
  const n = Number(value);
  return value !== undefined && value !== "" && Number.isFinite(n) ? n : fallback;
};
const boostOf = card => numberOr(card.boost, BOOST);
const thresholdOf = card => numberOr(card["destroy below"], DESTROY_BELOW);

// Which effects are possible on this target.
function options(api, item, target) {
  const rob = api.robustnessOf(target);
  return {
    boost: Number.isFinite(rob),               // no robustness (∞): nothing to add
    destroy: rob < thresholdOf(item),
    rob
  };
}

export default {
  id: "decisive-discovery",

  describe(card) {
    return `use it on a physics card: +${api_fmt(boostOf(card))} robustness (attached), ` +
      `or destroy it if its robustness is below ${api_fmt(thresholdOf(card))}`;
  },

  canTarget(api, { item, target }) {
    if (!api.isPhysicsOnBoard(target)) return false;
    const o = options(api, item, target);
    return o.boost || o.destroy;
  },

  describeTarget(api, { item, target }) {
    const o = options(api, item, target);
    const parts = [];
    if (o.boost) parts.push(`robustness ${api.formatStat(o.rob)} → ${api.formatStat(o.rob + boostOf(item))}`);
    if (o.destroy) parts.push(`or destroy ${target.card.name}`);
    return parts.join(", ");
  },

  // The options shown in the dialog when a target is clicked.
  choices(api, { item, target }) {
    const o = options(api, item, target);
    return [
      {
        id: "boost",
        label: `Consolidate: +${api.formatStat(boostOf(item))} robustness`,
        detail: `Attached to ${target.card.name}: robustness ${api.formatStat(o.rob)} → ${api.formatStat(o.rob + boostOf(item))}.`,
        disabled: !o.boost,
        reason: `${target.card.name} has no robustness to increase.`
      },
      {
        id: "destroy",
        label: `Refute: destroy ${target.card.name}`,
        detail: `Its robustness is ${api.formatStat(o.rob)} (below ${api.formatStat(thresholdOf(item))}): ` +
          "it is destroyed with every card stacked on it.",
        disabled: !o.destroy,
        reason: `Only possible on a card with robustness below ${api.formatStat(thresholdOf(item))} ` +
          `(${target.card.name} has ${api.formatStat(o.rob)}).`
      }
    ];
  },

  use(api, { itemInst, target, targetOwner, whose, choice }) {
    const item = itemInst.card;
    const o = options(api, item, target);
    if (choice === "destroy" && o.destroy) {
      api.discardFromBoard(targetOwner, target);
      return `${item.name}: ${whose}${target.card.name} was refuted and destroyed ` +
        "(with the cards stacked on it).";
    }
    if (choice === "boost" && o.boost) {
      itemInst.data = { robustness: boostOf(item) };
      api.attach(target, itemInst);
      return `${item.name} attached to ${whose}${target.card.name}: robustness ` +
        `${api.formatStat(o.rob)} → ${api.formatStat(api.robustnessOf(target))}.`;
    }
    return `${item.name} had no effect.`;
  },

  chip(api, { item, holder }) {
    const b = item.data && Number.isFinite(item.data.robustness) ? item.data.robustness : boostOf(item.card);
    return { title: `${item.card.name}: +${api.formatStat(b)} robustness on ${holder.card.name}` };
  }
};

// describe() gets no api: plain number formatting.
function api_fmt(n) {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100);
}