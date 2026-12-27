# From Showdown events to spoken lines

[commentary.js](../commentary.js) reads one [Showdown protocol](https://github.com/smogon/pokemon-showdown/blob/3d8b6ce765e3545403a6f0e69b916681716b59ee/sim/SIM-PROTOCOL.md) line at a time as the client animates it. Each battle has its own interpreter. It can follow a silent replay of prior turns to rebuild HP, team sizes, weather and move history. A silent team preview leaves the opening available for a live start.

## When calls compete

A move or switch can get an immediate name. For example, the first use of Thunderbolt gets its named recording. Later uses can get a generic attack or a counterattack if the user took damage that turn.

The interpreter then collects results until the next action, message spacer, upkeep, turn, battle end or end of the client queue. A mid-turn switch request can end a batch. A spread move can hit several targets, with a different outcome for each. The interpreter tracks each slot separately and picks one reaction for the action. A knockout outranks a critical hit, and both outrank a missed secondary target. The [player](../player.js) can discard a call if newer action makes it stale.

## What the observer can know

- A switch gives the visible species, nickname, level and status. Regional forms can use the base species recording. A second Pokémon with an identical nickname and species can look like a return visit.
- Damage uses the displayed HP fraction, including 48-pixel bars. Rounding can move a hit across a [Stadium threshold](game-logic.md). Weather, recoil and other indirect damage update HP separately. A full-to-zero multihit gets no single-hit claim.
- Finisher questions are reserved for attacks on the last opponent in singles below 20% displayed HP. They exclude known nonlethal moves. Showdown hides opposing stats, so the observer cannot run the game's exact damage prediction.
- Singles can get between-turn matchup commentary and exact scores if both team counts are known. Doubles and larger formats still get action and result calls.
- Showdown's [inactivity timer](https://github.com/smogon/pokemon-showdown/blob/3d8b6ce765e3545403a6f0e69b916681716b59ee/server/room-battle.ts#L314-L388) reports a player's turn allowance and sometimes their total bank. Progress calls use the largest observed total as a baseline. A public countdown can trigger the final warning. A timeout ending requires an explicit inactivity result.

## Checking changes

Run `node --test tests/commentary.test.js` for deterministic scenarios and all recorded move and species names. See the [audit](audit.md) for the public replay checks and browser test scope.
