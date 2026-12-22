/**
 * Exact 4-byte aligned ZIP builder for Android APKs.
 * Equivalent to creating a ZIP archive and running `zipalign -p 4`,
 * ensuring `resources.arsc` and `res/*.png` are stored uncompressed on 4-byte boundaries.
 */

import zlib from 'node:zlib';

export interface ZipEntryInput {
  name: string;
  data: Buffer;
  store?: boolean; // uncompressed (required for resources.arsc & PNGs)
  align?: number; // e.g. 4 for Android R+ resources.arsc alignment
}

export interface ZipEntryMeta {
  name: string;
  method: 'STORE' | 'DEFLATE';
  uncompressedSize: number;
  compressedSize: number;
  crc32: string;
  aligned4: boolean;
  dataOffset: number;
}

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildAlignedZip(entries: ZipEntryInput[]): {
  buffer: Buffer;
  centralDirOffset: number;
  eocdOffset: number;
  manifest: ZipEntryMeta[];
} {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  const manifest: ZipEntryMeta[] = [];

  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const shouldStore = Boolean(entry.store);
    const compressedData = shouldStore
      ? entry.data
      : zlib.deflateRawSync(entry.data, { level: 6 });

    const method = shouldStore ? 0 : 8;
    const align = shouldStore ? entry.align ?? 4 : 1;

    // Calculate extra field padding so local file data starts aligned
    let extraBuf = Buffer.alloc(0);
    if (align > 1) {
      const baseDataOffset = offset + 30 + nameBuf.length;
      const rem = baseDataOffset % align;
      if (rem !== 0) {
        const padLen = align - rem;
        extraBuf = Buffer.alloc(padLen);
      }
    }

    const dataOffset = offset + 30 + nameBuf.length + extraBuf.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0); // local file header sig
    localHeader.writeUInt16LE(20, 4); // version needed
    localHeader.writeUInt16LE(0x0800, 6); // UTF-8 flag
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(0x0000, 10); // mod time
    localHeader.writeUInt16LE(0x5421, 12); // mod date (deterministic)
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedData.length, 18);
    localHeader.writeUInt32LE(entry.data.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(extraBuf.length, 28);

    localParts.push(localHeader, nameBuf, extraBuf, compressedData);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0); // central dir sig
    centralHeader.writeUInt16LE(20, 4); // version made by
    centralHeader.writeUInt16LE(20, 6); // version needed
    centralHeader.writeUInt16LE(0x0800, 8); // UTF-8 flag
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(0x0000, 12);
    centralHeader.writeUInt16LE(0x5421, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedData.length, 20);
    centralHeader.writeUInt32LE(entry.data.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra length in CD
    centralHeader.writeUInt16LE(0, 32); // comment length
    centralHeader.writeUInt16LE(0, 34); // disk number
    centralHeader.writeUInt16LE(0, 36); // internal attrs
    centralHeader.writeUInt32LE(0, 38); // external attrs
    centralHeader.writeUInt32LE(offset, 42); // relative offset of local header

    centralParts.push(centralHeader, nameBuf);

    manifest.push({
      name: entry.name,
      method: shouldStore ? 'STORE' : 'DEFLATE',
      uncompressedSize: entry.data.length,
      compressedSize: compressedData.length,
      crc32: crc.toString(16).padStart(8, '0'),
      aligned4: dataOffset % 4 === 0,
      dataOffset,
    });

    offset = dataOffset + compressedData.length;
  }

  const centralDirOffset = offset;
  const centralDirBuf = Buffer.concat(centralParts);
  const eocdOffset = centralDirOffset + centralDirBuf.length;

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirBuf.length, 12);
  eocd.writeUInt32LE(centralDirOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return {
    buffer: Buffer.concat([...localParts, centralDirBuf, eocd]),
    centralDirOffset,
    eocdOffset,
    manifest,
  };
}
