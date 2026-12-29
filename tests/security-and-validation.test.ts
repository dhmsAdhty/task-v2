import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildContentDisposition,
  extractZipEntryBuffer,
  hashSharePin,
  isPrivateIpAddress,
  isShareExpired,
  normalizeImportSubfolder,
  parseZipCentralDirectory,
  sanitizeExpiresAt,
  sanitizeZipFilename,
  validateSharePinFormat,
  verifySharePin,
} from '../server/securityHelpers.ts';
import {
  clampInt,
  formatBytes,
  getParentSubfolderPath,
  isRasterExt,
  joinSubfolderPath,
  normalizeSubfolderPath,
  sanitizeFolderName,
} from '../src/lib/validation.ts';
import { buildWeekSlices, getCyclePeriod } from '../src/lib/cycle.ts';

function buildMinimalZip(entries: Array<{ name: string; content: Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const nameBuf = Buffer.from(e.name, 'utf8');
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 6);
    lfh.writeUInt16LE(0, 8); // STORE
    lfh.writeUInt32LE(e.content.length, 18);
    lfh.writeUInt32LE(e.content.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(0, 28);

    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(0, 8);
    cdh.writeUInt16LE(0, 10); // STORE
    cdh.writeUInt32LE(e.content.length, 20);
    cdh.writeUInt32LE(e.content.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30);
    cdh.writeUInt16LE(0, 32);
    cdh.writeUInt32LE(offset, 42);

    localParts.push(lfh, nameBuf, e.content);
    centralParts.push(cdh, nameBuf);
    offset += lfh.length + nameBuf.length + e.content.length;
  }

  const cdBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('SSRF private IP guard blocks loopback, RFC1918, metadata, and IPv4-mapped IPv6', () => {
  assert.equal(isPrivateIpAddress('127.0.0.1'), true);
  assert.equal(isPrivateIpAddress('10.0.0.8'), true);
  assert.equal(isPrivateIpAddress('172.16.5.4'), true);
  assert.equal(isPrivateIpAddress('192.168.1.10'), true);
  assert.equal(isPrivateIpAddress('169.254.169.254'), true);
  assert.equal(isPrivateIpAddress('::1'), true);
  assert.equal(isPrivateIpAddress('::ffff:127.0.0.1'), true);
  assert.equal(isPrivateIpAddress('::ffff:10.0.0.1'), true);
  assert.equal(isPrivateIpAddress('fc00::1'), true);
  assert.equal(isPrivateIpAddress('fe80::1'), true);

  assert.equal(isPrivateIpAddress('1.1.1.1'), false);
  assert.equal(isPrivateIpAddress('104.21.48.10'), false);
  assert.equal(isPrivateIpAddress('2606:4700:4700::1111'), false);
});

test('scrypt share PIN hashing and verification works with random salts', () => {
  assert.equal(validateSharePinFormat('123'), null);
  assert.equal(validateSharePinFormat('1234'), '1234');
  assert.equal(validateSharePinFormat('a'.repeat(25)), null);

  const a = hashSharePin('4829');
  const b = hashSharePin('4829');
  assert.notEqual(a.pinSalt, b.pinSalt);
  assert.notEqual(a.pinHash, b.pinHash);

  assert.equal(verifySharePin('4829', a.pinSalt, a.pinHash), true);
  assert.equal(verifySharePin('0000', a.pinSalt, a.pinHash), false);
  assert.equal(verifySharePin('', a.pinSalt, a.pinHash), false);
  assert.equal(verifySharePin('anything', undefined, undefined), true);
});

test('share expiry sanitization and check work reliably', () => {
  const past = new Date(Date.now() - 60_000).toISOString();
  const future = new Date(Date.now() + 60_000).toISOString();
  assert.equal(isShareExpired(past), true);
  assert.equal(isShareExpired(future), false);
  assert.equal(isShareExpired(null), false);
  assert.equal(sanitizeExpiresAt('not-a-date'), null);
  assert.equal(sanitizeExpiresAt(future) !== null, true);
});

test('Content-Disposition and ZIP filename sanitization strip control chars and quotes', () => {
  const cd = buildContentDisposition('attachment', 'banner"\r\n;final.png');
  assert.equal(cd.includes('\r'), false);
  assert.equal(cd.includes('\n'), false);
  assert.match(cd, /^attachment; filename=".*"; filename\*=UTF-8''/);
  assert.equal(sanitizeZipFilename('../evil:name?.zip'), 'evil_name_.zip');
});

test('subfolder normalization blocks traversal and preserves nested hierarchy', () => {
  assert.equal(normalizeSubfolderPath('Final\\Carousel/../V2'), 'Final/Carousel/V2');
  assert.equal(normalizeImportSubfolder('/a/../b/c/'), 'a/b/c');
  assert.equal(sanitizeFolderName('../Brand / Kit'), 'Brand Kit');
  assert.equal(joinSubfolderPath('Campaign', 'Story'), 'Campaign/Story');
  assert.equal(getParentSubfolderPath('Campaign/Story/V1'), 'Campaign/Story');
});

test('validation helpers clamp integers, detect raster extensions, and format bytes', () => {
  assert.equal(clampInt(999, 1, 500), 500);
  assert.equal(clampInt(-5, 1, 28), 1);
  assert.equal(isRasterExt('PNG'), true);
  assert.equal(isRasterExt('psd'), false);
  assert.equal(formatBytes(0), '0 B');
  assert.equal(formatBytes(2048), '2.0 KB');
});

test('cycle calculation produces contiguous week slices covering full period', () => {
  const cycle = getCyclePeriod('2026-12-15', 10);
  assert.equal(cycle.startDate, '2026-12-10');
  assert.equal(cycle.endDate, '2027-01-09');
  const weeks = buildWeekSlices(cycle);
  assert.equal(weeks.length >= 4, true);
  assert.equal(weeks[0].startDate, cycle.startDate);
  assert.equal(weeks[weeks.length - 1].endDate, cycle.endDate);
});

test('ZIP central directory parser extracts safe STORE entries and rejects zip-slip', () => {
  const safeZip = buildMinimalZip([
    { name: 'dhims-backup.json', content: Buffer.from('{"format":"dhims-backup"}', 'utf8') },
    { name: 'files/abc123.png', content: Buffer.from('hello-png', 'utf8') },
  ]);
  const entries = parseZipCentralDirectory(safeZip);
  assert.equal(entries.length, 2);
  const extracted = extractZipEntryBuffer(safeZip, entries[0]);
  assert.equal(extracted.toString('utf8'), '{"format":"dhims-backup"}');

  const evilZip = buildMinimalZip([
    { name: '../../etc/passwd', content: Buffer.from('nope', 'utf8') },
  ]);
  assert.throws(() => parseZipCentralDirectory(evilZip), /tidak aman/i);
});
