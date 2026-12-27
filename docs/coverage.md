# Recording coverage

The extension assigns 1,004 of the 1,070 distinct English Stadium 2 recordings in this checkout. Counts describe the catalog. Whether a line plays depends on the battle events, competing cues and playback timing.

| Recording type | Bundled | Indexed in 0.0.1 | Indexed now |
| --- | ---: | ---: | ---: |
| Pokémon names | 251 | 251 | 251 |
| Move names | 208 | 208 | 208 |
| Battle commentary | 542 | 163 | 537 |
| Introductions | 69 | 5 | 8 |
| Total | 1,070 | 627 | 1,004 |

A SHA-256 comparison found that every curated WAV under `assets/` also exists in `assets_raw/`. The new map uses 624 of those curated paths and 380 previously unassigned recordings directly from the raw folders. The source audio is unchanged.

The old map overstated coverage. The code at `69d724f` referenced 30 of the 46 commentary and introduction groups, giving it at most 596 clips including every name. It also skipped zero HP when checking for knockouts and subtracted HP in the wrong direction. That made entire reaction groups unreachable in normal battles.

## What the extra lines cover

- Opening moves, counters, repeated misses, defensive moves and a distinction between an OHKO move and an ordinary attack that knocked a Pokémon out from full HP.
- New and returning Pokémon, forced and simultaneous switches, entry hazards, conditions on arrival and the last Pokémon on a team.
- Status, stat changes, weather, held items, trapping, screens, recovery, Perish Song, Destiny Bond and other specific effects.
- Battle situations such as remaining team counts, uneven HP, both sides missing and the closing turns.

The [bank assignments](../tools/announcer-banks.txt) use the hexadecimal number in each commentary filename. To check a line, search that file for its cue, then look up the resulting paths in [the generated index](../assets/assetMap.json). The assignments draw on local transcription, listening checks and the [game's selection logic and candidate tables](game-logic.md). Some game pools are split so a line cannot claim a single-hit knockout after several hits, or grouped so that one Showdown event can use several variants. The extension also assigns appropriate unused recordings such as the quiet-turn commentary in banks `457` through `45B`.

Move and species names use Showdown IDs. The three raw move names with older spelling map to Feint Attack, High Jump Kick and Vise Grip. The available name recordings cover the first 251 species and 208 moves. Later moves and species can still receive situational commentary.

## Deliberate omissions

Showdown can identify a tournament battle without specifying its round or a championship win. Five bank lines (`3EB`–`3EE`, `43F`) require a final, stage clear or campaign outcome. The 61 excluded introductions refer to particular opponents, cups, rounds or other modes that cannot reliably be inferred. The previous generic pool could announce a final in an ordinary match.

The eight selected introductions include three generic openings, a tournament introduction, two Little Cup recordings, Custom Game and Poké Cup rules for Gen 2 NC 2000. The two Little Cup variants are the short rules call and the longer introductory commentary.

## Updating the catalog

Edit [the bank list](../tools/announcer-banks.txt) for commentary or [the generator](../generateAssetMap.py) for introductions. Add the corresponding protocol rule in [commentary.js](../commentary.js) and exercise it with an event sequence. Run these commands from the checkout root. The level measurement step needs FFmpeg and can be skipped when only regrouping existing clips.

```sh
python3 generateAssetMap.py
python3 tools/build.py --levels
python3 tools/build.py --levels
python3 generateAssetMap.py --check
node --test tests/catalog.test.js
```

The generator rejects missing, duplicated or unaccounted-for bank numbers. The tests check path safety, filename uniqueness, loudness coverage, counts, event selection for every name and several easy-to-confuse damage pools.
