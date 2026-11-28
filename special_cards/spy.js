// "Spy"
//
// A permanent work force card. While it is on a player's bench, that player's
// hand is visible to the OTHER player (shown face up above their board). It
// does not matter who played it: put it on your opponent's bench to see their
// hand -- or on your own bench and your opponent sees yours. If it is destroyed
// (e.g. its budget drops to 0), the hand is hidden again. Like any card on a
// bench, its work force counts for the owner of that bench.
//
// Card in cards_data.json, for example:
//   { "id": "087", "name": "Industrial spy", "type": "workforce",
//     "special": "spy", "permanent": "true", "workforce": "0", "budget": "20",
//     "cost": "2", "rarity": "Rare", "weight": 2, "image": "cards/spy.png",
//     "description": "Place it on your opponent's bench: you see their hand." }

export default {
  id: "spy",

  describe() {
    return "while it is on a bench, the owner of that bench plays with their hand visible to the other player";
  },

  // A spy on `owner`'s side shows owner's hand to the other player.
  revealsHandTo() {
    return true;
  }
};