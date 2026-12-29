import crypto from 'crypto';
import net from 'net';
import path from 'path';
import zlib from 'zlib';

export function sanitizeDisplayName(rawName: string): string {
  const base = path.basename(rawName || 'design-file').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (base || 'design-file').slice(0, 200);
}

export function sanitizeCleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

export function sanitizeZipFilename(rawName: string): string {
  const base = sanitizeDisplayName(rawName).replace(/[\\/:*?"<>|]/g, '_');
  const clean = base.replace(/\.zip$/i, '').trim() || 'dhims-arsip';
  return `${clean.slice(0, 80)}.zip`;
}

export function sanitizeZipFolder(rawFolder: unknown): string {
  if (typeof rawFolder !== 'string') return '';
  return rawFolder
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '').trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .slice(0, 5)
    .join('/');
}

export function normalizeImportSubfolder(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/\\/g, '/')
    .split('/')
    .map((s) => s.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '').replace(/\.\./g, '').trim().slice(0, 48))
    .filter(Boolean)
    .slice(0, 6)
    .join('/')
    .slice(0, 120);
}

export function buildContentDisposition(disposition: 'inline' | 'attachment', rawName: string): string {
  const cleaned = sanitizeDisplayName(rawName).replace(/[\r\n\0";\\]/g, '_');
  const asciiFallback = cleaned.replace(/[^\x20-\x7e]/g, '_') || 'download';
  const encoded = encodeURIComponent(cleaned).replace(/['()*]/g, (c) =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

export function isPrivateIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase();
  if (!ip) return true;

  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice(7);
    if (net.isIPv4(mapped)) return isPrivateIpAddress(mapped);
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true;
    }
    if (ip.startsWith('ff')) return true;
    return false;
  }

  return true;
}

export function validateSharePinFormat(rawPin: unknown): string | null {
  if (typeof rawPin !== 'string') return null;
  const trimmed = rawPin.trim();
  if (trimmed.length < 4 || trimmed.length > 24) return null;
  return trimmed;
}

export function hashSharePin(pin: string): { pinSalt: string; pinHash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(pin, salt, 32).toString('hex');
  return { pinSalt: salt, pinHash: derived };
}

export function verifySharePin(
  candidatePin: string,
  pinSalt: string | undefined,
  expectedHash: string | undefined
): boolean {
  if (!pinSalt || !expectedHash) return true;
  if (typeof candidatePin !== 'string' || !candidatePin.trim()) return false;
  if (!/^[a-f0-9]{32}$/.test(pinSalt) || !/^[a-f0-9]{64}$/.test(expectedHash)) return false;
  try {
    const derived = crypto.scryptSync(candidatePin.trim(), pinSalt, 32);
    const expected = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function sanitizeExpiresAt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

export function isShareExpired(expiresAt: string | null | undefined, nowMs = Date.now()): boolean {
  if (!expiresAt) return false;
  const ms = Date.parse(expiresAt);
  if (!Number.isFinite(ms)) return false;
  return nowMs > ms;
}

export interface ZipCentralEntry {
  entryName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
  flags: number;
}

export interface ZipReadLimits {
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

/**
 * Pure-Node ZIP central directory parser with zip-slip, encryption, and zip-bomb checks.
 */
export function parseZipCentralDirectory(
  buf: Buffer,
  limits: ZipReadLimits = {}
): ZipCentralEntry[] {
  const maxEntries = limits.maxEntries ?? 300;
  const maxEntryBytes = limits.maxEntryBytes ?? 250 * 1024 * 1024;
  const maxTotalBytes = limits.maxTotalBytes ?? 500 * 1024 * 1024;

  if (buf.length < 22) {
    throw new Error('Berkas ZIP tidak lengkap atau rusak.');
  }

  // Locate End of Central Directory (last 64KB + 22 bytes)
  const searchStart = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let i = buf.length - 22; i >= searchStart; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Struktur berkas ZIP tidak valid.');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0xffff || cdOffset === 0xffffffff) {
    throw new Error('Format ZIP64 belum didukung. Gunakan arsip ZIP standar di bawah 500 MB.');
  }
  if (totalEntries > maxEntries) {
    throw new Error(`Jumlah berkas dalam ZIP melebihi batas maksimal ${maxEntries}.`);
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error('Indeks arsip ZIP tidak valid.');
  }

  const entries: ZipCentralEntry[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CD_SIG) {
      throw new Error('Entri arsip ZIP rusak.');
    }
    const flags = buf.readUInt16LE(cursor + 8);
    const compressionMethod = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const fileNameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const nameStart = cursor + 46;
    const nameEnd = nameStart + fileNameLen;
    if (nameEnd > buf.length) {
      throw new Error('Nama berkas di dalam ZIP terpotong.');
    }
    const rawName = buf.subarray(nameStart, nameEnd).toString('utf8');
    cursor = nameEnd + extraLen + commentLen;

    // Skip directory entries and macOS metadata files
    if (rawName.endsWith('/') || rawName.startsWith('__MACOSX/') || path.basename(rawName) === '.DS_Store') {
      continue;
    }

    // Reject encrypted entries
    if ((flags & 0x1) !== 0) {
      throw new Error('Arsip ZIP terenkripsi kata sandi belum didukung.');
    }

    // Strict zip-slip / absolute-path rejection
    const normalized = rawName.replace(/\\/g, '/');
    if (
      !normalized ||
      normalized.startsWith('/') ||
      /^[a-zA-Z]:/.test(normalized) ||
      normalized.split('/').some((seg) => seg === '..' || seg === '')
    ) {
      throw new Error('Arsip ZIP mengandung jalur berkas tidak aman.');
    }

    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new Error(`Metode kompresi ZIP tidak didukung pada ${path.basename(normalized)}.`);
    }

    if (uncompressedSize > maxEntryBytes) {
      throw new Error(`Ukuran berkas ${path.basename(normalized)} melebihi batas maksimal.`);
    }

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error('Total ukuran isi ZIP melebihi batas maksimal 500 MB.');
    }

    entries.push({
      entryName: normalized,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
      flags,
    });
  }

  return entries;
}

export function extractZipEntryBuffer(buf: Buffer, entry: ZipCentralEntry, maxEntryBytes = 250 * 1024 * 1024): Buffer {
  const offset = entry.localHeaderOffset;
  if (offset + 30 > buf.length || buf.readUInt32LE(offset) !== LFH_SIG) {
    throw new Error(`Header berkas ZIP tidak valid untuk ${path.basename(entry.entryName)}.`);
  }
  const nameLen = buf.readUInt16LE(offset + 26);
  const extraLen = buf.readUInt16LE(offset + 28);
  const dataStart = offset + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error(`Data berkas ZIP terpotong untuk ${path.basename(entry.entryName)}.`);
  }
  const compressed = buf.subarray(dataStart, dataEnd);

  if (entry.compressionMethod === 0) {
    if (compressed.length > maxEntryBytes) {
      throw new Error(`Ukuran berkas ${path.basename(entry.entryName)} melebihi batas.`);
    }
    return Buffer.from(compressed);
  }

  const inflated = zlib.inflateRawSync(compressed, { maxOutputLength: maxEntryBytes });
  if (inflated.length > maxEntryBytes) {
    throw new Error(`Ukuran hasil ekstrak ${path.basename(entry.entryName)} melebihi batas.`);
  }
  return inflated;
}
