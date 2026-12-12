#!/usr/bin/env python3
"""Generates simple crisp PNG icons (192x192, 512x512) without external dependencies."""

import struct
import zlib
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "assets"


def write_png(path: Path, width: int, height: int, pixels: bytes):
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(pixels[y * stride : (y + 1) * stride])

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(bytes(raw), 9)) + chunk(b"IEND", b"")
    path.write_bytes(png)


def point_in_poly(x: float, y: float, poly: list[tuple[float, float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def render_icon(size: int) -> bytes:
    buf = bytearray(size * size * 4)
    # Lightning bolt polygon in normalized [0..1] coordinates
    bolt = [
        (0.56, 0.14),
        (0.28, 0.54),
        (0.49, 0.54),
        (0.41, 0.87),
        (0.73, 0.44),
        (0.52, 0.44),
    ]
    r_corner = 0.22
    for y in range(size):
        ny = (y + 0.5) / size
        for x in range(size):
            nx = (x + 0.5) / size
            # Rounded square mask
            dx = max(0.0, abs(nx - 0.5) - (0.5 - r_corner))
            dy = max(0.0, abs(ny - 0.5) - (0.5 - r_corner))
            dist = (dx * dx + dy * dy) ** 0.5
            idx = (y * size + x) * 4
            if dist > r_corner:
                buf[idx : idx + 4] = b"\x00\x00\x00\x00"
                continue

            if point_in_poly(nx, ny, bolt):
                # Warm amber-gold gradient
                r = 250
                g = int(204 - 24 * ny)
                b = int(21 + 20 * (1 - ny))
                buf[idx : idx + 4] = bytes([r, g, b, 255])
            else:
                # Deep indigo-slate gradient background
                r = int(15 + 15 * ny)
                g = int(23 + 22 * (1 - nx) + 12 * ny)
                b = int(42 + 40 * (1 - ny) + 18 * nx)
                buf[idx : idx + 4] = bytes([r, g, b, 255])
    return bytes(buf)


def main():
    ASSETS.mkdir(parents=True, exist_ok=True)
    for sz in (192, 512):
        write_png(ASSETS / f"icon-{sz}.png", sz, sz, render_icon(sz))
    print("Generated icon-192.png and icon-512.png")


if __name__ == "__main__":
    main()
