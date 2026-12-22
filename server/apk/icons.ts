/**
 * Pure TypeScript PNG launcher icon generator & resizer using pngjs.
 * Produces mdpi (48), hdpi (72), xhdpi (96), xxhdpi (144), xxxhdpi (192).
 */

import { PNG } from 'pngjs';
import type { DensityIconPath } from './arsc.js';

export interface GeneratedIconSet {
  icons: Array<{ path: string; density: number; size: number; data: Buffer }>;
  densityPaths: DensityIconPath[];
  previewDataUrl: string;
}

const DENSITIES: ReadonlyArray<{ folder: string; density: number; size: number }> = [
  { folder: 'mipmap-mdpi-v4', density: 160, size: 48 },
  { folder: 'mipmap-hdpi-v4', density: 240, size: 72 },
  { folder: 'mipmap-xhdpi-v4', density: 320, size: 96 },
  { folder: 'mipmap-xxhdpi-v4', density: 480, size: 144 },
  { folder: 'mipmap-xxxhdpi-v4', density: 640, size: 192 },
];

// Clean 5x7 uppercase bitmap glyphs for generated monogram icons
const GLYPHS: Record<string, string[]> = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01111', '10000', '10000', '10000', '10000', '10000', '01111'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01111', '10000', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '11110', '10001', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
};

export function parseHexColor(hex: string, fallback = '#15803d'): [number, number, number] {
  const cleaned = (hex || fallback).trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return [
      parseInt(cleaned.slice(0, 2), 16),
      parseInt(cleaned.slice(2, 4), 16),
      parseInt(cleaned.slice(4, 6), 16),
    ];
  }
  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16),
      parseInt(cleaned[1] + cleaned[1], 16),
      parseInt(cleaned[2] + cleaned[2], 16),
    ];
  }
  return parseHexColor(fallback);
}

export function hexToArgb(hex: string, fallback = '#0f172a'): number {
  const [r, g, b] = parseHexColor(hex, fallback);
  return ((0xff << 24) | (r << 16) | (g << 8) | b) >>> 0;
}

function resizePngBilinear(src: PNG, targetSize: number): Buffer {
  const dst = new PNG({ width: targetSize, height: targetSize });
  const xRatio = src.width / targetSize;
  const yRatio = src.height / targetSize;

  for (let y = 0; y < targetSize; y++) {
    for (let x = 0; x < targetSize; x++) {
      const gx = (x + 0.5) * xRatio - 0.5;
      const gy = (y + 0.5) * yRatio - 0.5;
      const x0 = Math.max(0, Math.min(src.width - 1, Math.floor(gx)));
      const y0 = Math.max(0, Math.min(src.height - 1, Math.floor(gy)));
      const x1 = Math.min(src.width - 1, x0 + 1);
      const y1 = Math.min(src.height - 1, y0 + 1);
      const dx = Math.max(0, Math.min(1, gx - x0));
      const dy = Math.max(0, Math.min(1, gy - y0));

      const i00 = (y0 * src.width + x0) * 4;
      const i10 = (y0 * src.width + x1) * 4;
      const i01 = (y1 * src.width + x0) * 4;
      const i11 = (y1 * src.width + x1) * 4;
      const out = (y * targetSize + x) * 4;

      for (let c = 0; c < 4; c++) {
        const top = src.data[i00 + c] * (1 - dx) + src.data[i10 + c] * dx;
        const bot = src.data[i01 + c] * (1 - dx) + src.data[i11 + c] * dx;
        dst.data[out + c] = Math.round(top * (1 - dy) + bot * dy);
      }
    }
  }
  return PNG.sync.write(dst);
}

function insideRoundedRect(x: number, y: number, size: number, radius: number): number {
  // Returns coverage 0..1 with slight anti-aliasing
  const cx = Math.min(Math.max(x, radius), size - radius);
  const cy = Math.min(Math.max(y, radius), size - radius);
  const dist = Math.hypot(x - cx, y - cy);
  if (dist <= radius - 0.7) return 1;
  if (dist >= radius + 0.7) return 0;
  return (radius + 0.7 - dist) / 1.4;
}

