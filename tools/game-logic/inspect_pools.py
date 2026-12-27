"""Index literal and pooled commentary calls in Stadium 2's US decompilation.

See docs/game-logic.md. Uses only local files and does not extract audio.
"""

import argparse
from collections import Counter
import hashlib
from pathlib import Path
import re
import struct


US_MD5 = "1561c75d11cedf356a8ddb1a4a5f9d5d"
BANKS = Path(__file__).resolve().parents[1] / "announcer-banks.txt"
# These are the call forms in Team Hippodrome's 5815e537. Exclude computed
# commands such as move/species names and the queue's control words.
CALL = re.compile(
    r"Audio_QueueCommand\((0x[0-9A-F]+|[0-9]+)\)"
    r"|Announcer_QueueLineAvoidingRecent\(D_([0-9A-F]{8})\)"
)


def read_cues():
    cues = {}
    for line in BANKS.read_text(encoding="utf-8").splitlines():
        fields = line.partition("#")[0].split()
        for token in fields[1:]:
            first, _, last = token.partition("-")
            for bank in range(int(first, 16), int(last or first, 16) + 1):
                cues[bank] = fields[0]
    return cues


def read_pool(rom, address):
    # US .text segment begins at file offset 0x1000, virtual address 0x80000400.
    # The candidate tables end before D_8009210C (scaled damage ratios).
    offset = 0x1000 + address - 0x80000400
    if not 0x80091BA0 <= address <= 0x80092100:
        raise ValueError(f"Unexpected pool address D_{address:08X}")
    count = struct.unpack_from(">H", rom, offset)[0] & 0xFF
    if not count or address + 2 * (count + 1) > 0x8009210C:
        raise ValueError(f"Invalid pool length at D_{address:08X}")
    return struct.unpack_from(f">{count}H", rom, offset + 2)


def check_calls(rom, rows):
    # Cross-check the annotated C against actual MIPS argument loads in the US
    # build from Announcer_CommentOnSituation up to Announcer_SetSelectedMove.
    # Some loads precede the call, others are in its delay slot.
    loads = Counter()
    for word, in struct.iter_unpack(">I", rom[0x29ACC:0x32444]):
        op, value = word >> 16, word & 0xFFFF
        if op == 0x2484 and 0x1BA0 <= value <= 0x2100:  # addiu a0, a0, pool offset
            loads[f"D_8009{value:04X}"] += 1
        if op == 0x2404 and 0x2000 <= value <= 0x2226:  # addiu a0, zero, line ID
            loads[f"0x{value:04X}"] += 1
    if loads != Counter(symbol for _, symbol, _ in rows):
        raise ValueError("C call counts differ from the US build, check the source revision")


def describe(command, cues):
    if 0x2000 <= command <= 0x2226:
        bank = 0x344 + command - 0x2000
        return f"{bank:03X}/{cues.get(bank, '-')}"
    return f"0x{command:04X}"


def index(source, rom=None):
    cues = read_cues()
    for line, text in enumerate(source.splitlines(), start=1):
        for literal, symbol in CALL.findall(text):
            if literal:
                command = int(literal, 0)
                if 0x2000 <= command <= 0x2226:
                    yield line, f"0x{command:04X}", describe(command, cues)
            else:
                ids = read_pool(rom, int(symbol, 16)) if rom else ()
                yield line, f"D_{symbol}", " ".join(describe(c, cues) for c in ids)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="path to pokestadiumgs/src/290C0.c")
    parser.add_argument("--rom", type=Path, help="optional US Stadium 2 .z64 dump")
    args = parser.parse_args()
    try:
        source = args.source.read_text(encoding="utf-8")
        if "Announcer_CommentOnTurnResult(" not in source:
            parser.error("expected Team Hippodrome's src/290C0.c")
        rom = None
        if args.rom:
            rom = args.rom.read_bytes()
            if hashlib.md5(rom).hexdigest() != US_MD5:
                parser.error("expected the unmodified US Stadium 2 big-endian .z64 dump")
        rows = list(index(source, rom))
        if rom:
            check_calls(rom, rows)
        print("line\tcommand_or_pool\tBANK/cue")
        for row in rows:
            print(*row, sep="\t")
    except (OSError, ValueError, struct.error) as err:
        parser.error(str(err))


if __name__ == "__main__":
    main()
