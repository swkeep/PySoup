#                _
#               | |
#   _____      _| | _____  ___ _ __
#  / __\ \ /\ / / |/ / _ \/ _ \ '_ \
#  \__ \\ V  V /|   <  __/  __/ |_) |
#  |___/ \_/\_/ |_|\_\___|\___| .__/
#                             | |
#                             |_|
# https://github.com/swkeep

"""Lossless transfer planning for the ESP32 file cache.

Files are cached by path while a board is connected. A small device-side
checksum validates the cache, and saves send only what changed.

Two algorithms, both lossless by construction:

* equal sizes  -> :func:`byte_ranges` writes exactly the bytes that differ.
* size changed -> :func:`block_delta` is the rsync algorithm (Tridgell).
  Fixed-size blocks of the old file are indexed by a rolling weak checksum plus
  a CRC-32; the new file is scanned with the same rolling checksum and every
  candidate is confirmed byte-for-byte before it may be copied. A match is
  therefore only ever used when the bytes are provably identical.

#Let's hope AI does its job correctly :)
"""
from __future__ import annotations

import zlib

CHECKSUM_MASK = 0xFFFFFFFF

# Unchanged runs shorter than this are folded into the surrounding edit so we
# do not pay a separate seek/write round trip for a handful of bytes.
DIFF_MERGE_GAP = 64

DELTA_BLOCK = 32           # bytes per rsync block
DELTA_BIG_BLOCK = 128      # coarser blocks once the file gets large
DELTA_BIG_SIZE = 256 * 1024
DELTA_MAX_CANDIDATES = 8   # weak-checksum collisions to test before giving up
DELTA_OP_COST = 40         # rough serial cost of one patch operation, in bytes
DELTA_MAX_SIZE = 2 * 1024 * 1024
WEAK_MASK = 0xFFFF


def content_checksum(data):
    """The rolling checksum the board computes for a stored file."""
    value = 0
    for byte in data:
        value = ((value << 5) - value + byte) & CHECKSUM_MASK
    return value


def byte_ranges(old, new):
    """Exact spans where two equal-length buffers differ, merged when close."""
    spans = []
    length = len(new)
    step = 4096
    for chunk_start in range(0, length, step):
        chunk_end = min(length, chunk_start + step)
        if old[chunk_start:chunk_end] == new[chunk_start:chunk_end]:
            continue
        index = chunk_start
        while index < chunk_end:
            if old[index] == new[index]:
                index += 1
                continue
            start = index
            while index < chunk_end and old[index] != new[index]:
                index += 1
            spans.append((start, index))
    merged = []
    for start, end in spans:
        if merged and start - merged[-1][1] <= DIFF_MERGE_GAP:
            merged[-1] = (merged[-1][0], end)
        else:
            merged.append((start, end))
    return [{"offset": start, "data": new[start:end]} for start, end in merged]


def weak_pair(window):
    """rsync's rolling weak checksum: (sum of bytes, weighted sum)."""
    total = 0
    weighted = 0
    length = len(window)
    for index, byte in enumerate(window):
        total += byte
        weighted += (length - index) * byte
    return total & WEAK_MASK, weighted & WEAK_MASK


def merge_ops(ops):
    """Join contiguous copies and neighbouring literals into fewer operations."""
    merged = []
    for op in ops:
        if merged:
            last = merged[-1]
            if op[0] == "copy" and last[0] == "copy" and last[1] + last[2] == op[1]:
                merged[-1] = ("copy", last[1], last[2] + op[2])
                continue
            if op[0] == "data" and last[0] == "data":
                merged[-1] = ("data", last[1] + op[1])
                continue
        merged.append(op)
    return merged