function renderMonogramIcon(appName: string, bgHex: string, size: number): Buffer {
  const png = new PNG({ width: size, height: size });
  const [r0, g0, b0] = parseHexColor(bgHex, '#15803d');
  // Subtle brightness check for crisp glyph contrast
  const lum = (0.299 * r0 + 0.587 * g0 + 0.114 * b0) / 255;
  const fgR = lum > 0.68 ? 15 : 255;
  const fgG = lum > 0.68 ? 23 : 255;
  const fgB = lum > 0.68 ? 42 : 255;

  const pad = size * 0.06;
  const radius = size * 0.22;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const inBox = insideRoundedRect(
        x - pad + 0.5,
        y - pad + 0.5,
        size - pad * 2,
        radius,
      );
      if (inBox <= 0) {
        png.data[idx + 3] = 0;
        continue;
      }

      // Subtle vertical gradient depth
      const grad = 1.06 - (y / size) * 0.18;
      png.data[idx] = Math.min(255, Math.max(0, Math.round(r0 * grad)));
      png.data[idx + 1] = Math.min(255, Math.max(0, Math.round(g0 * grad)));
      png.data[idx + 2] = Math.min(255, Math.max(0, Math.round(b0 * grad)));
      png.data[idx + 3] = Math.round(inBox * 255);
    }
  }

  // Draw 1 or 2 crisp initials centered
  const words = appName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  let chars = 'A';
  if (words.length >= 2) {
    chars = words[0][0] + words[1][0];
  } else if (words.length === 1) {
    chars = words[0].slice(0, 2);
  }
  const letters = chars.split('').filter((c) => GLYPHS[c]);
  if (letters.length === 0) letters.push('A');

  const glyphH = 7;
  const glyphW = 5;
  const gap = letters.length > 1 ? 1.5 : 0;
  const totalCols = letters.length * glyphW + (letters.length - 1) * gap;
  const scale = Math.max(1, (size * (letters.length > 1 ? 0.54 : 0.44)) / totalCols);
  const startX = (size - totalCols * scale) / 2;
  const startY = (size - glyphH * scale) / 2;

  letters.forEach((ch, lIdx) => {
    const grid = GLYPHS[ch];
    const ox = startX + lIdx * (glyphW + gap) * scale;
    for (let row = 0; row < glyphH; row++) {
      for (let col = 0; col < glyphW; col++) {
        if (grid[row][col] !== '1') continue;
        const x0 = Math.floor(ox + col * scale);
        const y0 = Math.floor(startY + row * scale);
        const x1 = Math.ceil(ox + (col + 1) * scale);
        const y1 = Math.ceil(startY + (row + 1) * scale);
        for (let py = Math.max(0, y0); py < Math.min(size, y1); py++) {
          for (let px = Math.max(0, x0); px < Math.min(size, x1); px++) {
            const idx = (py * size + px) * 4;
            if (png.data[idx + 3] === 0) continue;
            png.data[idx] = fgR;
            png.data[idx + 1] = fgG;
            png.data[idx + 2] = fgB;
            png.data[idx + 3] = 255;
          }
        }
      }
    }
  });

  return PNG.sync.write(png);
}

export function generateIconSet(
  appName: string,
  themeColor: string,
  customPngBuffer?: Buffer | null,
): GeneratedIconSet {
  let parsedCustom: PNG | null = null;
  if (customPngBuffer && customPngBuffer.length > 8) {
    try {
      parsedCustom = PNG.sync.read(customPngBuffer);
    } catch {
      parsedCustom = null;
    }
  }

  const icons = DENSITIES.map((d) => ({
    path: `res/${d.folder}/ic_launcher.png`,
    density: d.density,
    size: d.size,
    data: parsedCustom
      ? resizePngBilinear(parsedCustom, d.size)
      : renderMonogramIcon(appName, themeColor, d.size),
  }));

  const densityPaths: DensityIconPath[] = icons.map((ic) => ({
    density: ic.density,
    zipPath: ic.path,
  }));

  const largest = icons[icons.length - 1];
  const previewDataUrl = `data:image/png;base64,${largest.data.toString('base64')}`;

  return { icons, densityPaths, previewDataUrl };
}
