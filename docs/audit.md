# Audit of 0.0.1 and verification of 1.0.0

The extension lives in this repository. The neighboring Showdown checkouts, Battle Revolution files, earlier decompilation work and Guzztool are separate projects. The audit covered the standalone extension, its catalog generator, the two bundled audio trees and the package contents. The earlier [extension revision](https://github.com/c0d3rman/PokemonShowdownAnnouncer/tree/69d724ffe2dfb9657712f970f9a4a53b20275253) is the baseline.

## Findings and changes

| Area | What went wrong | Change |
| --- | --- | --- |
| Battle timing | A 100 ms poll patched one room’s network receiver at a time. It could miss early actions, speak ahead of animations, break other handlers and retain stale IDs. | Observe accepted animation steps on the battle prototype. Keep the original receiver and return values. Key state by the battle frame in a weak map. |
| Playback controls | Seeking, background rooms and missed audio events left stale speech. The original mute hook assumed the sound engine already existed. | Stop on pause, hiding, mute, zero volume and navigation. Process historical state silently. Handle delayed loading, both mute mechanisms and disabled animations. |
| Damage and KOs | Zero HP failed a truthiness check, damage was subtracted backwards and every target used the first active slot. A move could remain unfinished at a turn boundary. | Track public HP per slot, resolve complete action batches and prioritize knockouts. Include spread, multihit, status and indirect damage cases. |
| Selection | Most non-name commentary was unassigned. Old labels treated some critical hits as Rock-type hits and some OHKO moves as generic critical hits. | Match bank numbers against the [game’s dispatch rules](game-logic.md) and recordings. Choose by event and observed state. Rotate variants using the most recent 24 pooled lines. |
| Queue | Every requested clip accumulated, even after the animation passed. A rejected play request or a bad file could stall the queue. | Coalesce simultaneous results for 45 ms. Allow two waiting calls, expire stale entries, cancel idle remarks on new actions and recover from rejection, errors and stalls. |
| Audio | The voice played at full gain with no controls. | Share a local setting across the popup, options and native menu. Apply measured per-recording gain. Only fade the playing music element and restore it after speech. |
| Integration | Undeclared globals, wildcard messages, a page-accessible injected script and an empty worker added failure points. | Use two declarative content scripts. Pass battle events and a ducking flag. Keep audio selection, URLs and storage in the isolated extension context. Remove the worker. |
| Distribution | The source tree contains hundreds of duplicate WAVs. The prior archive was over 1 GiB. | Keep original sources intact. Package one mono Opus file per assigned recording and an explicit list of runtime files. No development tools or raw audio directories ship. |

## Choosing the default

I measured integrated loudness with FFmpeg’s EBU R128 filter across all 1,070 original English recordings and all 19 MP3s listed in the [Showdown music selector](https://github.com/smogon/pokemon-showdown-client/blob/ff6bfb926cc2b8a576300ce286fad4ef7f34aa8b/play.pokemonshowdown.com/src/battle-animations.ts#L1630-L1687). The [client sound code](https://github.com/smogon/pokemon-showdown-client/blob/ff6bfb926cc2b8a576300ce286fad4ef7f34aa8b/play.pokemonshowdown.com/src/battle-sound.ts) initializes music to half amplitude. A previously saved setting can produce a different gain.

| Signal | Integrated loudness |
| --- | ---: |
| All source voice clips, minimum to maximum | −18.7 to −9.2 LUFS |
| Assigned clips at the old full gain, median | −13.7 LUFS |
| Music at source gain, median | −9.7 LUFS |
| Music at initial half amplitude, median | −15.7 LUFS |
| Voice at 55%, target | −22.6 LUFS |
| Music while ducked at the initial setting, median | −23.7 LUFS |

The player aims for −14 LUFS before the slider. Like Showdown’s classic slider, each halving subtracts 10 dB. The player caps gain at the original sample level. The default lowers the median assigned recording by about 9 dB. The player fades music to 40% of its current amplitude over 75 ms, then restores it over 550 ms. This puts typical speech about 1 dB above the lowered music. A track’s loudest passage, other sound effects, user settings and individual hearing can all change the balance.

## Verification and limits

- The automated tests cover protocol selection, catalog integrity, levels, variant history, queue bounds, silent previews, stalled audio and autoplay denial. Synthetic selection checks exercised all 712 cue IDs. Some rely on rare or constructed combinations. Selection does not guarantee playback when calls compete.
- A separate pass through 15 public replay logs included 321 turns across Gen 2 OU, Gen 9 OU, Gen 9 Random Battle, Gen 9 Doubles OU and VGC. All 15 ended with an ending cue. The logs are external test inputs and are not distributed.
- The [browser smoke test](../tests/smoke.cjs) opens a disposable profile, loads the deployed classic and beta clients, and drives controlled local rooms. It exercises the extension popup, options, native sliders, voice preview, mute, music restoration, room changes, seeking, fast playback and a beta translation redraw. It checks decoding of every indexed file. It does not enter a ladder match or change a personal browser profile.
- The client sometimes retries a protocol line after closing the message bar. The integration checks the step counter after the original handler returns. Beta translation updates can also replay the entire opening, so forced turn-zero redraws skip previously observed steps. These hooks depend on the current client’s internal API. Rerun the browser test after an upstream change.
- The extension operates on the Showdown play host. The separate replay website is outside its host permissions. No background telemetry, account data, new game dump or downloaded music is part of the release.
