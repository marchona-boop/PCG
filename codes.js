// =============================================================================
//  BONUS CODES — edit this list to add or remove codes.
// =============================================================================
//
//   codesinglecard("password", "id")
//       unlocks the card with this id (the "id" of cards_data.json).
//
//   codeseveralcards("password", number, [types], [rarities], { onlyIfFewerThan: 20 })
//       unlocks `number` random cards, drawn with the usual lottery weights.
//       [types]    optional: only cards of these types (main type or subtype),
//                  e.g. ["thermo", "astro"]. [] = all types.
//       [rarities] optional: only these rarities, e.g. ["Rare", "Legendary"].
//                  [] = all rarities.
//       { onlyIfFewerThan: 20 }  optional: only for players who own fewer
//                  than 20 cards (duplicates counted).
//
//  One code per line, each line ending with a comma.
//  Passwords are not case-sensitive. Each code works once per player.
// -----------------------------------------------------------------------------

export default [
  codeseveralcards("welcome", 20, [], [], { onlyIfFewerThan: 20 }),
  codesinglecard("christmas party at lapth", "012"),

  // Examples (remove the // to activate one):
  // codesinglecard("einstein1905", "019"),
  // codeseveralcards("hotstuff", 5, ["thermo"]),
  // codeseveralcards("bigbang", 3, ["astro", "gravity"], ["Rare", "Legendary"]),
];

// -----------------------------------------------------------------------------
// (no need to edit below this line)
function codesinglecard(password, id) {
  return { password, kind: "single", id: String(id) };
}
function codeseveralcards(password, number, types = [], rarities = [], options = {}) {
  return { password, kind: "several", number, types, rarities, options };
}