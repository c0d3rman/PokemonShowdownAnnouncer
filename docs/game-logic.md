# How Stadium 2 chooses commentary

[Team Hippodrome's US Stadium 2 decompilation](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c) contains the announcer's selection logic. Its [coverage report](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/COVERAGE.md) lists C implementations for all 10,532 US functions in the project's baseline. The recording pools live in separate data tables. I checked those tables and the compiled references against a local US game dump.

All 627 WAVs in the original `assets/` have byte-identical counterparts in the 1,070 Stadium 2 WAVs in `assets_raw/`. The [earlier investigation](https://github.com/pret/pokestadium/issues/87#issuecomment-5690858463) identified a 20-line history in the first Stadium. The sequel uses **24**. Battle Revolution has a [separate Wii decompilation](https://github.com/pbr-ret/pbr-decomp/blob/e2ec4741d15499d017f398abfc3db8d9cdb4686f/docs/game-map.md#L11) that identifies the announcer's general code region. None of this extension's recordings require its logic.

## Matching game commands to the recordings

[Audio delivery](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/28D40.c#L16-L43) separates two voice banks. I compared the command ranges with the [Diaulos subtitle index](https://github.com/team-hippodrome/diaulos/blob/798c9968d20a760ac1c5618eae4c8218c1b745f0/translation/port.csv) and the local filenames. For commentary, all 542 IDs coincide, including the gaps in the numbering.

| Recording | US sound command | Files |
| --- | --- | ---: |
| Numbered commentary | `0x2000 + BANK - 0x344`, hexadecimal BANK suffix | 542 |
| Move name | `0x3000 + move number - 1`, with 43 gaps | 208 |
| Battle introduction | `0x30FB` through `0x313F` | 69 |
| Species | `0x3140 + National Dex number - 1` | 251 |

For example, BANK `344` is the first possible opening move call and `56A` is the timeout ending. Skipping missing files when numbering clips would shift subsequent IDs.

## What the game does

* [Battle text dispatch](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/fragments/battle_engine/fragment79_3A4250.c#L997-L1032) handles send-outs, recalls and faints separately. Other effects are grouped by text block before choosing a reaction. The [playback queue](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L3354-L3448) has ten slots including delays and waits for speech to finish. New events can clear pending speech.
* [Variant selection](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L321-L387) swaps the first index with a random one three times per candidate, then takes the first ID outside the 24-entry history. When all candidates are recent, the second loop reuses the least recent one. Fixed commands bypass the selector.
* [Move predictions](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L3117-L3353) combine an [estimated damage value](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L75-L310) with a shared move-use bitmap. Some first uses and predicted KOs trigger the move name. The general prediction tiers change at 41% and 91% of max HP. A repeated lethal move estimated above 130% of the last opponent's current HP can lead to a finisher call. These thresholds apply **before impact**.
* [Actual impact](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L2954-L3081) uses HP lost divided by max HP, rounded down with a minimum of 1% for positive damage. A survivor below 5% can get an extra reaction unless it used Endure. [Battle text flags](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/fragments/battle_engine/fragment79_393CA0.c#L100-L148) select [additional branches](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L2674-L2785). Selected examples follow, using hexadecimal BANK numbers.

| Hit on a surviving target | Damage | Candidate recordings |
| --- | --- | --- |
| Ordinary | 1–30%, 31–70%, 71%+ | `399–39D`, `394–398`, `38D–393` respectively |
| Critical | 31%+ | `37B–380` |
| Super effective | Below 31%, then 31%+ | `3A9–3AB`, then `382–388` |
| Critical and super effective | 30%+ | `39E–3A0` on turn one, `379–37A` against a fresh switch-in, otherwise `373–378` |
| Resisted | 30–70%, then 71%+ | `389–38C`, then `3AC–3B1` |

* [Send-outs and faints](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L1436-L1669) track first appearances by roster slot, then use return lines on later visits. Special remarks consider a last survivor, status, HP below 20% and a level advantage above 20%. Faints distinguish special causes, first-turn KOs, last Pokémon, full-health KOs and a stay of at least 13 counts. The [OHKO move message](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L1870-L1873) gets its own pool, `3B2–3B4`. An ordinary attack taking a healthy target to zero has a different pool, `410–413`.
* [Between turns](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/src/290C0.c#L619-L932) the game can call the score after a faint, comment on both sides being low or fresh, mention the weather, or fall back to crowd chatter. The three clock updates each fire at most once, when the fraction of **total battle time elapsed** is strictly inside 10–30%, 50–55% or 85–98%. Showdown's inactivity timer measures a different thing.

## Where the browser differs

[Commentary](../commentary.js) works from observed Showdown events. It cannot reliably see hidden stats, exact opposing HP, team slots or future actions. It groups visible results and prioritizes a single reaction for a spread or multi-hit action. The [player](../player.js) keeps a short expiring queue, samples fresh variants directly and records lines when playback starts. This keeps speech near the animation at browser speeds. Move naming, timing, format-specific rules and outcomes for newer mechanics are approximations.

The US code references **528 out of 542** commentary recordings through the calls checked here. It uses 151 distinct fixed IDs and 383 IDs across 145 candidate pools, with six IDs in both sets. Fourteen more clips have no reference through those calls. They include lines for quiet turns, stat changes and recovery (`381`, `3C8`, `3E3`, `448–449`, `452–453`, `457–45B`, `4C2`, `4D5`). The [extension's assignments](../tools/announcer-banks.txt) give those clips situations where they fit. The [coverage notes](coverage.md) explain omissions. A static reference alone does not establish that a player could reach every branch.

## Reproduce the comparison

This optional check is independent of building or running the extension. It needs Python 3 and a local copy of the pinned C file. With a US big-endian game dump it also decodes the candidate lists and compares the frequency of each reference in the C file with the corresponding MIPS argument loads.

```sh
gh api -H 'Accept: application/vnd.github.raw+json' \
  'repos/team-hippodrome/pokestadiumgs/contents/src/290C0.c?ref=5815e537da2b1f15b3c8266b4efe52b5f4490351' \
  > /tmp/290C0.c
python3 tools/game-logic/inspect_pools.py /tmp/290C0.c --rom /path/to/stadium2-us.z64
```

Omit `--rom` to list fixed commands and unresolved pool symbols. Each output row gives the source line, command or pool address, and corresponding BANK numbers with the current extension cue names. A dash indicates an unassigned recording. The tool reads local files only.

The [US segment map](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/yamls/us/rom.yaml#L14-L20) and [symbols](https://github.com/team-hippodrome/pokestadiumgs/blob/5815e537da2b1f15b3c8266b4efe52b5f4490351/linker_scripts/us/symbol_addrs_code.txt) locate the code and each big-endian candidate table. The local check matched all 237 pooled and 174 fixed references. It excludes computed names, the intro table and queue control commands. It does not simulate the game or check its random sequence.
