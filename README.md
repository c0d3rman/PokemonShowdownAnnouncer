# Pokémon Showdown Announcer

Hear the English Pokémon Stadium 2 announcer call battles on [Pokémon Showdown](https://play.pokemonshowdown.com/). The extension works with the classic client and its beta, including replays played inside the client. It runs only on `play.pokemonshowdown.com`.

## Sound controls

- Open the extension’s toolbar icon or **Extension options** to adjust voice volume, preview a line, reset the defaults or turn off **Lower music during commentary**.
- In Showdown, open **Sound** and use the **Announcer** slider under Music. All three controls share the same setting, saved locally in Chrome.
- Set the voice to **0%** for music and effects alone. Showdown’s **Mute sounds** or **Mute all** silences battle commentary immediately. Unmuting keeps your chosen level.
- The default is **55%**. Recordings are levelled individually. Music fades down during speech and back up afterwards. The extension leaves Showdown’s saved volume and sound effects alone.

Chrome may require a click on Showdown before it allows sound. If both this extension and Guzztool 1.3 are enabled, the first announcer to load handles playback. This is normally the standalone extension. Disable one copy if you want the other’s settings to take effect.

## Install from a checkout or ZIP

1. Extract the release ZIP or use the repository root directly. Choose the directory that contains `manifest.json`.
2. In Chrome, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select that directory.
3. Refresh open Showdown tabs. When updating an unpacked copy, click **Reload** on the extension first.

The source checkout plays the original WAVs without a build. The release ZIP contains only the extension and its assigned recordings, encoded as Opus. Neither needs a ROM or an external audio server. Only volume and music ducking are stored. Battle data stays in the tab.

## Commentary

The [catalog](docs/coverage.md) assigns 1,004 recordings, including all 251 species names and 208 move names available in the source audio. Modern Pokémon and moves without name recordings still get situational calls.

The announcer follows the action as Showdown animates it. It handles knockouts, misses, switches, field conditions, items, status, team counts and other [battle situations](docs/selection.md). A short queue drops stale calls and leaves room for important results. Catch-up, seeking, hidden tabs and paused rooms are silent.

The [Stadium 2 research](docs/game-logic.md) explains which rules could be verified against the US game and where Showdown requires approximations. See the [audit](docs/audit.md) for defect fixes, sound measurements and test scope.

## Development

Use Node 22 or newer and Python 3.10 or newer. No npm packages are required for unit tests. Packaging and loudness measurements require FFmpeg with libopus.

```sh
npm test
python3 generateAssetMap.py --check
npm run build
```

The package is written to `dist/PokemonShowdownAnnouncer-<version>.zip`. After changing recordings or bank assignments, run `python3 generateAssetMap.py` and `python3 tools/build.py --levels` before testing and packaging.

For the optional online integration test, install the pinned Playwright development dependency and its browser. The test uses a fresh, muted profile and local simulated battles on the deployed clients.

```sh
npm ci
npx playwright-core install chromium --no-shell
npm run smoke
# Or point it at an extracted release
npm run smoke -- /path/to/extracted-extension
```
