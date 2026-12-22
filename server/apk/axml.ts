/**
 * Pure TypeScript Android Binary XML (AXML) encoder for AndroidManifest.xml.
 * Conforms to AOSP frameworks/base/libs/androidfw/include/androidfw/ResourceTypes.h.
 */

export interface ManifestConfig {
  packageName: string;
  versionCode: number;
  versionName: string;
  minSdkVersion: number;
  targetSdkVersion: number;
  appName: string;
  activityClass: string;
  orientation: 'unspecified' | 'portrait' | 'landscape';
  fullscreen: boolean;
  usesCleartextTraffic: boolean;
  permissions: string[];
  appNameResId: number; // e.g. 0x7f010000
  appIconResId: number; // e.g. 0x7f020000
}

const RES_NULL_TYPE = 0x0000;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_TYPE = 0x0003;
const RES_XML_START_NAMESPACE_TYPE = 0x0100;
const RES_XML_END_NAMESPACE_TYPE = 0x0101;
const RES_XML_START_ELEMENT_TYPE = 0x0102;
const RES_XML_END_ELEMENT_TYPE = 0x0103;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;

const TYPE_REFERENCE = 0x01;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const TYPE_INT_BOOLEAN = 0x12;

const ANDROID_NS = 'http://schemas.android.com/apk/res/android';
const NO_INDEX = 0xffffffff;

// Canonical AOSP android.R.attr resource IDs, MUST remain sorted ascending
// matching the order of attribute names at the front of the string pool.
const ATTR_ENTRIES: ReadonlyArray<{ name: string; resId: number }> = [
  { name: 'theme', resId: 0x01010000 },
  { name: 'label', resId: 0x01010001 },
  { name: 'icon', resId: 0x01010002 },
  { name: 'name', resId: 0x01010003 },
  { name: 'exported', resId: 0x01010010 },
  { name: 'screenOrientation', resId: 0x0101001e },
  { name: 'configChanges', resId: 0x0101001f },
  { name: 'minSdkVersion', resId: 0x0101020c },
  { name: 'versionCode', resId: 0x0101021b },
  { name: 'versionName', resId: 0x0101021c },
  { name: 'targetSdkVersion', resId: 0x01010270 },
  { name: 'allowBackup', resId: 0x01010280 },
  { name: 'hardwareAccelerated', resId: 0x010102d3 },
  { name: 'supportsRtl', resId: 0x010103af },
  { name: 'usesCleartextTraffic', resId: 0x010104ec },
  { name: 'compileSdkVersion', resId: 0x01010572 },
  { name: 'compileSdkVersionCodename', resId: 0x01010573 },
];

const ATTR_RES_MAP = new Map<string, number>(
  ATTR_ENTRIES.map((entry) => [entry.name, entry.resId]),
);

function encodeUtf16LeString(str: string): Buffer {
  const charLen = str.length;
  const buf = Buffer.alloc(2 + charLen * 2 + 2);
  buf.writeUInt16LE(charLen, 0);
  buf.write(str, 2, 'utf16le');
  buf.writeUInt16LE(0, 2 + charLen * 2);
  return buf;
}

