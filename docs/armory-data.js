// Lower ranks of the same enchant line, per inventory slot: [best rank text, [enchant ids below it]].
// Every id was read from wowhead.com/forever (tooltip ?ench=<id>); the best rank exists as an enchant for that slot.
// Only the same stat line is compared. Anything not verified is left out (weapon damage, procs, oils...).
const LINES = {
  5: [ // chest
    ["All Stats +4", [847, 866, 928]],
    ["+10 Stamina", [41, 66, 242, 254, 724, 850, 908, 1507]],
    ["Intellect +10", [24, 244, 246, 843, 857, 913, 1509]]],
  8: [ // feet
    ["Stamina +7", [66, 242, 254, 724, 852]],
    ["Agility +7", [247, 849, 904]]],
  9: [ // wrist
    ["Strength +9", [248, 823, 856, 927]],
    ["Stamina +9", [41, 66, 242, 254, 724, 852, 929]],
    ["Spirit +9", [64, 243, 255, 851, 907]],
    ["Intellect +7", [246, 723, 905]],
    ["Defense +7", [924, 925, 2503]]],
  10: [ // hands
    ["Agility +15", [1887]]],
  15: [ // back
    ["Armor +70", [257, 783, 848, 884]],
    ["+5 All Resistances", [65, 903]],
    ["+15 Fire Resistance", [256, 2463]]],
  17: [ // shield
    ["Spirit +9", [851, 907]],
    ["Stamina +9", [852, 929]]],
};

// BETTER[slot][enchantId] -> text of the best rank of that line
export const BETTER = {};
for (const [slot, lines] of Object.entries(LINES)) {
  BETTER[slot] = {};
  for (const [best, ids] of lines) for (const id of ids) BETTER[slot][id] = best;
}
