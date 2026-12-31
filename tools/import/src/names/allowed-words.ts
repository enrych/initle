// Common words that still count as one name's spelling, by the owner's call: "queen" names nothing else in a game, and
// players mean the band. Without a line here, a word among the most frequent counts only for its own article (Sun).
// Data, not code: add a line and build again.
import type { SpellingOfName } from "./denied-spellings";

export const ALLOWED_WORDS: readonly SpellingOfName[] = [
  { wikidataId: 15862, spelling: "Queen" },
  { wikidataId: 312, spelling: "Apple" },
  // The 40 best-known names the December 2026 build left without their word, but those whose word is only an alias.
  { wikidataId: 7542, spelling: "Prince" }, // Prince
  { wikidataId: 160009, spelling: "Pink" }, // Pink (singer)
  { wikidataId: 23558, spelling: "House" }, // House (TV series)
  { wikidataId: 23567, spelling: "Lost" }, // Lost (TV series)
  { wikidataId: 370185, spelling: "Suits" }, // Suits (American TV series)
  { wikidataId: 207375, spelling: "ER" }, // ER (TV series)
  { wikidataId: 28443710, spelling: "Dark" }, // Dark (TV series)
  { wikidataId: 190908, spelling: "Seven" }, // Seven (1995 film)
  { wikidataId: 1990792, spelling: "Alien" }, // Alien (franchise)
  { wikidataId: 1990792, spelling: "Aliens" }, // Alien (franchise)
  { wikidataId: 103569, spelling: "Alien" }, // Alien (film)
  { wikidataId: 20382729, spelling: "Arrival" }, // Arrival (film)
  { wikidataId: 186587, spelling: "Troy" }, // Troy (film)
  { wikidataId: 203871, spelling: "Rush" }, // Rush (band)
  { wikidataId: 464749, spelling: "Journey" }, // Journey (band)
  { wikidataId: 42198, spelling: "Heat" }, // Heat (1995 film)
  { wikidataId: 126126253, spelling: "Paradise" }, // Paradise (2025 TV series)
  { wikidataId: 133448995, spelling: "Shelter" }, // Shelter (2026 film)
  { wikidataId: 107122133, spelling: "Ghosts" }, // Ghosts (American TV series)
  { wikidataId: 3404003, spelling: "Prisoners" }, // Prisoners (2013 film)
  { wikidataId: 56281007, spelling: "Foundation" }, // Foundation (TV series)
  { wikidataId: 65047096, spelling: "Industry" }, // Industry (TV series)
  { wikidataId: 113470320, spelling: "Fall" }, // Fall (2022 film)
  { wikidataId: 117429496, spelling: "Hope" }, // Hope (2026 film)
  { wikidataId: 132456673, spelling: "Goat" }, // Goat (2026 film)
  { wikidataId: 112168983, spelling: "Beef" }, // Beef (TV series)
  { wikidataId: 126487478, spelling: "Weapons" }, // Weapons (2025 film)
  { wikidataId: 127698549, spelling: "Pressure" }, // Pressure (2026 film)
  { wikidataId: 131178539, spelling: "King" }, // King (2026 film)
  { wikidataId: 107072432, spelling: "From" }, // From (TV series)
  { wikidataId: 114834007, spelling: "Speed" }, // IShowSpeed
  { wikidataId: 115947372, spelling: "Animal" }, // Animal (2023 Indian film)
  { wikidataId: 120758667, spelling: "Anniversary" }, // Anniversary (2025 film)
  { wikidataId: 116547790, spelling: "Superman" }, // Superman (2025 film)
  { wikidataId: 44578, spelling: "Titanic" }, // Titanic (1997 film)
];