def block_delta(old, new, block=None):
    """rsync delta as ('copy', src, length) / ('data', bytes) operations."""
    if block is None:
        block = DELTA_BLOCK if len(new) <= DELTA_BIG_SIZE else DELTA_BIG_BLOCK
    if len(old) < block or len(new) < block:
        return [("data", new)] if new else []

    # Views keep the byte-by-byte rolling scan from allocating a new bytes
    # object for every candidate window.
    old_view = memoryview(old)
    new_view = memoryview(new)
    table = {}
    for offset in range(0, len(old) - block + 1, block):
        chunk = old_view[offset:offset + block]
        table.setdefault(weak_pair(chunk), []).append((offset, zlib.crc32(chunk)))

    ops = []
    literal = bytearray()
    pos = 0
    limit = len(new) - block
    total, weighted = weak_pair(new_view[0:block])
    while pos <= limit:
        window = new_view[pos:pos + block]
        match = None
        # Prefer a block at the same offset (keeps the patch in place) and then
        # the block that continues the previous copy (keeps repetitive files
        # from exploding into many tiny operations).
        next_src = ops[-1][1] + ops[-1][2] if ops and ops[-1][0] == "copy" else None
        for offset in (pos, next_src):
            if offset is not None and offset + block <= len(old) \
                    and old_view[offset:offset + block] == window:
                match = offset
                break
        if match is None:
            candidates = table.get((total, weighted))
            if candidates:
                strong = zlib.crc32(window)
                for offset, checksum in candidates[:DELTA_MAX_CANDIDATES]:
                    if checksum == strong and old_view[offset:offset + block] == window:
                        match = offset
                        break
        if match is None:
            literal.append(new[pos])
            if pos + block < len(new):
                out_byte = new[pos]
                in_byte = new[pos + block]
                total = (total - out_byte + in_byte) & WEAK_MASK
                weighted = (weighted - block * out_byte + total) & WEAK_MASK
            pos += 1
        else:
            if literal:
                ops.append(("data", bytes(literal)))
                literal.clear()
            ops.append(("copy", match, block))
            pos += block
            if pos <= limit:
                total, weighted = weak_pair(new_view[pos:pos + block])
    if pos < len(new):
        literal.extend(new[pos:])
    if literal:
        ops.append(("data", bytes(literal)))
    return merge_ops(ops)


def ops_layout(ops):
    """Resolve each operation's destination offset in the new file."""
    dst = 0
    for op in ops:
        if op[0] == "copy":
            yield ("copy", dst, op[1], op[2])
            dst += op[2]
        else:
            yield ("data", dst, op[1])
            dst += len(op[1])


def ops_in_place(ops):
    """True when every copy already sits at its destination, so no shift occurs."""
    return all(entry[0] == "data" or entry[1] == entry[2] for entry in ops_layout(ops))


def ops_ranges(ops):
    return [{"offset": entry[1], "data": entry[2]}
            for entry in ops_layout(ops) if entry[0] == "data"]


def diff_plan(old, new):
    """Return the smallest safe plan to turn cached `old` bytes into `new`."""
    if old is None:
        return {"mode": "full"}
    if old == new:
        return {"mode": "none"}

    if len(old) == len(new):
        # Same size: nothing shifts, so write exactly the differing bytes.
        ranges = byte_ranges(old, new)
        total = sum(len(item["data"]) for item in ranges)
        if not total:
            return {"mode": "none"}
        return {"mode": "ranges", "ranges": ranges, "truncate": None,
                "total": total, "size": len(new)}

    # Exact fast paths for the two most common length changes.
    if len(new) > len(old) and new[:len(old)] == old:
        tail = new[len(old):]
        return {"mode": "ranges", "ranges": [{"offset": len(old), "data": tail}],
                "truncate": None, "total": len(tail), "size": len(new)}
    if len(new) < len(old) and old[:len(new)] == new:
        return {"mode": "ranges", "ranges": [], "truncate": len(new),
                "total": 0, "size": len(new)}

    if len(new) > DELTA_MAX_SIZE:
        return {"mode": "full"}
    ops = block_delta(old, new)
    literal = sum(len(op[1]) for op in ops if op[0] == "data")
    if literal + DELTA_OP_COST * len(ops) >= len(new):
        return {"mode": "full"}
    if ops_in_place(ops):
        return {"mode": "ranges", "ranges": ops_ranges(ops),
                "truncate": len(new) if len(new) < len(old) else None,
                "total": literal, "size": len(new)}
    return {"mode": "patch", "ops": ops, "total": literal, "size": len(new)}
