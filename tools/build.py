#!/usr/bin/env python3
"""Package just the runtime and assigned recordings, or remeasure the source WAVs."""

import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[1]
LEVELS = ROOT / 'assets/levels.json'


def serialize(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + '\n'


def measure(source):
    result = subprocess.run([
        'ffmpeg', '-nostdin', '-nostats', '-hide_banner', '-i', ROOT / source,
        '-af', 'ebur128=framelog=verbose', '-f', 'null', '-',
    ], capture_output=True, check=True)
    level = re.search(rb'\sI:\s+(-?[0-9.]+) LUFS', result.stderr)
    if not level or float(level[1]) <= -70:
        raise ValueError(f'Unable to measure {source}')
    return Path(source).name, float(level[1])


def encode(source):
    # The original samples are mono voice lines stored in stereo WAVs.
    result = subprocess.run([
        'ffmpeg', '-nostdin', '-loglevel', 'error', '-i', ROOT / source,
        '-map_metadata', '-1', '-ac', '1', '-c:a', 'libopus', '-b:a', '64k',
        '-f', 'ogg', '-',
    ], stdout=subprocess.PIPE, check=True)
    return result.stdout


def build(index, paths, workers):
    levels = json.loads(LEVELS.read_text(encoding='utf-8'))
    if set(levels) != {Path(path).name for path in paths}:
        raise ValueError('Level data is stale. Run tools/build.py --levels')
    manifest = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))
    manifest['web_accessible_resources'][0]['resources'] = [
        'assets/audio/*.ogg', 'assets/assetMap.json', 'assets/levels.json',
    ]
    files = {'settings.html', 'settings.css', 'options.js', *manifest['icons'].values()}
    for script in manifest['content_scripts']:
        files.update(script['js'])
    names = {path: 'assets/audio/' + Path(path).stem + '.ogg' for path in paths}
    packed = {key: [names[p] for p in group] for key, group in index.items()}
    gains = {Path(names[p]).name: levels[Path(p).name] for p in paths}
    output = ROOT / 'dist' / f'PokemonShowdownAnnouncer-{manifest["version"]}.zip'
    output.parent.mkdir(exist_ok=True)
    tmp = output.with_suffix('.tmp')
    with ZipFile(tmp, 'w', compression=ZIP_DEFLATED) as archive:
        archive.writestr('manifest.json', serialize(manifest))
        archive.writestr('assets/assetMap.json', serialize(packed))
        archive.writestr('assets/levels.json', serialize(gains))
        for name in sorted(files):
            archive.write(ROOT / name, name)
        for path, data in zip(paths, workers.map(encode, paths)):
            archive.writestr(names[path], data)
    tmp.replace(output)
    print(f'{output} ({len(paths)} clips, {output.stat().st_size / 1024**2:.1f} MiB)')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--levels', action='store_true', help='regenerate levels.json instead of packaging')
    args = parser.parse_args()
    subprocess.run(['python3', ROOT / 'generateAssetMap.py', '--check'], check=True)
    index = json.loads((ROOT / 'assets/assetMap.json').read_text(encoding='utf-8'))
    paths = sorted({p for group in index.values() for p in group})
    if len({Path(p).name for p in paths}) != len(paths):
        raise ValueError('Recording filenames must be unique')
    with ThreadPoolExecutor(max_workers=4) as workers:
        if args.levels:
            levels = dict(workers.map(measure, paths))
            LEVELS.write_text(serialize(levels), encoding='utf-8')
        else:
            build(index, paths, workers)


if __name__ == '__main__':
    main()
