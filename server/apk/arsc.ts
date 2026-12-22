/**
 * Pure TypeScript Android Resource Table (resources.arsc) encoder.
 * Emits:
 *   0x7f010000 -> @string/app_name
 *   0x7f020000 -> @mipmap/ic_launcher (mdpi / hdpi / xhdpi / xxhdpi / xxxhdpi)
 */

const RES_STRING_POOL_TYPE = 0x0001;
const RES_TABLE_TYPE = 0x0002;
const RES_TABLE_PACKAGE_TYPE = 0x0200;
const RES_TABLE_TYPE_TYPE = 0x0201;
const RES_TABLE_TYPE_SPEC_TYPE = 0x0202;

const UTF8_FLAG = 1 << 8;
const TYPE_STRING = 0x03;

export const APP_NAME_RES_ID = 0x7f010000;
export const APP_ICON_RES_ID = 0x7f020000;

export interface DensityIconPath {
  density: number; // 160, 240, 320, 480, 640
  zipPath: string; // e.g. res/mipmap-xxxhdpi-v4/ic_launcher.png
}

function encodeUtf8PoolString(str: string): Buffer {
  const utf8Bytes = Buffer.from(str, 'utf8');
  const charLen = str.length;
  const lenPrefix: number[] = [];

  if (charLen > 0x7f) {
    lenPrefix.push(((charLen >> 8) & 0x7f) | 0x80, charLen & 0xff);
  } else {
    lenPrefix.push(charLen);
  }

  if (utf8Bytes.length > 0x7f) {
    lenPrefix.push(((utf8Bytes.length >> 8) & 0x7f) | 0x80, utf8Bytes.length & 0xff);
  } else {
    lenPrefix.push(utf8Bytes.length);
  }

  return Buffer.concat([Buffer.from(lenPrefix), utf8Bytes, Buffer.from([0])]);
}

function encodeUtf16PoolString(str: string): Buffer {
  const buf = Buffer.alloc(2 + str.length * 2 + 2);
  buf.writeUInt16LE(str.length, 0);
  buf.write(str, 2, 'utf16le');
  buf.writeUInt16LE(0, 2 + str.length * 2);
  return buf;
}

function buildStringPool(strings: string[], utf8: boolean): Buffer {
  const encoded = strings.map(utf8 ? encodeUtf8PoolString : encodeUtf16PoolString);
  const offsets: number[] = [];
  let dataSize = 0;
  for (const item of encoded) {
    offsets.push(dataSize);
    dataSize += item.length;
  }
  const padding = (4 - (dataSize % 4)) % 4;
  const headerSize = 28;
  const stringsStart = headerSize + strings.length * 4;
  const chunkSize = stringsStart + dataSize + padding;

  const buf = Buffer.alloc(chunkSize);
  buf.writeUInt16LE(RES_STRING_POOL_TYPE, 0);
  buf.writeUInt16LE(headerSize, 2);
  buf.writeUInt32LE(chunkSize, 4);
  buf.writeUInt32LE(strings.length, 8);
  buf.writeUInt32LE(0, 12);
  buf.writeUInt32LE(utf8 ? UTF8_FLAG : 0, 16);
  buf.writeUInt32LE(stringsStart, 20);
  buf.writeUInt32LE(0, 24);

  for (let i = 0; i < offsets.length; i++) {
    buf.writeUInt32LE(offsets[i], headerSize + i * 4);
  }

  let cursor = stringsStart;
  for (const item of encoded) {
    item.copy(buf, cursor);
    cursor += item.length;
  }
  return buf;
}

function buildTypeSpec(typeId: number, flags: number[]): Buffer {
  const headerSize = 16;
  const chunkSize = headerSize + flags.length * 4;
  const buf = Buffer.alloc(chunkSize);
  buf.writeUInt16LE(RES_TABLE_TYPE_SPEC_TYPE, 0);
  buf.writeUInt16LE(headerSize, 2);
  buf.writeUInt32LE(chunkSize, 4);
  buf.writeUInt8(typeId, 8);
  buf.writeUInt8(0, 9);
  buf.writeUInt16LE(0, 10);
  buf.writeUInt32LE(flags.length, 12);
  for (let i = 0; i < flags.length; i++) {
    buf.writeUInt32LE(flags[i] >>> 0, headerSize + i * 4);
  }
  return buf;
}

