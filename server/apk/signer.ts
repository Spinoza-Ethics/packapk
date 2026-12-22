/**
 * Real APK signer implementing BOTH:
 *   1. JAR Signature Scheme v1 (META-INF/MANIFEST.MF, CERT.SF, CERT.RSA)
 *   2. APK Signature Scheme v2 (APK Sig Block 42, block ID 0x7109871a, RSA-SHA256)
 *
 * Compatible with Android 7.0 (API 24) through Android 15 (API 35).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import forge from 'node-forge';
import { buildAlignedZip, type ZipEntryInput, type ZipEntryMeta } from './zip.js';

export interface SigningIdentity {
  privateKeyPem: string;
  certDer: Buffer;
  spkiDer: Buffer;
  certObj: forge.pki.Certificate;
  forgePrivateKey: forge.pki.rsa.PrivateKey;
  certFingerprintSha256: string;
}

const KEYSTORE_DIR = path.join(os.tmpdir(), 'packapk-builds');
const KEYSTORE_FILE = path.join(KEYSTORE_DIR, 'signing-identity.json');
let cachedIdentity: SigningIdentity | null = null;

function hydrateIdentity(privateKeyPem: string, certPem: string): SigningIdentity {
  const forgePrivateKey = forge.pki.privateKeyFromPem(privateKeyPem) as forge.pki.rsa.PrivateKey;
  const certObj = forge.pki.certificateFromPem(certPem);
  const certAsn1 = forge.pki.certificateToAsn1(certObj);
  const certDer = Buffer.from(forge.asn1.toDer(certAsn1).getBytes(), 'binary');
  const spkiAsn1 = forge.pki.publicKeyToAsn1(certObj.publicKey as forge.pki.rsa.PublicKey);
  const spkiDer = Buffer.from(forge.asn1.toDer(spkiAsn1).getBytes(), 'binary');
  const certFingerprintSha256 = crypto
    .createHash('sha256')
    .update(certDer)
    .digest('hex')
    .match(/.{2}/g)!
    .join(':')
    .toUpperCase();

  return {
    privateKeyPem,
    certDer,
    spkiDer,
    certObj,
    forgePrivateKey,
    certFingerprintSha256,
  };
}

export function getOrCreateSigningIdentity(_commonName: string): SigningIdentity {
  if (cachedIdentity) return cachedIdentity;

  // Reuse persisted server keystore so rebuilds can update installed apps in place
  try {
    if (fs.existsSync(KEYSTORE_FILE)) {
      const saved = JSON.parse(fs.readFileSync(KEYSTORE_FILE, 'utf8')) as {
        privateKeyPem?: string;
        certPem?: string;
      };
      if (saved.privateKeyPem && saved.certPem) {
        cachedIdentity = hydrateIdentity(saved.privateKeyPem, saved.certPem);
        return cachedIdentity;
      }
    }
  } catch {
    // Regenerate if keystore file is missing or unreadable
  }

  const keys = forge.pki.rsa.generateKeyPair({ bits: 2048, e: 0x10001 });
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = crypto.randomBytes(12).toString('hex');

  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  cert.validity.notAfter = new Date(now.getTime() + 25 * 365 * 24 * 60 * 60 * 1000);

  const attrs = [
    { name: 'commonName', value: 'PackAPK Developer Key' },
    { name: 'organizationName', value: 'PackAPK' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    {
      name: 'keyUsage',
      digitalSignature: true,
      keyCertSign: false,
      nonRepudiation: true,
    },
    { name: 'subjectKeyIdentifier' },
  ]);

  cert.sign(keys.privateKey, forge.md.sha256.create());

  const privateKeyPem = forge.pki.privateKeyToPem(keys.privateKey);
  const certPem = forge.pki.certificateToPem(cert);

  try {
    fs.mkdirSync(KEYSTORE_DIR, { recursive: true });
    fs.writeFileSync(
      KEYSTORE_FILE,
      JSON.stringify({ privateKeyPem, certPem }),
      { encoding: 'utf8', mode: 0o600 },
    );
  } catch {
    // Fall back to in-memory identity if disk is read-only
  }

  cachedIdentity = hydrateIdentity(privateKeyPem, certPem);
  return cachedIdentity;
}

function wrapManifestLine(line: string): string {
  // Per JAR spec, lines are folded at 72 UTF-8 bytes with "\r\n " continuation
  const buf = Buffer.from(line, 'utf8');
  if (buf.length <= 70) return line;
  const parts: string[] = [];
  let i = 0;
  let maxLen = 70;
  while (i < buf.length) {
    let end = Math.min(i + maxLen, buf.length);
    // Do not split mid UTF-8 multi-byte char
    while (end > i && end < buf.length && (buf[end] & 0xc0) === 0x80) {
      end--;
    }
    parts.push(buf.subarray(i, end).toString('utf8'));
    i = end;
    maxLen = 69;
  }
  return parts.join('\r\n ');
}

function buildManifestMf(entries: ZipEntryInput[]): {
  manifestText: string;
  sectionMap: Map<string, string>;
} {
  const header = 'Manifest-Version: 1.0\r\nCreated-By: PackAPK\r\n\r\n';
  const sections: string[] = [];
  const sectionMap = new Map<string, string>();

  for (const entry of entries) {
    if (entry.name.startsWith('META-INF/')) continue;
    const sha256B64 = crypto.createHash('sha256').update(entry.data).digest('base64');
    const sec =
      wrapManifestLine(`Name: ${entry.name}`) +
      '\r\n' +
      wrapManifestLine(`SHA-256-Digest: ${sha256B64}`) +
      '\r\n\r\n';
    sections.push(sec);
    sectionMap.set(entry.name, sec);
  }

  return { manifestText: header + sections.join(''), sectionMap };
}

function buildCertSf(manifestText: string, sectionMap: Map<string, string>): string {
  const manifestDigest = crypto.createHash('sha256').update(manifestText, 'utf8').digest('base64');
  // X-Android-APK-Signed: 2 notifies Android 7+ that APK Signature Scheme v2 is also present
  let sf =
    'Signature-Version: 1.0\r\n' +
    'Created-By: PackAPK\r\n' +
    'X-Android-APK-Signed: 2\r\n' +
    wrapManifestLine(`SHA-256-Digest-Manifest: ${manifestDigest}`) +
    '\r\n\r\n';

  for (const [name, sec] of sectionMap.entries()) {
    const secDigest = crypto.createHash('sha256').update(sec, 'utf8').digest('base64');
    sf +=
      wrapManifestLine(`Name: ${name}`) +
      '\r\n' +
      wrapManifestLine(`SHA-256-Digest: ${secDigest}`) +
      '\r\n\r\n';
  }
  return sf;
}

function buildCertRsa(sfText: string, identity: SigningIdentity): Buffer {
  const p7 = forge.pkcs7.createSignedData();
  p7.content = forge.util.createBuffer(sfText, 'utf8');
  p7.addCertificate(identity.certObj);
  p7.addSigner({
    key: identity.forgePrivateKey,
    certificate: identity.certObj,
    digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [],
  });
  p7.sign({ detached: true });
  const der = forge.asn1.toDer(p7.toAsn1()).getBytes();
  return Buffer.from(der, 'binary');
}

function lenPrefixed(buf: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32LE(buf.length, 0);
  return Buffer.concat([len, buf]);
}

function computeApkV2Digest(section1: Buffer, section2: Buffer, section3: Buffer): Buffer {
  const CHUNK_SIZE = 1024 * 1024; // 1 MiB
  const chunkDigests: Buffer[] = [];

  for (const section of [section1, section2, section3]) {
    let offset = 0;
    while (offset < section.length) {
      const end = Math.min(offset + CHUNK_SIZE, section.length);
      const chunk = section.subarray(offset, end);
      const header = Buffer.alloc(5);
      header.writeUInt8(0xa5, 0);
      header.writeUInt32LE(chunk.length, 1);
      const d = crypto.createHash('sha256').update(header).update(chunk).digest();
      chunkDigests.push(d);
      offset = end;
    }
  }

  const topHeader = Buffer.alloc(5);
  topHeader.writeUInt8(0x5a, 0);
  topHeader.writeUInt32LE(chunkDigests.length, 1);
  return crypto
    .createHash('sha256')
    .update(topHeader)
    .update(Buffer.concat(chunkDigests))
    .digest();
}

function buildApkSigningBlock(v2BlockValue: Buffer): Buffer {
  // Pair: uint64 size | uint32 id | value
  const SIG_V2_BLOCK_ID = 0x7109871a;
  const pairBody = Buffer.alloc(4 + v2BlockValue.length);
  pairBody.writeUInt32LE(SIG_V2_BLOCK_ID, 0);
  v2BlockValue.copy(pairBody, 4);

  const pairSize = Buffer.alloc(8);
  pairSize.writeBigUInt64LE(BigInt(pairBody.length), 0);

  let pairsBuf = Buffer.concat([pairSize, pairBody]);

  // Keep APK Signing Block total size a multiple of 4096 bytes for zipalign friendliness
  // Total block = 8 (size1) + pairsBuf.length + 8 (size2) + 16 (magic)
  const VERITY_PADDING_ID = 0x42726577;
  const currentTotal = 8 + pairsBuf.length + 8 + 16;
  const rem = currentTotal % 4096;
  if (rem !== 0) {
    let padTotal = 4096 - rem;
    if (padTotal < 12) padTotal += 4096;
    const padValueLen = padTotal - 12; // 8 bytes size + 4 bytes id
    const padHeader = Buffer.alloc(12);
    padHeader.writeBigUInt64LE(BigInt(4 + padValueLen), 0);
    padHeader.writeUInt32LE(VERITY_PADDING_ID, 8);
    pairsBuf = Buffer.concat([pairsBuf, padHeader, Buffer.alloc(padValueLen)]);
  }

  const blockSizeVal = BigInt(pairsBuf.length + 8 + 16);
  const sizeBuf = Buffer.alloc(8);
  sizeBuf.writeBigUInt64LE(blockSizeVal, 0);
  const magic = Buffer.from('APK Sig Block 42', 'ascii');

  return Buffer.concat([sizeBuf, pairsBuf, sizeBuf, magic]);
}

function buildV2SignatureValue(digest: Buffer, identity: SigningIdentity): Buffer {
  // RSASSA-PKCS1-v1_5 with SHA2-256 digest (0x0103)
  const ALG_RSA_PKCS1_V1_5_SHA256 = 0x0103;

  const digestEntry = Buffer.concat([
    (() => {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(ALG_RSA_PKCS1_V1_5_SHA256, 0);
      return b;
    })(),
    lenPrefixed(digest),
  ]);
  const digestsSeq = lenPrefixed(lenPrefixed(digestEntry));
  const certsSeq = lenPrefixed(lenPrefixed(identity.certDer));
  const attrsSeq = lenPrefixed(Buffer.alloc(0));

  const signedData = Buffer.concat([digestsSeq, certsSeq, attrsSeq]);

  const signatureBytes = crypto.sign('RSA-SHA256', signedData, identity.privateKeyPem);

  const sigEntry = Buffer.concat([
    (() => {
      const b = Buffer.alloc(4);
      b.writeUInt32LE(ALG_RSA_PKCS1_V1_5_SHA256, 0);
      return b;
    })(),
    lenPrefixed(signatureBytes),
  ]);
  const signaturesSeq = lenPrefixed(lenPrefixed(sigEntry));

  const signer = Buffer.concat([
    lenPrefixed(signedData),
    signaturesSeq,
    lenPrefixed(identity.spkiDer),
  ]);

  return lenPrefixed(lenPrefixed(signer));
}

export function buildAndSignApk(
  rawEntries: ZipEntryInput[],
  signerName: string,
): {
  apkBuffer: Buffer;
  entries: ZipEntryMeta[];
  sha256: string;
  certFingerprintSha256: string;
} {
  const identity = getOrCreateSigningIdentity(signerName);

  // 1. Add v1 JAR signature entries (MANIFEST.MF, CERT.SF, CERT.RSA)
  const { manifestText, sectionMap } = buildManifestMf(rawEntries);
  const certSfText = buildCertSf(manifestText, sectionMap);
  const certRsaDer = buildCertRsa(certSfText, identity);

  const allEntries: ZipEntryInput[] = [
    ...rawEntries,
    { name: 'META-INF/MANIFEST.MF', data: Buffer.from(manifestText, 'utf8') },
    { name: 'META-INF/CERT.SF', data: Buffer.from(certSfText, 'utf8') },
    { name: 'META-INF/CERT.RSA', data: certRsaDer },
  ];

  // 2. Build 4-byte aligned ZIP
  const { buffer: zipBuf, centralDirOffset, eocdOffset, manifest } = buildAlignedZip(allEntries);

  // 3. Compute APK Signature Scheme v2 digest over the 3 ZIP sections
  const section1 = zipBuf.subarray(0, centralDirOffset);
  const section2 = zipBuf.subarray(centralDirOffset, eocdOffset);
  const section3 = Buffer.from(zipBuf.subarray(eocdOffset));
  // Per AOSP v2 spec, EOCD's CD offset field is already `centralDirOffset` during digesting
  section3.writeUInt32LE(centralDirOffset, 16);

  const v2Digest = computeApkV2Digest(section1, section2, section3);
  const v2Value = buildV2SignatureValue(v2Digest, identity);
  const sigBlock = buildApkSigningBlock(v2Value);

  // 4. Insert APK Signing Block immediately before Central Directory and update EOCD CD offset
  const newEocd = Buffer.from(zipBuf.subarray(eocdOffset));
  newEocd.writeUInt32LE(centralDirOffset + sigBlock.length, 16);

  const apkBuffer = Buffer.concat([section1, sigBlock, section2, newEocd]);
  const sha256 = crypto.createHash('sha256').update(apkBuffer).digest('hex');

  return {
    apkBuffer,
    entries: manifest,
    sha256,
    certFingerprintSha256: identity.certFingerprintSha256,
  };
}
