"""Create synthetic, location-free FIT fixtures outside the checkout."""
import argparse
from datetime import datetime, timezone
from pathlib import Path
import struct

UINT32, UINT16, UINT8, ENUM = 0x86, 0x84, 0x02, 0x00
EPOCH = datetime(1989, 12, 31, tzinfo=timezone.utc)
START = int((datetime(2026, 12, 8, 8, 30, tzinfo=timezone.utc) - EPOCH).total_seconds())


def message(local, kind, fields):
    header = bytes((0x40 | local, 0, 0))
    return header + struct.pack("<H", kind) + bytes((len(fields),)) + b"".join(map(bytes, fields))


def crc(data):
    result = 0
    for byte in data:
        result ^= byte
        for _ in range(8):
            result = (result >> 1) ^ (0xA001 if result & 1 else 0)
    return result


def intervals():
    data = message(0, 0, [(0, 1, ENUM)]) + bytes((0, 4))
    data += message(1, 20, [
        (253, 4, UINT32), (5, 4, UINT32), (6, 2, UINT16), (3, 1, UINT8),
        (4, 1, UINT8), (2, 2, UINT16), (7, 2, UINT16), (85, 2, UINT16),
    ])
    t = distance = 0
    laps = []
    for speed, duration in [(4, 100), (2, 50), (0, 20), (4, 250), (2, 50), (4, 75)]:
        begin = t
        heart = 165 if speed == 4 else 125
        for elapsed in range(0, duration, 5):
            # 0xff is the FIT invalid value for an unsigned byte.
            hr = 255 if t == 200 else heart
            step = 1300 if speed == 4 else 1000
            data += struct.pack("<BIIHBBHHH", 1, START + t, distance * 100, speed * 1000,
                                hr, 90 if speed == 4 else 76, 3000 + t // 4, speed * 65, step)
            t += 5
            distance += speed * 5
        if speed:
            laps.append((begin, t, speed * duration, heart, duration))
    data += struct.pack("<BIIHBBHHH", 1, START + t, distance * 100, 4000, 165, 90, 3000 + t // 4, 260, 1300)
    data += message(2, 21, [(253, 4, UINT32), (0, 1, ENUM), (1, 1, ENUM)])
    for when, event_type in [(0, 0), (150, 4), (170, 0), (545, 4)]:
        data += struct.pack("<BIBB", 2, START + when, 0, event_type)
    data += message(3, 19, [
        (253, 4, UINT32), (2, 4, UINT32), (7, 4, UINT32), (8, 4, UINT32),
        (9, 4, UINT32), (15, 1, UINT8), (16, 1, UINT8), (24, 1, ENUM),
    ])
    for begin, end, meters, hr, timer in laps:
        data += struct.pack("<BIIIIIBBB", 3, START + end, START + begin, (end - begin) * 1000,
                            timer * 1000, meters * 100, hr, hr + 5, 0)
    data += message(4, 18, [
        (253, 4, UINT32), (2, 4, UINT32), (5, 1, ENUM), (7, 4, UINT32),
        (8, 4, UINT32), (9, 4, UINT32), (22, 2, UINT16),
    ])
    data += struct.pack("<BIIBIIIH", 4, START + t, START, 1, t * 1000, (t - 20) * 1000, distance * 100, 25)
    body = struct.pack("<BBHI4s", 12, 0x10, 100, len(data), b".FIT") + data
    return body + struct.pack("<H", crc(body))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    args.directory.mkdir(parents=True, exist_ok=True)
    (args.directory / "synthetic-intervals.fit").write_bytes(intervals())