function buildStringPool(strings: string[]): Buffer {
  const encoded = strings.map(encodeUtf16LeString);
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
  buf.writeUInt32LE(strings.length, 8); // stringCount
  buf.writeUInt32LE(0, 12); // styleCount
  buf.writeUInt32LE(0, 16); // flags (UTF-16LE)
  buf.writeUInt32LE(stringsStart, 20);
  buf.writeUInt32LE(0, 24); // stylesStart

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

function buildResourceMap(resIds: number[]): Buffer {
  const headerSize = 8;
  const chunkSize = headerSize + resIds.length * 4;
  const buf = Buffer.alloc(chunkSize);
  buf.writeUInt16LE(RES_XML_RESOURCE_MAP_TYPE, 0);
  buf.writeUInt16LE(headerSize, 2);
  buf.writeUInt32LE(chunkSize, 4);
  for (let i = 0; i < resIds.length; i++) {
    buf.writeUInt32LE(resIds[i] >>> 0, headerSize + i * 4);
  }
  return buf;
}

interface XmlAttr {
  ns: string | null;
  name: string;
  rawValue: string | null;
  dataType: number;
  data: number;
}

export function buildAndroidManifest(config: ManifestConfig): Buffer {
  const strings: string[] = [];
  const strIndex = new Map<string, number>();

  const intern = (s: string): number => {
    const existing = strIndex.get(s);
    if (existing !== undefined) return existing;
    const idx = strings.length;
    strings.push(s);
    strIndex.set(s, idx);
    return idx;
  };

  // Attribute names with resource IDs MUST come first at exact indices 0..N-1.
  for (const attr of ATTR_ENTRIES) {
    intern(attr.name);
  }

  const nsPrefixIdx = intern('android');
  const nsUriIdx = intern(ANDROID_NS);

  const chunks: Buffer[] = [];
  let lineNumber = 1;

  const pushNamespace = (isStart: boolean) => {
    const buf = Buffer.alloc(24);
    buf.writeUInt16LE(
      isStart ? RES_XML_START_NAMESPACE_TYPE : RES_XML_END_NAMESPACE_TYPE,
      0,
    );
    buf.writeUInt16LE(16, 2); // headerSize
    buf.writeUInt32LE(24, 4); // chunkSize
    buf.writeUInt32LE(lineNumber++, 8);
    buf.writeUInt32LE(NO_INDEX, 12); // comment
    buf.writeUInt32LE(nsPrefixIdx, 16);
    buf.writeUInt32LE(nsUriIdx, 20);
    chunks.push(buf);
  };

  const pushStartElement = (tagName: string, attrs: XmlAttr[]) => {
    const sortedAttrs = [...attrs].sort((a, b) => {
      const aNs = a.ns !== null ? 0 : 1;
      const bNs = b.ns !== null ? 0 : 1;
      if (aNs !== bNs) return aNs - bNs;
      if (a.ns !== null && b.ns !== null) {
        return (ATTR_RES_MAP.get(a.name) ?? 0x7fffffff) - (ATTR_RES_MAP.get(b.name) ?? 0x7fffffff);
      }
      return a.name.localeCompare(b.name);
    });

    const tagIdx = intern(tagName);
    const attrSize = 20;
    const headerSize = 16;
    const chunkSize = headerSize + 20 + sortedAttrs.length * attrSize;
    const buf = Buffer.alloc(chunkSize);
    buf.writeUInt16LE(RES_XML_START_ELEMENT_TYPE, 0);
    buf.writeUInt16LE(headerSize, 2);
    buf.writeUInt32LE(chunkSize, 4);
    buf.writeUInt32LE(lineNumber++, 8);
    buf.writeUInt32LE(NO_INDEX, 12); // comment

    buf.writeUInt32LE(NO_INDEX, 16); // ns
    buf.writeUInt32LE(tagIdx, 20); // name
    buf.writeUInt16LE(20, 24); // attributeStart
    buf.writeUInt16LE(attrSize, 26); // attributeSize
    buf.writeUInt16LE(sortedAttrs.length, 28); // attributeCount
    buf.writeUInt16LE(0, 30); // idIndex
    buf.writeUInt16LE(0, 32); // classIndex
    buf.writeUInt16LE(0, 34); // styleIndex

    let offset = 36;
    for (const attr of sortedAttrs) {
      const aNsIdx = attr.ns !== null ? intern(attr.ns) : NO_INDEX;
      const aNameIdx = intern(attr.name);
      const aRawIdx = attr.rawValue !== null ? intern(attr.rawValue) : NO_INDEX;
      const aData =
        attr.dataType === TYPE_STRING && attr.rawValue !== null ? aRawIdx : attr.data >>> 0;

      buf.writeUInt32LE(aNsIdx, offset);
      buf.writeUInt32LE(aNameIdx, offset + 4);
      buf.writeUInt32LE(aRawIdx, offset + 8);
      buf.writeUInt16LE(8, offset + 12); // TypedValue.size
      buf.writeUInt8(0, offset + 14); // res0
      buf.writeUInt8(attr.dataType, offset + 15);
      buf.writeUInt32LE(aData, offset + 16);
      offset += attrSize;
    }

    chunks.push(buf);
  };

  const pushEndElement = (tagName: string) => {
    const tagIdx = intern(tagName);
    const buf = Buffer.alloc(24);
    buf.writeUInt16LE(RES_XML_END_ELEMENT_TYPE, 0);
    buf.writeUInt16LE(16, 2);
    buf.writeUInt32LE(24, 4);
    buf.writeUInt32LE(lineNumber++, 8);
    buf.writeUInt32LE(NO_INDEX, 12);
    buf.writeUInt32LE(NO_INDEX, 16);
    buf.writeUInt32LE(tagIdx, 20);
    chunks.push(buf);
  };

  // Android theme resource IDs from AOSP public.xml (stable across API 14..35)
  // Theme.DeviceDefault.NoActionBar = 0x01030129
  // Theme.DeviceDefault.NoActionBar.Fullscreen = 0x0103012a
  const themeResId = config.fullscreen ? 0x0103012a : 0x01030129;

  // orientation: unspecified = -1, landscape = 0, portrait = 1
  const screenOrientation =
    config.orientation === 'portrait' ? 1 : config.orientation === 'landscape' ? 0 : -1;

  // keyboardHidden | orientation | screenLayout | screenSize | smallestScreenSize
  const configChangesMask = 0x0020 | 0x0080 | 0x0100 | 0x0400 | 0x0800;

  pushNamespace(true);

  pushStartElement('manifest', [
    {
      ns: ANDROID_NS,
      name: 'versionCode',
      rawValue: null,
      dataType: TYPE_INT_DEC,
      data: config.versionCode,
    },
    {
      ns: ANDROID_NS,
      name: 'versionName',
      rawValue: config.versionName,
      dataType: TYPE_STRING,
      data: 0,
    },
    {
      ns: ANDROID_NS,
      name: 'compileSdkVersion',
      rawValue: null,
      dataType: TYPE_INT_DEC,
      data: config.targetSdkVersion,
    },
    {
      ns: ANDROID_NS,
      name: 'compileSdkVersionCodename',
      rawValue: '14',
      dataType: TYPE_STRING,
      data: 0,
    },
    {
      ns: null,
      name: 'package',
      rawValue: config.packageName,
      dataType: TYPE_STRING,
      data: 0,
    },
  ]);

  pushStartElement('uses-sdk', [
    {
      ns: ANDROID_NS,
      name: 'minSdkVersion',
      rawValue: null,
      dataType: TYPE_INT_DEC,
      data: config.minSdkVersion,
    },
    {
      ns: ANDROID_NS,
      name: 'targetSdkVersion',
      rawValue: null,
      dataType: TYPE_INT_DEC,
      data: config.targetSdkVersion,
    },
  ]);
  pushEndElement('uses-sdk');

  const uniquePermissions = Array.from(new Set(config.permissions));
  for (const perm of uniquePermissions) {
    pushStartElement('uses-permission', [
      {
        ns: ANDROID_NS,
        name: 'name',
        rawValue: perm,
        dataType: TYPE_STRING,
        data: 0,
      },
    ]);
    pushEndElement('uses-permission');
  }

  pushStartElement('application', [
    {
      ns: ANDROID_NS,
      name: 'theme',
      rawValue: null,
      dataType: TYPE_REFERENCE,
      data: themeResId,
    },
    {
      ns: ANDROID_NS,
      name: 'label',
      rawValue: null,
      dataType: TYPE_REFERENCE,
      data: config.appNameResId,
    },
    {
      ns: ANDROID_NS,
      name: 'icon',
      rawValue: null,
      dataType: TYPE_REFERENCE,
      data: config.appIconResId,
    },
    {
      ns: ANDROID_NS,
      name: 'allowBackup',
      rawValue: null,
      dataType: TYPE_INT_BOOLEAN,
      data: 0xffffffff,
    },
    {
      ns: ANDROID_NS,
      name: 'hardwareAccelerated',
      rawValue: null,
      dataType: TYPE_INT_BOOLEAN,
      data: 0xffffffff,
    },
    {
      ns: ANDROID_NS,
      name: 'supportsRtl',
      rawValue: null,
      dataType: TYPE_INT_BOOLEAN,
      data: 0xffffffff,
    },
    {
      ns: ANDROID_NS,
      name: 'usesCleartextTraffic',
      rawValue: null,
      dataType: TYPE_INT_BOOLEAN,
      data: config.usesCleartextTraffic ? 0xffffffff : 0,
    },
  ]);

  pushStartElement('activity', [
    {
      ns: ANDROID_NS,
      name: 'name',
      rawValue: config.activityClass,
      dataType: TYPE_STRING,
      data: 0,
    },
    {
      ns: ANDROID_NS,
      name: 'exported',
      rawValue: null,
      dataType: TYPE_INT_BOOLEAN,
      data: 0xffffffff,
    },
    {
      ns: ANDROID_NS,
      name: 'screenOrientation',
      rawValue: null,
      dataType: TYPE_INT_DEC,
      data: screenOrientation >>> 0,
    },
    {
      ns: ANDROID_NS,
      name: 'configChanges',
      rawValue: null,
      dataType: TYPE_INT_HEX,
      data: configChangesMask,
    },
  ]);

  pushStartElement('intent-filter', []);

  pushStartElement('action', [
    {
      ns: ANDROID_NS,
      name: 'name',
      rawValue: 'android.intent.action.MAIN',
      dataType: TYPE_STRING,
      data: 0,
    },
  ]);
  pushEndElement('action');

  pushStartElement('category', [
    {
      ns: ANDROID_NS,
      name: 'name',
      rawValue: 'android.intent.category.LAUNCHER',
      dataType: TYPE_STRING,
      data: 0,
    },
  ]);
  pushEndElement('category');

  pushEndElement('intent-filter');
  pushEndElement('activity');
  pushEndElement('application');
  pushEndElement('manifest');

  pushNamespace(false);

  const stringPool = buildStringPool(strings);
  const resourceMap = buildResourceMap(ATTR_ENTRIES.map((e) => e.resId));

  const bodyChunks = [stringPool, resourceMap, ...chunks];
  const bodySize = bodyChunks.reduce((acc, c) => acc + c.length, 0);
  const header = Buffer.alloc(8);
  header.writeUInt16LE(RES_XML_TYPE, 0);
  header.writeUInt16LE(8, 2);
  header.writeUInt32LE(8 + bodySize, 4);

  // Sanity guard: unused constant reference silence
  void RES_NULL_TYPE;

  return Buffer.concat([header, ...bodyChunks]);
}
