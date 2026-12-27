#!/usr/bin/env python3
"""Build the extension's cue → playable WAV paths index from the bundled recordings."""

import argparse
import json
from pathlib import Path
import re

ROOT = Path(__file__).resolve().parent
ASSETS = ROOT / 'assets'
RAW = ROOT / 'assets_raw'
INDEX = ASSETS / 'assetMap.json'
BANKS = ROOT / 'tools' / 'announcer-banks.txt'
INTRODUCTIONS = {
    'battle_start': ['anything goes', 'battle now', 'free battle'],
    'battle_start_tournament': ['event battle'],
    'battle_start_lc': ['little cup', 'little cup rules'],
    'battle_start_custom': ['custom rules'],
    'battle_start_pokecup': ['pok‚ cup rules'],
}
# The server doesn't announce a championship final, Gym Leader Castle or Kanto clear.
EXCLUDED_BANKS = {'3EB', '3EC', '3ED', '3EE', '43F'}


def expand_range(token):
    if not re.fullmatch(r'[0-9A-F]{3}(-[0-9A-F]{3})?', token):
        raise ValueError(f'Invalid bank number or range: {token}')
    bounds = token.split('-')
    start, end = int(bounds[0], 16), int(bounds[-1], 16)
    if start > end:
        raise ValueError(f'Reversed bank range: {token}')
    return [f'{i:03X}' for i in range(start, end + 1)]


def build_index():
    index = {}

    def add(cue, paths):
        if not paths or cue in index or not re.fullmatch(r'(?:(?:pokemon|move):)?[a-z0-9_]+', cue):
            raise ValueError(f'Empty, duplicate or invalid cue: {cue}')
        index[cue] = [path.relative_to(ROOT).as_posix() for path in paths]

    for folder, kind in [('moves', 'move'), ('pokemon', 'pokemon')]:
        for path in (ASSETS / folder).glob('*.wav'):
            name = re.sub('[^a-z0-9]', '', path.stem.lower())
            add(f'{kind}:{name}', [path])

    # Keep the curated copies where they exist. Unassigned recordings play
    # directly from the original dump, without copying or renaming any audio.
    intros = {p.stem: p for p in RAW.glob('*Battle Introductions/*.wav')}
    intros.update({p.stem: p for p in (ASSETS / 'battle_start').glob('*.wav')})
    for cue, names in INTRODUCTIONS.items():
        add(cue, [intros[name] for name in names])

    recordings = {}
    for path in RAW.rglob('BANK_*.wav'):
        number = path.name.split('_')[1]
        if number in recordings:
            raise ValueError(f'Duplicate raw bank: {number}')
        recordings[number] = path
    for path in ASSETS.glob('*/BANK_*.wav'):
        number = path.name.split('_')[1]
        if recordings[number].name != path.name:
            raise ValueError(f'Unexpected curated bank name: {path}')
        recordings[number] = path

    for line in BANKS.read_text(encoding='utf-8').splitlines():
        tokens = line.partition('#')[0].split()
        if not tokens:
            continue
        cue, *ranges = tokens
        paths = []
        for token in ranges:
            for number in expand_range(token):
                if number not in recordings:
                    raise ValueError(f'{cue} references a missing or already assigned bank: {number}')
                paths.append(recordings.pop(number))
        add(cue, paths)
    if set(recordings) != EXCLUDED_BANKS:
        raise ValueError(f'Unexpected set of unused banks: {sorted(recordings)}')
    return json.dumps(index, ensure_ascii=False, indent=2, sort_keys=True) + '\n'


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='fail if the committed map is stale')
    args = parser.parse_args()
    output = build_index()
    if args.check:
        if INDEX.read_text(encoding='utf-8') != output:
            parser.error('Index out of date. Run python3 generateAssetMap.py')
    else:
        INDEX.write_text(output, encoding='utf-8')
