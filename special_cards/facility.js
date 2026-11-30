// "Facility"
//
// A work force card played on the main board instead of the work force bench.
// It creates a new slot (on top of the standard ones) and becomes the base of
// the stack on it:
//   - any physics card can be put on it (no type or degree rule for the first
//     card); the next cards follow the usual stacking rule;
//   - its "workforce" (refreshed every turn) can only pay for the cards stacked
//     on it by its owner (the bench and single-use work force pay the rest);
//   - it has no reach and doesn't count in the stack bonus;
//   - items with "improve budget" can target it; when its "budget" drops to 0
//     it is destroyed, but the cards on it stay: the stack is then frozen
//     (no new card can be put on it). If no card is left on it, the slot disappears.
// Building it is one of the plays of the turn, paid with its "cost".
// The rules themselves live in game.js (search for "Facilities").
//
// Card in cards_data.json, for example:
//   { "id": "090", "name": "CERN", "type": "workforce", "special": "facility",
//     "permanent": "true", "workforce": "3", "budget": "4", "cost": "2",
//     "rarity": "Legendary", "image": "cards/cern.png",
//     "description": "A new slot. Its work force pays for the cards built on it." }

export default {
  id: "facility",

  describe(card) {
    return "creates a new slot on the board: its work force pays for the cards put on it";
  }
};