function buildTypeChunk(
  typeId: number,
  density: number,
  keyIndex: number,
  globalStringIndex: number,
): Buffer {
  const configSize = 64;
  const headerSize = 20 + configSize; // 84 bytes
  const entryCount = 1;
  const entriesStart = headerSize + entryCount * 4; // 88 bytes
  const entryBytes = 16; // ResTable_entry (8) + Res_value (8)
  const chunkSize = entriesStart + entryBytes;

  const buf = Buffer.alloc(chunkSize);
  buf.writeUInt16LE(RES_TABLE_TYPE_TYPE, 0);
  buf.writeUInt16LE(headerSize, 2);
  buf.writeUInt32LE(chunkSize, 4);
  buf.writeUInt8(typeId, 8);
  buf.writeUInt8(0, 9); // flags
  buf.writeUInt16LE(0, 10); // reserved
  buf.writeUInt32LE(entryCount, 12);
  buf.writeUInt32LE(entriesStart, 16);

  // ResTable_config (64 bytes starting at offset 20)
  buf.writeUInt32LE(configSize, 20); // config.size
  // density is uint16LE at offset 14 within ResTable_config
  buf.writeUInt16LE(density, 20 + 14);

  // Entry offset table
  buf.writeUInt32LE(0, headerSize);

  // Entry 0: ResTable_entry
  buf.writeUInt16LE(8, entriesStart); // entry.size
  buf.writeUInt16LE(0, entriesStart + 2); // entry.flags
  buf.writeUInt32LE(keyIndex, entriesStart + 4); // key.index

  // Res_value
  buf.writeUInt16LE(8, entriesStart + 8); // value.size
  buf.writeUInt8(0, entriesStart + 10); // res0
  buf.writeUInt8(TYPE_STRING, entriesStart + 11); // dataType
  buf.writeUInt32LE(globalStringIndex, entriesStart + 12); // data

  return buf;
}

export function buildResourcesArsc(
  packageName: string,
  appName: string,
  iconPaths: DensityIconPath[],
): Buffer {
  const globalStrings = [appName, ...iconPaths.map((p) => p.zipPath)];
  const globalPool = buildStringPool(globalStrings, true);

  // typeStrings (1-indexed resource types: 1 = string, 2 = mipmap)
  const typePool = buildStringPool(['string', 'mipmap'], false);
  // keyStrings (0 = app_name, 1 = ic_launcher)
  const keyPool = buildStringPool(['app_name', 'ic_launcher'], false);

  const stringTypeSpec = buildTypeSpec(1, [0]);
  const stringTypeChunk = buildTypeChunk(1, 0, 0, 0);

  // CONFIG_DENSITY = 0x0100
  const mipmapTypeSpec = buildTypeSpec(2, [0x0100]);
  const mipmapTypeChunks = iconPaths.map((icon, idx) =>
    buildTypeChunk(2, icon.density, 1, idx + 1),
  );

  const pkgBody = Buffer.concat([
    typePool,
    keyPool,
    stringTypeSpec,
    stringTypeChunk,
    mipmapTypeSpec,
    ...mipmapTypeChunks,
  ]);

  const pkgHeaderSize = 288;
  const pkgChunk = Buffer.alloc(pkgHeaderSize + pkgBody.length);
  pkgChunk.writeUInt16LE(RES_TABLE_PACKAGE_TYPE, 0);
  pkgChunk.writeUInt16LE(pkgHeaderSize, 2);
  pkgChunk.writeUInt32LE(pkgChunk.length, 4);
  pkgChunk.writeUInt32LE(0x7f, 8); // package id

  // UTF-16LE name, 128 chars = 256 bytes at offset 12
  const trimmedName = packageName.slice(0, 127);
  pkgChunk.write(trimmedName, 12, 'utf16le');

  pkgChunk.writeUInt32LE(pkgHeaderSize, 268); // typeStrings offset
  pkgChunk.writeUInt32LE(2, 272); // lastPublicType
  pkgChunk.writeUInt32LE(pkgHeaderSize + typePool.length, 276); // keyStrings offset
  pkgChunk.writeUInt32LE(2, 280); // lastPublicKey
  pkgChunk.writeUInt32LE(0, 284); // typeIdOffset

  pkgBody.copy(pkgChunk, pkgHeaderSize);

  const tableHeaderSize = 12;
  const totalSize = tableHeaderSize + globalPool.length + pkgChunk.length;
  const tableHeader = Buffer.alloc(tableHeaderSize);
  tableHeader.writeUInt16LE(RES_TABLE_TYPE, 0);
  tableHeader.writeUInt16LE(tableHeaderSize, 2);
  tableHeader.writeUInt32LE(totalSize, 4);
  tableHeader.writeUInt32LE(1, 8); // packageCount

  return Buffer.concat([tableHeader, globalPool, pkgChunk]);
}
