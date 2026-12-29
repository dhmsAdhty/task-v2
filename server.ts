import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import { ZipArchive } from 'archiver';
import busboy from 'busboy';
import crypto from 'crypto';
import dns from 'dns';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { Readable } from 'stream';
import { fileURLToPath } from 'url';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import {
  buildContentDisposition,
  extractZipEntryBuffer,
  hashSharePin,
  isPrivateIpAddress,
  isShareExpired,
  normalizeImportSubfolder,
  parseZipCentralDirectory,
  sanitizeCleanText,
  sanitizeDisplayName,
  sanitizeExpiresAt,
  sanitizeZipFilename,
  sanitizeZipFolder,
  validateSharePinFormat,
  verifySharePin,
} from './server/securityHelpers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const UPLOAD_ROOT = path.resolve(__dirname, 'data', 'uploads');
const SHARES_ROOT = path.resolve(__dirname, 'data', 'shares');
const TEMP_ROOT = path.resolve(__dirname, 'data', 'tmp');
const MAX_FILE_BYTES = 250 * 1024 * 1024; // 250 MB per design file
const MAX_THUMB_BYTES = 2 * 1024 * 1024; // 2 MB thumbnail
const MAX_BACKUP_ZIP_BYTES = 250 * 1024 * 1024; // 250 MB backup/import zip upload
const USER_STORAGE_QUOTA_MB = Math.max(64, Math.min(100_000, Number(process.env.USER_STORAGE_QUOTA_MB) || 2048));
const MAX_USER_STORAGE_BYTES = USER_STORAGE_QUOTA_MB * 1024 * 1024;
const ORPHAN_GRACE_MS = 10 * 60 * 1000; // 10 minutes grace window
const SIGN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const HAS_PERSISTENT_SIGN_SECRET = Boolean(process.env.FILE_SIGN_SECRET?.trim());
const SIGN_SECRET = process.env.FILE_SIGN_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const SAFE_SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const SHARE_STATUSES = new Set(['pending', 'approved', 'revision']);
const MAX_SHARE_FILES = 120;
const MAX_SHARE_TASKS = 200;
const MAX_SHARE_COMMENTS = 100;
const MAX_SHARES_PER_OWNER = 50;
const MAX_ZIP_ITEMS = 200;
const MAX_BACKUP_ITEMS = 2000;
const MAX_RATE_BUCKETS = 10_000;

const ALLOWED_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg',
  'psd', 'ai', 'eps', 'pdf', 'fig', 'sketch',
  'cdr', 'indd', 'tiff', 'tif', 'bmp',
  'zip', 'rar', '7z', 'mp4', 'mov',
]);

const INLINE_SAFE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'mp4']);

const EXT_MIME_MAP: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  zip: 'application/zip',
};

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const SAFE_STORED_RE = /^[a-zA-Z0-9_.-]{1,180}$/;

function loadFirebaseProjectId(): string | null {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const raw = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const projectId = typeof raw?.projectId === 'string' ? raw.projectId : '';
    if (!projectId || projectId === 'remixed-project-id') return null;
    return projectId;
  } catch {
    return null;
  }
}

const firebaseProjectId = loadFirebaseProjectId();
const adminApp = firebaseProjectId
  ? (getApps().length ? getApp() : initializeApp({ projectId: firebaseProjectId }))
  : null;

interface AuthedRequest extends Request {
  uid?: string;
}

function ensureDir(dir: string): void {
  fs.mkdirSync(dir, { recursive: true });
}

function resolveUserDir(uid: string): string | null {
  if (!SAFE_ID_RE.test(uid)) return null;
  const resolved = path.resolve(UPLOAD_ROOT, uid);
  if (!resolved.startsWith(UPLOAD_ROOT + path.sep)) return null;
  return resolved;
}

function resolveUserFile(uid: string, fileName: string): string | null {
  if (!SAFE_ID_RE.test(uid) || !SAFE_STORED_RE.test(fileName)) return null;
  if (fileName.includes('..') || path.basename(fileName) !== fileName) return null;
  const userDir = resolveUserDir(uid);
  if (!userDir) return null;
  const resolved = path.resolve(userDir, fileName);
  if (!resolved.startsWith(userDir + path.sep)) return null;
  return resolved;
}

function isRegularSafeFile(filePath: string): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    return !stat.isSymbolicLink() && stat.isFile();
  } catch {
    return false;
  }
}

async function readFilePrefix(filePath: string, bytes = 16): Promise<Buffer> {
  let handle: fs.promises.FileHandle | null = null;
  try {
    handle = await fs.promises.open(filePath, 'r');
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await handle?.close().catch(() => {});
  }
}

function isValidWebpHeader(buf: Buffer): boolean {
  return (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  );
}

async function verifyUploadedFileSignature(filePath: string, ext: string): Promise<string | null> {
  const head = await readFilePrefix(filePath, 16);
  if (head.length === 0) return 'File yang diunggah kosong.';

  switch (ext) {
    case 'png': {
      const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      if (head.length < 8 || !head.subarray(0, 8).equals(sig)) {
        return 'Isi file tidak cocok dengan format PNG yang valid.';
      }
      return null;
    }
    case 'jpg':
    case 'jpeg': {
      if (head.length < 3 || head[0] !== 0xff || head[1] !== 0xd8 || head[2] !== 0xff) {
        return 'Isi file tidak cocok dengan format JPEG yang valid.';
      }
      return null;
    }
    case 'gif': {
      const tag = head.subarray(0, 6).toString('ascii');
      if (tag !== 'GIF87a' && tag !== 'GIF89a') {
        return 'Isi file tidak cocok dengan format GIF yang valid.';
      }
      return null;
    }
    case 'webp': {
      if (!isValidWebpHeader(head)) {
        return 'Isi file tidak cocok dengan format WebP yang valid.';
      }
      return null;
    }
    case 'pdf': {
      if (head.subarray(0, 5).toString('ascii') !== '%PDF-') {
        return 'Isi file tidak cocok dengan format PDF yang valid.';
      }
      return null;
    }
    case 'zip': {
      const isPk =
        head.length >= 4 &&
        head[0] === 0x50 &&
        head[1] === 0x4b &&
        (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07);
      if (!isPk) {
        return 'Isi file tidak cocok dengan format ZIP yang valid.';
      }
      return null;
    }
    case 'mp4':
    case 'mov': {
      if (head.length < 8 || head.subarray(4, 8).toString('ascii') !== 'ftyp') {
        return `Isi file tidak cocok dengan format ${ext.toUpperCase()} yang valid.`;
      }
      return null;
    }
    case 'svg': {
      const snippet = (await readFilePrefix(filePath, 65536)).toString('utf8').toLowerCase();
      if (!snippet.includes('<svg')) {
        return 'Isi file tidak cocok dengan format SVG yang valid.';
      }
      if (
        /<script[\s>]/.test(snippet) ||
        /\bon[a-z]+\s*=/.test(snippet) ||
        /javascript\s*:/.test(snippet) ||
        /<foreignobject[\s>]/.test(snippet)
      ) {
        return 'File SVG mengandung skrip aktif yang tidak diizinkan demi keamanan.';
      }
      return null;
    }
    default:
      return null;
  }
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

async function getUserStorageUsage(uid: string): Promise<{ usedBytes: number; fileCount: number }> {
  const userDir = resolveUserDir(uid);
  if (!userDir) return { usedBytes: 0, fileCount: 0 };
  let entries: string[] = [];
  try {
    entries = await fs.promises.readdir(userDir);
  } catch {
    return { usedBytes: 0, fileCount: 0 };
  }
  let usedBytes = 0;
  let fileCount = 0;
  for (const name of entries) {
    if (!SAFE_STORED_RE.test(name) || name.includes('..')) continue;
    const p = resolveUserFile(uid, name);
    if (!p) continue;
    try {
      const stat = await fs.promises.lstat(p);
      if (!stat.isSymbolicLink() && stat.isFile()) {
        usedBytes += stat.size;
        fileCount += 1;
      }
    } catch {
      // skip disappeared entries
    }
  }
  return { usedBytes, fileCount };
}

const MAX_IMPORT_PAGES = 40;
const MAX_IMPORT_FILES = 2000;
const MAX_IMPORT_FOLDERS = 1000;
const MAX_IMPORT_TASKS = 1000;

async function validateExternalHttpsUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL sistem lama tidak valid.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('URL sistem lama wajib menggunakan HTTPS.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URL tidak boleh menyertakan kredensial tertanam.');
  }
  if (parsed.port && parsed.port !== '443') {
    throw new Error('Hanya port standar HTTPS (443) yang diizinkan.');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    net.isIP(hostname)
  ) {
    throw new Error('Alamat host tujuan tidak diizinkan demi keamanan.');
  }

  const records = await dns.promises.lookup(hostname, { all: true });
  if (!records || records.length === 0) {
    throw new Error('Domain sistem lama tidak dapat diresolusi.');
  }
  for (const rec of records) {
    if (isPrivateIpAddress(rec.address)) {
      throw new Error('Alamat IP tujuan bersifat privat dan diblokir demi keamanan.');
    }
  }
  return parsed;
}

async function safeExternalFetch(
  initialUrl: string,
  headers: Record<string, string>,
  timeoutMs: number,
  expectedOrigin?: string
): Promise<{ response: globalThis.Response; finalUrl: URL }> {
  let currentUrl = await validateExternalHttpsUrl(initialUrl);
  if (expectedOrigin && currentUrl.origin !== expectedOrigin) {
    throw new Error('Tautan berkas harus berasal dari domain yang sama dengan sistem lama.');
  }

  for (let hop = 0; hop <= 3; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: globalThis.Response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        headers,
        redirect: 'manual',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === 3) {
        throw new Error('Terlalu banyak pengalihan URL dari server sumber.');
      }
      const nextUrl = await validateExternalHttpsUrl(new URL(location, currentUrl).toString());
      if (expectedOrigin && nextUrl.origin !== expectedOrigin) {
        throw new Error('Pengalihan ke domain berbeda diblokir demi keamanan.');
      }
      currentUrl = nextUrl;
      continue;
    }

    return { response, finalUrl: currentUrl };
  }

  throw new Error('Gagal menghubungi server sumber.');
}


function normalizeImportDate(raw: unknown): string {
  if (typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) {
    return raw.trim();
  }
  return new Date().toISOString().slice(0, 10);
}

function normalizeBaseManifestUrl(rawBase: string): { origin: string; manifestUrl: string } {
  const trimmed = rawBase.trim().replace(/\/+$/, '');
  const parsed = new URL(trimmed);
  const pathClean = parsed.pathname.replace(/\/+$/, '');
  const manifestPath = pathClean.endsWith('/api/export/manifest')
    ? pathClean
    : `${pathClean}/api/export/manifest`;
  return {
    origin: parsed.origin,
    manifestUrl: `${parsed.origin}${manifestPath}`,
  };
}

function signFileToken(uid: string, storedName: string, exp: number): string {
  const payload = `${uid}:${storedName}:${exp}`;
  return crypto.createHmac('sha256', SIGN_SECRET).update(payload).digest('hex');
}

function verifyFileToken(uid: string, storedName: string, expRaw: string, sigRaw: string): boolean {
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  if (typeof sigRaw !== 'string' || !/^[a-f0-9]{64}$/.test(sigRaw)) return false;
  const expected = signFileToken(uid, storedName, exp);
  const a = Buffer.from(expected, 'hex');
  const b = Buffer.from(sigRaw, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function verifyBearerToken(headerValue: string | undefined): Promise<string | null> {
  if (!adminApp || !headerValue) return null;
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(match[1]);
    if (!decoded.uid || !SAFE_ID_RE.test(decoded.uid)) return null;
    return decoded.uid;
  } catch {
    return null;
  }
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  const uid = await verifyBearerToken(req.headers.authorization);
  if (!uid) {
    res.status(401).json({ error: 'Sesi tidak valid. Silakan masuk terlebih dahulu.' });
    return;
  }
  req.uid = uid;
  next();
}

function getExt(name: string): string {
  const ext = path.extname(name).toLowerCase().replace('.', '');
  return ext.slice(0, 16);
}

interface StoredShareFile {
  id: string;
  name: string;
  storedName: string;
  thumbName: string;
  category: string;
  ext: string;
  sizeBytes: number;
  date: string;
}

interface StoredShareTask {
  id: string;
  title: string;
  category: string;
  status: 'todo' | 'in_progress' | 'done';
  date: string;
}

interface StoredShareFeedback {
  id: string;
  author: string;
  status: 'pending' | 'approved' | 'revision';
  comment: string;
  fileId?: string;
  fileName?: string;
  createdAt: string;
}

interface StoredShare {
  token: string;
  ownerId: string;
  weekKey: string;
  workspaceName: string;
  weekLabel: string;
  rangeLabel: string;
  days: number;
  note: string;
  files: StoredShareFile[];
  tasks: StoredShareTask[];
  status: 'pending' | 'approved' | 'revision';
  feedback: StoredShareFeedback[];
  expiresAt?: string | null;
  pinSalt?: string;
  pinHash?: string;
  createdAt: string;
  updatedAt: string;
}

function resolveSharePath(token: string): string | null {
  if (!SAFE_SHARE_TOKEN_RE.test(token)) return null;
  const resolved = path.resolve(SHARES_ROOT, `${token}.json`);
  if (!resolved.startsWith(SHARES_ROOT + path.sep)) return null;
  return resolved;
}

async function readShare(token: string): Promise<StoredShare | null> {
  const filePath = resolveSharePath(token);
  if (!filePath || !isRegularSafeFile(filePath)) return null;
  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');
    const parsed = JSON.parse(raw) as StoredShare;
    if (!parsed || typeof parsed.token !== 'string' || typeof parsed.ownerId !== 'string') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function writeShareAtomic(record: StoredShare): Promise<void> {
  ensureDir(SHARES_ROOT);
  const target = resolveSharePath(record.token);
  if (!target) throw new Error('Invalid share token');
  const tmp = `${target}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  await fs.promises.writeFile(tmp, JSON.stringify(record), 'utf8');
  await fs.promises.rename(tmp, target);
}

async function listSharesByOwner(uid: string): Promise<StoredShare[]> {
  ensureDir(SHARES_ROOT);
  let entries: string[] = [];
  try {
    entries = await fs.promises.readdir(SHARES_ROOT);
  } catch {
    return [];
  }
  const results: StoredShare[] = [];
  for (const name of entries) {
    if (!name.endsWith('.json')) continue;
    const token = name.slice(0, -5);
    const share = await readShare(token);
    if (share && share.ownerId === uid) {
      results.push(share);
    }
  }
  return results.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function toPublicShareResponse(record: StoredShare) {
  const exp = Date.now() + SIGN_TTL_MS;
  const files = record.files.map((f) => {
    const sig = signFileToken(record.ownerId, f.storedName, exp);
    const thumbSig = f.thumbName ? signFileToken(record.ownerId, f.thumbName, exp) : '';
    return {
      ...f,
      url: `/api/files/${encodeURIComponent(record.ownerId)}/${encodeURIComponent(f.storedName)}?exp=${exp}&sig=${sig}`,
      thumbUrl: f.thumbName
        ? `/api/files/${encodeURIComponent(record.ownerId)}/${encodeURIComponent(f.thumbName)}?exp=${exp}&sig=${thumbSig}`
        : '',
    };
  });
  return {
    token: record.token,
    weekKey: record.weekKey,
    workspaceName: record.workspaceName,
    weekLabel: record.weekLabel,
    rangeLabel: record.rangeLabel,
    days: record.days,
    note: record.note,
    files,
    tasks: record.tasks,
    status: record.status,
    feedback: record.feedback,
    hasPin: Boolean(record.pinHash && record.pinSalt),
    expiresAt: record.expiresAt || null,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function streamZipResponse(
  res: Response,
  uid: string,
  archiveName: string,
  items: Array<{ storedName: string; name: string; folder?: string }>
): void {
  const validEntries: Array<{ filePath: string; entryName: string }> = [];
  const usedNames = new Set<string>();

  for (const item of items.slice(0, MAX_ZIP_ITEMS)) {
    const storedName = typeof item?.storedName === 'string' ? item.storedName : '';
    const filePath = resolveUserFile(uid, storedName);
    if (!filePath || !isRegularSafeFile(filePath)) continue;

    const cleanBase = sanitizeDisplayName(typeof item?.name === 'string' ? item.name : storedName).replace(
      /[\\/:*?"<>|]/g,
      '_'
    );
    const folderPrefix = sanitizeZipFolder(item?.folder);
    let candidate = folderPrefix ? `${folderPrefix}/${cleanBase}` : cleanBase;

    if (usedNames.has(candidate.toLowerCase())) {
      const ext = path.extname(cleanBase);
      const stem = ext ? cleanBase.slice(0, -ext.length) : cleanBase;
      let counter = 2;
      while (usedNames.has((folderPrefix ? `${folderPrefix}/${stem} (${counter})${ext}` : `${stem} (${counter})${ext}`).toLowerCase())) {
        counter += 1;
      }
      candidate = folderPrefix ? `${folderPrefix}/${stem} (${counter})${ext}` : `${stem} (${counter})${ext}`;
    }

    usedNames.add(candidate.toLowerCase());
    validEntries.push({ filePath, entryName: candidate });
  }

  if (validEntries.length === 0) {
    res.status(404).json({ error: 'Tidak ada berkas yang tersedia untuk diunduh sebagai ZIP.' });
    return;
  }

  const zipName = sanitizeZipFilename(archiveName);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  res.setHeader('Content-Disposition', buildContentDisposition('attachment', zipName));

  const archive = new ZipArchive({ zlib: { level: 5 } });
  archive.on('error', () => {
    if (!res.headersSent) {
      res.status(500).json({ error: 'Gagal membuat arsip ZIP.' });
    } else {
      res.end();
    }
  });
  archive.pipe(res);

  for (const entry of validEntries) {
    archive.file(entry.filePath, { name: entry.entryName });
  }
  void archive.finalize();
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const rateBuckets = new Map<string, RateBucket>();

function createRateLimiter(scope: string, maxRequests: number, windowMs: number) {
  return (key: string): boolean => {
    const now = Date.now();
    const bucketKey = `${scope}:${key}`;
    if (rateBuckets.size > MAX_RATE_BUCKETS) {
      for (const [k, v] of rateBuckets) {
        if (now > v.resetAt) rateBuckets.delete(k);
      }
      if (rateBuckets.size > MAX_RATE_BUCKETS) {
        const oldestKey = rateBuckets.keys().next().value;
        if (oldestKey) rateBuckets.delete(oldestKey);
      }
    }
    const cur = rateBuckets.get(bucketKey);
    if (!cur || now > cur.resetAt) {
      rateBuckets.set(bucketKey, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (cur.count >= maxRequests) return false;
    cur.count += 1;
    return true;
  };
}

function getClientIp(req: Request): string {
  return String(req.ip || req.socket.remoteAddress || 'unknown').slice(0, 80);
}

function rateLimitMiddleware(scope: string, maxRequests: number, windowMs: number) {
  const check = createRateLimiter(scope, maxRequests, windowMs);
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!check(getClientIp(req))) {
      res.status(429).json({ error: 'Terlalu banyak permintaan dalam waktu singkat. Coba sebentar lagi.' });
      return;
    }
    next();
  };
}

const checkFeedbackRate = createRateLimiter('feedback', 15, 10 * 60 * 1000);
const checkSharePinRate = createRateLimiter('sharePin', 10, 10 * 60 * 1000);

// Periodically purge expired rate-limit entries so memory stays bounded
setInterval(() => {
  const now = Date.now();
  for (const [k, v] of rateBuckets) {
    if (now > v.resetAt) rateBuckets.delete(k);
  }
}, 5 * 60 * 1000).unref();

async function startServer(): Promise<void> {
  ensureDir(UPLOAD_ROOT);
  ensureDir(SHARES_ROOT);
  ensureDir(TEMP_ROOT);

  if (!process.env.FILE_SIGN_SECRET?.trim() && process.env.NODE_ENV === 'production') {
    console.warn('[security] FILE_SIGN_SECRET is not set; using ephemeral key (signed URLs reset on restart).');
  }

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  // Security headers (iframe-compatible for AI Studio preview; preserves Google sign-in popups)
  app.use((req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

    const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
    if (process.env.NODE_ENV === 'production' && isHttps) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    if (req.path === '/sw.js') {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
    } else if (req.path === '/manifest.webmanifest') {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
    }

    if (req.path.startsWith('/api/')) {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      if (req.path !== '/api/health' && !req.path.startsWith('/api/files/')) {
        res.setHeader('Cache-Control', 'no-store');
      }
    } else if (!req.path.startsWith('/assets/')) {
      res.setHeader(
        'Content-Security-Policy',
        [
          "default-src 'self'",
          "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com",
          "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
          "font-src 'self' data: https://fonts.gstatic.com",
          "img-src 'self' data: blob: https://lh3.googleusercontent.com https://*.googleusercontent.com",
          "media-src 'self' blob:",
          "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://fonts.googleapis.com https://fonts.gstatic.com wss:",
          "frame-src 'self' https://*.firebaseapp.com https://accounts.google.com",
          "worker-src 'self' blob:",
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ')
      );
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, uploadEngine: 'streaming-disk' });
  });

  // Direct streaming multipart upload (zero full-file RAM buffering)
  app.post(
    '/api/files/upload',
    rateLimitMiddleware('upload', 60, 10 * 60 * 1000),
    requireAuth,
    (req: AuthedRequest, res: Response) => {
    const uid = req.uid!;
    const userDir = resolveUserDir(uid);
    if (!userDir) {
      res.status(400).json({ error: 'ID pengguna tidak valid.' });
      return;
    }
    ensureDir(userDir);

    const startedAt = Date.now();
    const fileId = crypto.randomBytes(12).toString('hex');

    let bb: ReturnType<typeof busboy>;
    try {
      bb = busboy({
        headers: req.headers,
        limits: {
          files: 2,
          fields: 6,
          fileSize: MAX_FILE_BYTES,
        },
      });
    } catch {
      res.status(400).json({ error: 'Format unggahan multipart tidak valid.' });
      return;
    }

    let primarySaved = false;
    let rejectedReason: string | null = null;
    let origName = '';
    let ext = '';
    let mimeType = 'application/octet-stream';
    let storedName = '';
    let thumbName = '';
    let sizeBytes = 0;

    const createdPaths: string[] = [];
    const writePromises: Promise<void>[] = [];

    const cleanup = () => {
      for (const p of createdPaths) {
        fs.promises.unlink(p).catch(() => {});
      }
    };

    bb.on('file', (fieldName, fileStream, info) => {
      if (fieldName === 'file' && !primarySaved) {
        const cleanName = sanitizeDisplayName(info.filename || 'design-file');
        const fileExt = getExt(cleanName);
        if (!fileExt || !ALLOWED_EXTS.has(fileExt)) {
          rejectedReason = `Format file .${fileExt || 'unknown'} tidak didukung.`;
          fileStream.resume();
          return;
        }
        const safeStored = `${fileId}.${fileExt}`;
        const destPath = resolveUserFile(uid, safeStored);
        if (!destPath) {
          rejectedReason = 'Tujuan penyimpanan file tidak valid.';
          fileStream.resume();
          return;
        }

        primarySaved = true;
        origName = cleanName;
        ext = fileExt;
        // Derive MIME strictly from allowlisted extension on the server
        mimeType = EXT_MIME_MAP[fileExt] || 'application/octet-stream';
        storedName = safeStored;
        createdPaths.push(destPath);

        const outStream = fs.createWriteStream(destPath);
        const p = new Promise<void>((resolve, reject) => {
          fileStream.on('data', (chunk: Buffer) => {
            sizeBytes += chunk.length;
          });
          fileStream.on('limit', () => {
            rejectedReason = 'Ukuran file melebihi batas maksimal 250 MB.';
            outStream.destroy();
            resolve();
          });
          fileStream.on('error', (err) => {
            outStream.destroy();
            reject(err);
          });
          outStream.on('error', reject);
          outStream.on('finish', resolve);
          fileStream.pipe(outStream);
        });
        writePromises.push(p);
        return;
      }

      if (fieldName === 'thumb' && !thumbName) {
        const safeThumb = `${fileId}_thumb.webp`;
        const thumbPath = resolveUserFile(uid, safeThumb);
        if (!thumbPath) {
          fileStream.resume();
          return;
        }
        let thumbBytes = 0;
        let thumbOverflow = false;
        createdPaths.push(thumbPath);
        const thumbOut = fs.createWriteStream(thumbPath);
        const p = new Promise<void>((resolve) => {
          fileStream.on('data', (chunk: Buffer) => {
            thumbBytes += chunk.length;
            if (thumbBytes > MAX_THUMB_BYTES) {
              thumbOverflow = true;
              thumbOut.destroy();
            }
          });
          fileStream.on('error', () => {
            thumbOut.destroy();
            resolve();
          });
          thumbOut.on('error', () => resolve());
          thumbOut.on('finish', () => {
            if (!thumbOverflow && thumbBytes > 0) {
              thumbName = safeThumb;
            }
            resolve();
          });
          fileStream.pipe(thumbOut);
        });
        writePromises.push(p);
        return;
      }

      fileStream.resume();
    });

    bb.on('error', () => {
      cleanup();
      if (!res.headersSent) {
        res.status(400).json({ error: 'Gagal memproses aliran file.' });
      }
    });

    bb.on('finish', async () => {
      try {
        await Promise.all(writePromises);
      } catch {
        cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: 'Gagal menyimpan file ke penyimpanan cepat.' });
        }
        return;
      }

      if (rejectedReason || !primarySaved) {
        cleanup();
        if (!res.headersSent) {
          res.status(400).json({ error: rejectedReason || 'Tidak ada file yang dikirim.' });
        }
        return;
      }

      // Verify magic-byte file signature on disk (zero full-file RAM buffering)
      const mainPath = resolveUserFile(uid, storedName);
      if (!mainPath || !isRegularSafeFile(mainPath)) {
        cleanup();
        if (!res.headersSent) {
          res.status(400).json({ error: 'File unggahan tidak dapat diverifikasi.' });
        }
        return;
      }
      const sigError = await verifyUploadedFileSignature(mainPath, ext);
      if (sigError) {
        cleanup();
        if (!res.headersSent) {
          res.status(400).json({ error: sigError });
        }
        return;
      }

      // Verify thumbnail is genuinely WebP; silently drop if invalid
      if (thumbName) {
        const thumbPath = resolveUserFile(uid, thumbName);
        const validThumb = thumbPath && isRegularSafeFile(thumbPath)
          ? isValidWebpHeader(await readFilePrefix(thumbPath, 16))
          : false;
        if (!validThumb) {
          if (thumbPath) fs.promises.unlink(thumbPath).catch(() => {});
          thumbName = '';
        }
      }

      // Enforce per-account storage quota
      const usage = await getUserStorageUsage(uid);
      if (usage.usedBytes > MAX_USER_STORAGE_BYTES) {
        cleanup();
        if (!res.headersSent) {
          res.status(413).json({
            error: `Kuota penyimpanan akun (${USER_STORAGE_QUOTA_MB} MB) telah penuh. Hapus file lama di Tempat Sampah terlebih dahulu.`,
          });
        }
        return;
      }

      const uploadMs = Math.max(1, Math.min(600000, Date.now() - startedAt));
      const exp = Date.now() + SIGN_TTL_MS;
      const sig = signFileToken(uid, storedName, exp);
      const thumbSig = thumbName ? signFileToken(uid, thumbName, exp) : '';

      res.status(201).json({
        fileId,
        name: origName,
        storedName,
        thumbName,
        mimeType,
        ext,
        sizeBytes,
        uploadMs,
        url: `/api/files/${encodeURIComponent(uid)}/${encodeURIComponent(storedName)}?exp=${exp}&sig=${sig}`,
        thumbUrl: thumbName
          ? `/api/files/${encodeURIComponent(uid)}/${encodeURIComponent(thumbName)}?exp=${exp}&sig=${thumbSig}`
          : '',
      });
    });

    req.pipe(bb);
  });

  // Mint short-lived signed URLs in batch for fast native <img> & PDF rendering
  app.post(
    '/api/files/sign',
    rateLimitMiddleware('sign', 120, 5 * 60 * 1000),
    express.json({ limit: '100kb' }),
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Format permintaan tidak valid.' });
        return;
      }
      const rawNames = Array.isArray(req.body.storedNames) ? req.body.storedNames : [];
      const exp = Date.now() + SIGN_TTL_MS;
      const urls: Record<string, string> = {};

      for (const item of rawNames.slice(0, 200)) {
        if (typeof item !== 'string' || !SAFE_STORED_RE.test(item) || item.includes('..')) continue;
        const resolved = resolveUserFile(uid, item);
        if (!resolved || !isRegularSafeFile(resolved)) continue;
        const sig = signFileToken(uid, item, exp);
        urls[item] = `/api/files/${encodeURIComponent(uid)}/${encodeURIComponent(item)}?exp=${exp}&sig=${sig}`;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({ urls, exp });
    }
  );

  // Serve file strictly scoped to owner (via HMAC signature or Bearer token)
  app.get(
    '/api/files/:uid/:storedName',
    rateLimitMiddleware('fileGet', 400, 5 * 60 * 1000),
    async (req: Request, res: Response) => {
    const uid = String(req.params.uid || '');
    const storedName = String(req.params.storedName || '');
    const filePath = resolveUserFile(uid, storedName);
    if (!filePath) {
      res.status(400).json({ error: 'Permintaan file tidak valid.' });
      return;
    }

    const expRaw = typeof req.query.exp === 'string' ? req.query.exp : '';
    const sigRaw = typeof req.query.sig === 'string' ? req.query.sig : '';
    const sigValid = verifyFileToken(uid, storedName, expRaw, sigRaw);

    if (!sigValid) {
      const bearerUid = await verifyBearerToken(req.headers.authorization);
      if (bearerUid !== uid) {
        res.status(403).json({ error: 'Akses file ditolak.' });
        return;
      }
    }

    if (!isRegularSafeFile(filePath)) {
      res.status(404).json({ error: 'File tidak ditemukan.' });
      return;
    }

    const ext = getExt(storedName);
    const mime = EXT_MIME_MAP[ext] || 'application/octet-stream';
    const isDownload = req.query.download === '1' || !INLINE_SAFE_EXTS.has(ext);
    const requestedName = typeof req.query.name === 'string' ? req.query.name : storedName;

    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader(
      'Content-Disposition',
      buildContentDisposition(isDownload ? 'attachment' : 'inline', requestedName)
    );

    res.sendFile(filePath, { dotfiles: 'deny' });
  });

  // Delete original file + optional thumbnail from disk
  app.delete(
    '/api/files/:storedName',
    rateLimitMiddleware('fileDelete', 60, 5 * 60 * 1000),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
    const uid = req.uid!;
    const storedName = String(req.params.storedName || '');
    const thumbName = typeof req.query.thumb === 'string' ? req.query.thumb : '';

    const mainPath = resolveUserFile(uid, storedName);
    if (!mainPath) {
      res.status(400).json({ error: 'Nama file tidak valid.' });
      return;
    }

    await fs.promises.unlink(mainPath).catch(() => {});
    if (thumbName) {
      const thumbPath = resolveUserFile(uid, thumbName);
      if (thumbPath) {
        await fs.promises.unlink(thumbPath).catch(() => {});
      }
    }

    res.json({ ok: true });
  });

  // Authenticated streaming ZIP archive for a week or date folder
  app.post(
    '/api/files/zip',
    rateLimitMiddleware('zip', 20, 5 * 60 * 1000),
    express.json({ limit: '200kb' }),
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Format permintaan ZIP tidak valid.' });
        return;
      }
      const archiveName = typeof req.body.archiveName === 'string' ? req.body.archiveName : 'dhims-arsip';
      const rawItems = Array.isArray(req.body.items) ? req.body.items : [];
      const items = rawItems.map((it: Record<string, unknown>) => ({
        storedName: typeof it?.storedName === 'string' ? it.storedName : '',
        name: typeof it?.name === 'string' ? it.name : '',
        folder: typeof it?.folder === 'string' ? it.folder : '',
      }));
      streamZipResponse(res, uid, archiveName, items);
    }
  );

  // Owner: inspect disk storage usage, quota, and signing-secret persistence status
  app.get(
    '/api/storage/usage',
    rateLimitMiddleware('storageRead', 60, 5 * 60 * 1000),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      const usage = await getUserStorageUsage(uid);
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        usedBytes: usage.usedBytes,
        quotaBytes: MAX_USER_STORAGE_BYTES,
        fileCount: usage.fileCount,
        persistentSecret: HAS_PERSISTENT_SIGN_SECRET,
      });
    }
  );

  // Owner: preview or delete orphan disk files not referenced by Firestore (caller includes trashed files!)
  app.post(
    '/api/files/cleanup-orphans',
    rateLimitMiddleware('storageWrite', 20, 10 * 60 * 1000),
    express.json({ limit: '500kb' }),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Format permintaan tidak valid.' });
        return;
      }
      const userDir = resolveUserDir(uid);
      if (!userDir) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }
      const dryRun = Boolean(req.body.dryRun);
      const rawRefs = Array.isArray(req.body.referencedNames) ? req.body.referencedNames : [];
      const referenced = new Set<string>();
      for (const r of rawRefs.slice(0, 10_000)) {
        if (typeof r === 'string' && SAFE_STORED_RE.test(r) && !r.includes('..')) {
          referenced.add(r);
        }
      }

      let entries: string[] = [];
      try {
        entries = await fs.promises.readdir(userDir);
      } catch {
        res.json({ orphanCount: 0, reclaimedBytes: 0, deletedCount: 0, dryRun });
        return;
      }

      const now = Date.now();
      let orphanCount = 0;
      let reclaimedBytes = 0;
      let deletedCount = 0;

      for (const name of entries) {
        if (!SAFE_STORED_RE.test(name) || name.includes('..')) continue;
        if (referenced.has(name)) continue;
        const p = resolveUserFile(uid, name);
        if (!p) continue;
        try {
          const stat = await fs.promises.lstat(p);
          if (stat.isSymbolicLink() || !stat.isFile()) continue;
          if (now - stat.mtimeMs < ORPHAN_GRACE_MS) continue;
          orphanCount += 1;
          reclaimedBytes += stat.size;
          if (!dryRun) {
            await fs.promises.unlink(p);
            deletedCount += 1;
          }
        } catch {
          // ignore race
        }
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({ orphanCount, reclaimedBytes, deletedCount, dryRun });
    }
  );

  // Owner: attach a verified WebP thumbnail to an existing stored raster file (e.g. after legacy import)
  app.post(
    '/api/files/:storedName/thumb',
    rateLimitMiddleware('upload', 120, 10 * 60 * 1000),
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      const storedName = String(req.params.storedName || '');
      const mainPath = resolveUserFile(uid, storedName);
      if (!mainPath || !isRegularSafeFile(mainPath)) {
        res.status(404).json({ error: 'File utama tidak ditemukan.' });
        return;
      }
      const dotIdx = storedName.lastIndexOf('.');
      const stem = dotIdx > 0 ? storedName.slice(0, dotIdx) : storedName;
      if (!/^[a-zA-Z0-9_-]{4,128}$/.test(stem)) {
        res.status(400).json({ error: 'Nama file utama tidak valid.' });
        return;
      }
      const thumbName = `${stem}_thumb.webp`;
      const thumbPath = resolveUserFile(uid, thumbName);
      if (!thumbPath) {
        res.status(400).json({ error: 'Tujuan thumbnail tidak valid.' });
        return;
      }

      let bb: ReturnType<typeof busboy>;
      try {
        bb = busboy({
          headers: req.headers,
          limits: { files: 1, fields: 2, fileSize: MAX_THUMB_BYTES },
        });
      } catch {
        res.status(400).json({ error: 'Format unggahan thumbnail tidak valid.' });
        return;
      }

      let saved = false;
      let overflow = false;
      let writePromise: Promise<void> | null = null;
      const cleanup = () => {
        fs.promises.unlink(thumbPath).catch(() => {});
      };

      bb.on('file', (fieldName, stream) => {
        if (fieldName !== 'thumb' || saved) {
          stream.resume();
          return;
        }
        saved = true;
        let bytes = 0;
        const out = fs.createWriteStream(thumbPath);
        writePromise = new Promise<void>((resolve, reject) => {
          stream.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > MAX_THUMB_BYTES) {
              overflow = true;
              out.destroy();
              resolve();
            }
          });
          stream.on('limit', () => {
            overflow = true;
            out.destroy();
            resolve();
          });
          stream.on('error', (err) => {
            out.destroy();
            reject(err);
          });
          out.on('error', reject);
          out.on('finish', resolve);
          stream.pipe(out);
        });
      });

      bb.on('error', () => {
        cleanup();
        if (!res.headersSent) res.status(400).json({ error: 'Gagal memproses thumbnail.' });
      });

      bb.on('finish', async () => {
        try {
          if (writePromise) await writePromise;
        } catch {
          cleanup();
          if (!res.headersSent) res.status(500).json({ error: 'Gagal menyimpan thumbnail.' });
          return;
        }
        if (!saved || overflow || !isRegularSafeFile(thumbPath)) {
          cleanup();
          if (!res.headersSent) res.status(400).json({ error: 'Thumbnail tidak valid atau melebihi 2 MB.' });
          return;
        }
        const valid = isValidWebpHeader(await readFilePrefix(thumbPath, 16));
        if (!valid) {
          cleanup();
          if (!res.headersSent) res.status(400).json({ error: 'Format thumbnail wajib WebP yang valid.' });
          return;
        }
        const exp = Date.now() + SIGN_TTL_MS;
        const sig = signFileToken(uid, thumbName, exp);
        res.status(201).json({
          thumbName,
          thumbUrl: `/api/files/${encodeURIComponent(uid)}/${encodeURIComponent(thumbName)}?exp=${exp}&sig=${sig}`,
        });
      });

      req.pipe(bb);
    }
  );

  // Owner: full workspace backup export (dhims-backup.json + all referenced files inside one streaming ZIP)
  app.post(
    '/api/backup/export',
    rateLimitMiddleware('backupExport', 10, 10 * 60 * 1000),
    express.json({ limit: '5mb' }),
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Format data backup tidak valid.' });
        return;
      }
      const backupObj = isPlainObject(req.body.backup) ? req.body.backup : {};
      const rawFiles = Array.isArray(req.body.files) ? req.body.files : [];

      const dateStamp = new Date().toISOString().slice(0, 10);
      const zipName = sanitizeZipFilename(`dhims-backup-${dateStamp}`);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      res.setHeader('Content-Disposition', buildContentDisposition('attachment', zipName));

      const archive = new ZipArchive({ zlib: { level: 5 } });
      archive.on('error', () => {
        if (!res.headersSent) {
          res.status(500).json({ error: 'Gagal membuat arsip backup ZIP.' });
        } else {
          res.end();
        }
      });
      archive.pipe(res);

      const jsonContent = JSON.stringify(
        {
          format: 'dhims-backup',
          version: 1,
          exportedAt: new Date().toISOString(),
          ...backupObj,
        },
        null,
        2
      );
      archive.append(jsonContent, { name: 'dhims-backup.json' });

      const addedStored = new Set<string>();
      for (const item of rawFiles.slice(0, MAX_BACKUP_ITEMS)) {
        if (!isPlainObject(item)) continue;
        const storedName = typeof item.storedName === 'string' ? item.storedName : '';
        if (!storedName || addedStored.has(storedName)) continue;
        const filePath = resolveUserFile(uid, storedName);
        if (!filePath || !isRegularSafeFile(filePath)) continue;
        addedStored.add(storedName);
        archive.file(filePath, { name: `files/${storedName}` });
      }

      void archive.finalize();
    }
  );

  // Owner: import a .dhims backup ZIP or any plain ZIP archive of design files safely
  app.post(
    '/api/backup/import-zip',
    rateLimitMiddleware('backupImport', 10, 10 * 60 * 1000),
    requireAuth,
    (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      const userDir = resolveUserDir(uid);
      if (!userDir) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }
      ensureDir(userDir);
      ensureDir(TEMP_ROOT);

      const tmpZipPath = path.resolve(TEMP_ROOT, `${crypto.randomBytes(16).toString('hex')}.zip`);
      let bb: ReturnType<typeof busboy>;
      try {
        bb = busboy({
          headers: req.headers,
          limits: { files: 1, fields: 2, fileSize: MAX_BACKUP_ZIP_BYTES },
        });
      } catch {
        res.status(400).json({ error: 'Format unggahan ZIP tidak valid.' });
        return;
      }

      let gotFile = false;
      let overflow = false;
      let writePromise: Promise<void> | null = null;
      const cleanupTmp = () => {
        fs.promises.unlink(tmpZipPath).catch(() => {});
      };

      bb.on('file', (fieldName, stream) => {
        if (fieldName !== 'zip' || gotFile) {
          stream.resume();
          return;
        }
        gotFile = true;
        let bytes = 0;
        const out = fs.createWriteStream(tmpZipPath);
        writePromise = new Promise<void>((resolve, reject) => {
          stream.on('data', (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > MAX_BACKUP_ZIP_BYTES) {
              overflow = true;
              out.destroy();
              resolve();
            }
          });
          stream.on('limit', () => {
            overflow = true;
            out.destroy();
            resolve();
          });
          stream.on('error', (err) => {
            out.destroy();
            reject(err);
          });
          out.on('error', reject);
          out.on('finish', resolve);
          stream.pipe(out);
        });
      });

      bb.on('error', () => {
        cleanupTmp();
        if (!res.headersSent) res.status(400).json({ error: 'Gagal menerima berkas ZIP.' });
      });

      bb.on('finish', async () => {
        const createdStoredPaths: string[] = [];
        try {
          if (writePromise) await writePromise;
          if (!gotFile || overflow || !isRegularSafeFile(tmpZipPath)) {
            res.status(400).json({ error: overflow ? 'Ukuran arsip ZIP melebihi 250 MB.' : 'Berkas ZIP tidak ditemukan.' });
            return;
          }
          const zipSigErr = await verifyUploadedFileSignature(tmpZipPath, 'zip');
          if (zipSigErr) {
            res.status(400).json({ error: zipSigErr });
            return;
          }

          const zipBuf = await fs.promises.readFile(tmpZipPath);
          const entries = parseZipCentralDirectory(zipBuf, {
            maxEntries: 300,
            maxEntryBytes: MAX_FILE_BYTES,
            maxTotalBytes: 500 * 1024 * 1024,
          });

          const usage = await getUserStorageUsage(uid);
          let runningBytes = usage.usedBytes;

          let backupMeta: Record<string, unknown> | null = null;
          const storedByZipName = new Map<string, { fileId: string; storedName: string; ext: string; mimeType: string; sizeBytes: number }>();
          const extractedFiles: Array<{
            fileId: string;
            origEntryName: string;
            name: string;
            subfolder: string;
            storedName: string;
            mimeType: string;
            ext: string;
            sizeBytes: number;
          }> = [];
          const skipped: string[] = [];

          // Parse dhims-backup.json first if present
          const manifestEntry = entries.find((e) => e.entryName === 'dhims-backup.json');
          if (manifestEntry && manifestEntry.uncompressedSize <= 10 * 1024 * 1024) {
            try {
              const rawJson = extractZipEntryBuffer(zipBuf, manifestEntry, 10 * 1024 * 1024).toString('utf8');
              const parsed = JSON.parse(rawJson);
              if (isPlainObject(parsed) && parsed.format === 'dhims-backup') {
                backupMeta = parsed;
              }
            } catch {
              // treat as plain ZIP if manifest unreadable
            }
          }

          const todayStr = new Date().toISOString().slice(0, 10);
          for (const entry of entries) {
            if (entry.entryName === 'dhims-backup.json') continue;
            const rawBase = path.basename(entry.entryName);
            const ext = getExt(rawBase);
            if (!ext || !ALLOWED_EXTS.has(ext)) {
              skipped.push(rawBase);
              continue;
            }
            if (runningBytes + entry.uncompressedSize > MAX_USER_STORAGE_BYTES) {
              skipped.push(`${rawBase} (kuota penuh)`);
              continue;
            }

            const data = extractZipEntryBuffer(zipBuf, entry, MAX_FILE_BYTES);
            const fileId = crypto.randomBytes(12).toString('hex');
            const newStoredName = `${fileId}.${ext}`;
            const destPath = resolveUserFile(uid, newStoredName);
            if (!destPath) continue;

            await fs.promises.writeFile(destPath, data);
            const sigErr = await verifyUploadedFileSignature(destPath, ext);
            if (sigErr) {
              await fs.promises.unlink(destPath).catch(() => {});
              skipped.push(`${rawBase} (format tidak valid)`);
              continue;
            }

            createdStoredPaths.push(destPath);
            runningBytes += data.length;
            const mimeType = EXT_MIME_MAP[ext] || 'application/octet-stream';
            storedByZipName.set(entry.entryName, {
              fileId,
              storedName: newStoredName,
              ext,
              mimeType,
              sizeBytes: data.length,
            });

            if (!entry.entryName.startsWith('files/')) {
              const dirPart = path.posix.dirname(entry.entryName);
              const subfolder = dirPart === '.' ? '' : normalizeImportSubfolder(dirPart);
              extractedFiles.push({
                fileId,
                origEntryName: entry.entryName,
                name: sanitizeDisplayName(rawBase),
                subfolder,
                storedName: newStoredName,
                mimeType,
                ext,
                sizeBytes: data.length,
              });
            }
          }

          // Remap backup manifest files to newly generated storedNames if this was a .dhims backup ZIP
          let restoredBackup: {
            profile?: Record<string, unknown>;
            tasks: Array<Record<string, unknown>>;
            folders: Array<Record<string, unknown>>;
            weeklyNotes: Array<Record<string, unknown>>;
            files: Array<Record<string, unknown>>;
          } | null = null;

          if (backupMeta) {
            const rawMetaFiles = Array.isArray(backupMeta.files) ? backupMeta.files : [];
            const mappedFiles: Array<Record<string, unknown>> = [];
            for (const f of rawMetaFiles.slice(0, MAX_BACKUP_ITEMS)) {
              if (!isPlainObject(f)) continue;
              const oldStored = typeof f.storedName === 'string' ? f.storedName : '';
              const mapped = storedByZipName.get(`files/${oldStored}`);
              if (!mapped) continue;
              mappedFiles.push({
                fileId: mapped.fileId,
                name: sanitizeDisplayName(typeof f.name === 'string' ? f.name : oldStored),
                storedName: mapped.storedName,
                thumbName: '',
                category: sanitizeCleanText(f.category, 40) || 'Umum',
                mimeType: mapped.mimeType,
                ext: mapped.ext,
                sizeBytes: mapped.sizeBytes,
                date: typeof f.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f.date) ? f.date : todayStr,
                subfolder: normalizeImportSubfolder(f.subfolder),
                taskId: sanitizeCleanText(f.taskId, 128),
              });
            }
            restoredBackup = {
              profile: isPlainObject(backupMeta.profile) ? backupMeta.profile : undefined,
              tasks: Array.isArray(backupMeta.tasks) ? backupMeta.tasks.filter(isPlainObject).slice(0, 2000) : [],
              folders: Array.isArray(backupMeta.folders) ? backupMeta.folders.filter(isPlainObject).slice(0, 1000) : [],
              weeklyNotes: Array.isArray(backupMeta.weeklyNotes) ? backupMeta.weeklyNotes.filter(isPlainObject).slice(0, 500) : [],
              files: mappedFiles,
            };
          }

          res.setHeader('Cache-Control', 'no-store');
          res.status(201).json({
            mode: restoredBackup ? 'dhims-backup' : 'plain-zip',
            restoredBackup,
            extractedFiles,
            skippedCount: skipped.length,
            skipped: skipped.slice(0, 20),
          });
        } catch (err) {
          for (const p of createdStoredPaths) {
            await fs.promises.unlink(p).catch(() => {});
          }
          if (!res.headersSent) {
            res.status(400).json({ error: err instanceof Error ? err.message : 'Gagal membaca arsip ZIP.' });
          }
        } finally {
          cleanupTmp();
        }
      });

      req.pipe(bb);
    }
  );

  // Owner: list active weekly report share links & latest client feedback
  app.get(
    '/api/shares/mine',
    rateLimitMiddleware('shareRead', 120, 5 * 60 * 1000),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      const records = await listSharesByOwner(uid);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ shares: records.map(toPublicShareResponse) });
    }
  );

  // Owner: create or refresh a shareable weekly report snapshot
  app.post(
    '/api/shares',
    rateLimitMiddleware('shareWrite', 30, 10 * 60 * 1000),
    express.json({ limit: '400kb' }),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      if (!isPlainObject(req.body) || !isPlainObject(req.body.week)) {
        res.status(400).json({ error: 'Format data laporan tidak valid.' });
        return;
      }
      const week = req.body.week;
      const weekKey = sanitizeCleanText(week.weekKey, 80);
      if (!weekKey || !/^[a-zA-Z0-9_-]{2,80}$/.test(weekKey)) {
        res.status(400).json({ error: 'Identitas minggu tidak valid.' });
        return;
      }

      const rawFiles = Array.isArray(req.body.files) ? req.body.files : [];
      const cleanFiles: StoredShareFile[] = [];
      for (const f of rawFiles.slice(0, MAX_SHARE_FILES)) {
        if (!isPlainObject(f)) continue;
        const storedName = typeof f.storedName === 'string' ? f.storedName : '';
        if (!SAFE_STORED_RE.test(storedName) || storedName.includes('..')) continue;
        const resolvedMain = resolveUserFile(uid, storedName);
        if (!resolvedMain || !isRegularSafeFile(resolvedMain)) continue;

        let thumbName = '';
        if (typeof f.thumbName === 'string' && SAFE_STORED_RE.test(f.thumbName) && !f.thumbName.includes('..')) {
          const resolvedThumb = resolveUserFile(uid, f.thumbName);
          if (resolvedThumb && isRegularSafeFile(resolvedThumb)) {
            thumbName = f.thumbName;
          }
        }
        cleanFiles.push({
          id: sanitizeCleanText(f.id, 80) || crypto.randomBytes(6).toString('hex'),
          name: sanitizeDisplayName(typeof f.name === 'string' ? f.name : storedName),
          storedName,
          thumbName,
          category: sanitizeCleanText(f.category, 60) || 'Umum',
          ext: sanitizeCleanText(f.ext, 16).toLowerCase().replace(/[^a-z0-9]/g, ''),
          sizeBytes: Math.max(0, Math.min(MAX_FILE_BYTES, Number(f.sizeBytes) || 0)),
          date: sanitizeCleanText(f.date, 20),
        });
      }

    const rawTasks = Array.isArray(req.body?.tasks) ? req.body.tasks : [];
    const cleanTasks: StoredShareTask[] = [];
    for (const t of rawTasks.slice(0, MAX_SHARE_TASKS)) {
      const status =
        t?.status === 'done' || t?.status === 'in_progress' || t?.status === 'todo' ? t.status : 'todo';
      cleanTasks.push({
        id: sanitizeCleanText(t?.id, 80) || crypto.randomBytes(6).toString('hex'),
        title: sanitizeCleanText(t?.title, 180) || 'Tugas',
        category: sanitizeCleanText(t?.category, 60) || 'Umum',
        status,
        date: sanitizeCleanText(t?.date, 20),
      });
    }

    const existingList = await listSharesByOwner(uid);
    const existing = existingList.find((s) => s.weekKey === weekKey);
    if (!existing && existingList.length >= MAX_SHARES_PER_OWNER) {
      res.status(400).json({
        error: `Batas maksimal ${MAX_SHARES_PER_OWNER} tautan aktif tercapai. Cabut tautan lama terlebih dahulu.`,
      });
      return;
    }
    const nowIso = new Date().toISOString();

    // Optional expiry date (null/empty clears expiry)
    let expiresAt: string | null = existing?.expiresAt || null;
    if (Object.prototype.hasOwnProperty.call(req.body, 'expiresAt')) {
      const rawExp = req.body.expiresAt;
      if (rawExp === null || rawExp === '') {
        expiresAt = null;
      } else {
        const parsedExp = sanitizeExpiresAt(rawExp);
        if (!parsedExp) {
          res.status(400).json({ error: 'Format tanggal kedaluwarsa tidak valid.' });
          return;
        }
        expiresAt = parsedExp;
      }
    }

    // Optional PIN protection (hashed with scrypt + random salt; never logged or returned)
    let pinSalt = existing?.pinSalt;
    let pinHash = existing?.pinHash;
    if (req.body.clearPin === true) {
      pinSalt = undefined;
      pinHash = undefined;
    } else if (typeof req.body.pin === 'string' && req.body.pin.trim().length > 0) {
      const validPin = validateSharePinFormat(req.body.pin);
      if (!validPin) {
        res.status(400).json({ error: 'PIN proteksi harus terdiri dari 4 hingga 24 karakter.' });
        return;
      }
      const hashed = hashSharePin(validPin);
      pinSalt = hashed.pinSalt;
      pinHash = hashed.pinHash;
    }

    const record: StoredShare = {
      token: existing ? existing.token : crypto.randomBytes(18).toString('base64url'),
      ownerId: uid,
      weekKey,
      workspaceName: sanitizeCleanText(req.body?.workspaceName, 100) || '.dhims Studio',
      weekLabel: sanitizeCleanText(week?.label, 60) || 'Minggu',
      rangeLabel: sanitizeCleanText(week?.rangeLabel, 100),
      days: Math.max(1, Math.min(31, Math.round(Number(week?.days) || 7))),
      note: sanitizeCleanText(req.body?.note, 4000),
      files: cleanFiles,
      tasks: cleanTasks,
      status: existing ? existing.status : 'pending',
      feedback: existing ? existing.feedback : [],
      expiresAt,
      pinSalt,
      pinHash,
      createdAt: existing ? existing.createdAt : nowIso,
      updatedAt: nowIso,
    };

    await writeShareAtomic(record);
    res.status(existing ? 200 : 201).json({ share: toPublicShareResponse(record) });
  });

  // Owner: revoke a shareable link
  app.delete(
    '/api/shares/:token',
    rateLimitMiddleware('shareWrite', 30, 10 * 60 * 1000),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
    const uid = req.uid!;
    const token = String(req.params.token || '');
    const record = await readShare(token);
    if (!record) {
      res.status(404).json({ error: 'Tautan tidak ditemukan.' });
      return;
    }
    if (record.ownerId !== uid) {
      res.status(403).json({ error: 'Anda tidak memiliki akses untuk mencabut tautan ini.' });
      return;
    }
    const target = resolveSharePath(token);
    if (target) {
      await fs.promises.unlink(target).catch(() => {});
    }
    res.json({ ok: true });
  });

  // Public read-only weekly report gallery (supports optional expiry & PIN)
  app.get(
    '/api/shares/:token',
    rateLimitMiddleware('shareRead', 120, 5 * 60 * 1000),
    async (req: Request, res: Response) => {
      const token = String(req.params.token || '');
      const record = await readShare(token);
      if (!record) {
        res.status(404).json({ error: 'Tautan laporan tidak ditemukan atau sudah dicabut.' });
        return;
      }
      if (isShareExpired(record.expiresAt)) {
        res.status(410).json({ error: 'Tautan laporan ini sudah kedaluwarsa.', expired: true });
        return;
      }
      if (record.pinHash && record.pinSalt) {
        const providedPin = typeof req.headers['x-share-pin'] === 'string' ? req.headers['x-share-pin'] : '';
        if (!providedPin) {
          res.status(401).json({
            error: 'PIN diperlukan untuk membuka laporan ini.',
            requiresPin: true,
            weekLabel: record.weekLabel,
            workspaceName: record.workspaceName,
          });
          return;
        }
        const pinKey = `${getClientIp(req)}:${token}`;
        if (!checkSharePinRate(pinKey)) {
          res.status(429).json({
            error: 'Terlalu banyak percobaan PIN. Silakan tunggu 10 menit lagi.',
            requiresPin: true,
          });
          return;
        }
        if (!verifySharePin(providedPin, record.pinSalt, record.pinHash)) {
          res.status(401).json({
            error: 'PIN salah. Silakan periksa kembali kode akses dari desainer.',
            requiresPin: true,
            weekLabel: record.weekLabel,
            workspaceName: record.workspaceName,
          });
          return;
        }
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ share: toPublicShareResponse(record) });
    }
  );

  // Public client ZIP download for shared report (enforces expiry & PIN)
  app.get(
    '/api/shares/:token/zip',
    rateLimitMiddleware('zip', 20, 5 * 60 * 1000),
    async (req: Request, res: Response) => {
      const token = String(req.params.token || '');
      const record = await readShare(token);
      if (!record) {
        res.status(404).json({ error: 'Tautan laporan tidak ditemukan atau sudah dicabut.' });
        return;
      }
      if (isShareExpired(record.expiresAt)) {
        res.status(410).json({ error: 'Tautan laporan ini sudah kedaluwarsa.' });
        return;
      }
      if (record.pinHash && record.pinSalt) {
        const headerPin = typeof req.headers['x-share-pin'] === 'string' ? req.headers['x-share-pin'] : '';
        const queryPin = typeof req.query.pin === 'string' ? req.query.pin : '';
        const providedPin = headerPin || queryPin;
        const pinKey = `${getClientIp(req)}:${token}`;
        if (!providedPin || !checkSharePinRate(pinKey) || !verifySharePin(providedPin, record.pinSalt, record.pinHash)) {
          res.status(401).json({ error: 'PIN diperlukan atau tidak sesuai untuk mengunduh arsip ini.' });
          return;
        }
      }
      const archiveName = `dhims-${record.weekLabel.toLowerCase().replace(/\s+/g, '-')}`;
      streamZipResponse(
        res,
        record.ownerId,
        archiveName,
        record.files.map((f) => ({ storedName: f.storedName, name: f.name, folder: f.category }))
      );
    }
  );

  // Public client comment & approval submission (enforces expiry, PIN, optional file target)
  app.post('/api/shares/:token/feedback', express.json({ limit: '30kb' }), async (req: Request, res: Response) => {
    const token = String(req.params.token || '');
    const ip = getClientIp(req);
    if (!checkFeedbackRate(ip)) {
      res.status(429).json({ error: 'Terlalu banyak kiriman dalam waktu singkat. Coba beberapa menit lagi.' });
      return;
    }
    if (!isPlainObject(req.body)) {
      res.status(400).json({ error: 'Format tanggapan tidak valid.' });
      return;
    }
    const record = await readShare(token);
    if (!record) {
      res.status(404).json({ error: 'Tautan laporan tidak ditemukan atau sudah dicabut.' });
      return;
    }
    if (isShareExpired(record.expiresAt)) {
      res.status(410).json({ error: 'Tautan laporan ini sudah kedaluwarsa.' });
      return;
    }
    if (record.pinHash && record.pinSalt) {
      const headerPin = typeof req.headers['x-share-pin'] === 'string' ? req.headers['x-share-pin'] : '';
      const bodyPin = typeof req.body.pin === 'string' ? req.body.pin : '';
      const providedPin = headerPin || bodyPin;
      const pinKey = `${ip}:${token}`;
      if (!providedPin || !checkSharePinRate(pinKey) || !verifySharePin(providedPin, record.pinSalt, record.pinHash)) {
        res.status(401).json({ error: 'PIN diperlukan atau tidak sesuai untuk mengirim tanggapan.' });
        return;
      }
    }

    const author = sanitizeCleanText(req.body?.author, 80);
    const comment = sanitizeCleanText(req.body?.comment, 1200);
    const rawStatus = typeof req.body?.status === 'string' ? req.body.status : record.status;
    const status = SHARE_STATUSES.has(rawStatus)
      ? (rawStatus as 'pending' | 'approved' | 'revision')
      : record.status;

    if (!author) {
      res.status(400).json({ error: 'Mohon isi nama Anda terlebih dahulu.' });
      return;
    }
    if (!comment && status === 'pending') {
      res.status(400).json({ error: 'Mohon tuliskan komentar atau pilih status peninjauan.' });
      return;
    }
    if (record.feedback.length >= MAX_SHARE_COMMENTS) {
      res.status(400).json({ error: 'Batas jumlah komentar untuk laporan ini sudah tercapai.' });
      return;
    }

    // Optional per-file comment target verified against snapshot files
    let fileId: string | undefined;
    let fileName: string | undefined;
    if (typeof req.body?.fileId === 'string' && req.body.fileId.trim()) {
      const match = record.files.find((f) => f.id === req.body.fileId.trim());
      if (match) {
        fileId = match.id;
        fileName = match.name;
      }
    }

    const item: StoredShareFeedback = {
      id: crypto.randomBytes(6).toString('hex'),
      author,
      status,
      comment,
      ...(fileId ? { fileId, fileName } : {}),
      createdAt: new Date().toISOString(),
    };

    record.feedback.unshift(item);
    record.status = status;
    record.updatedAt = new Date().toISOString();
    await writeShareAtomic(record);

    res.status(201).json({ status: record.status, feedback: record.feedback });
  });

  // Owner: scan legacy export manifest API for safe preview before copying data
  app.post(
    '/api/import/preview',
    rateLimitMiddleware('importPreview', 15, 10 * 60 * 1000),
    express.json({ limit: '50kb' }),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Format permintaan tidak valid.' });
        return;
      }
      const rawBaseUrl = typeof req.body.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
      const rawToken = typeof req.body.token === 'string' ? req.body.token.trim().slice(0, 512) : '';

      if (!rawBaseUrl) {
        res.status(400).json({ error: 'Mohon masukkan URL sistem lama.' });
        return;
      }

      let origin = '';
      let manifestUrl = '';
      try {
        await validateExternalHttpsUrl(rawBaseUrl);
        const normalized = normalizeBaseManifestUrl(rawBaseUrl);
        origin = normalized.origin;
        manifestUrl = normalized.manifestUrl;
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'URL tidak valid.' });
        return;
      }

      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': 'dhims-migrator/1.0',
      };
      if (rawToken) {
        headers.Authorization = `Bearer ${rawToken}`;
      }

      const foldersOut: Array<{ date: string; name: string; path: string; parentPath: string }> = [];
      const folderKeys = new Set<string>();
      const filesOut: Array<{
        id: string;
        name: string;
        category: string;
        date: string;
        subfolder: string;
        ext: string;
        mimeType: string;
        sizeBytes: number;
        downloadUrl: string;
        supported: boolean;
        oversized: boolean;
      }> = [];
      const fileKeys = new Set<string>();
      const tasksOut: Array<{
        id: string;
        title: string;
        category: string;
        status: 'todo' | 'in_progress' | 'done';
        date: string;
      }> = [];
      const taskKeys = new Set<string>();

      let exportedAt = '';
      let cursor: string | null = null;
      let truncated = false;

      const extractUpstreamError = async (resp: globalThis.Response): Promise<string> => {
        try {
          const text = (await resp.text()).slice(0, 2000);
          const json = JSON.parse(text) as { error?: unknown; message?: unknown };
          const raw =
            typeof json?.error === 'string'
              ? json.error
              : typeof json?.message === 'string'
                ? json.message
                : '';
          return sanitizeCleanText(raw, 180);
        } catch {
          return '';
        }
      };

      try {
        for (let page = 0; page < MAX_IMPORT_PAGES; page += 1) {
          const pageUrl = new URL(manifestUrl);
          pageUrl.searchParams.set('limit', '50');
          if (cursor) {
            pageUrl.searchParams.set('cursor', cursor);
          }

          const { response } = await safeExternalFetch(pageUrl.toString(), headers, 20_000, origin);
          if (response.status === 401 || response.status === 403) {
            const upstreamErr = await extractUpstreamError(response);
            res.status(401).json({
              error: upstreamErr
                ? `Token ditolak sistem lama (${response.status}): ${upstreamErr}`
                : 'Token ekspor ditolak oleh sistem lama. Periksa kembali EXPORT_API_TOKEN Anda.',
            });
            return;
          }
          if (response.status === 404) {
            res.status(404).json({
              error: 'Endpoint /api/export/manifest tidak ditemukan di URL tersebut.',
            });
            return;
          }
          if (response.status === 503) {
            const upstreamErr = await extractUpstreamError(response);
            res.status(502).json({
              error: upstreamErr
                ? `Sistem lama (503): ${upstreamErr}`
                : 'API ekspor di sistem lama belum diaktifkan (EXPORT_API_TOKEN belum diisi di sana).',
            });
            return;
          }
          if (!response.ok) {
            const upstreamErr = await extractUpstreamError(response);
            console.warn('[import/preview] upstream non-ok:', response.status, upstreamErr || '(no body)');
            res.status(502).json({
              error: upstreamErr
                ? `Sistem lama error HTTP ${response.status}: ${upstreamErr}`
                : `Sistem lama mengembalikan status HTTP ${response.status}.`,
            });
            return;
          }

          const rawText = await response.text();
          if (rawText.length > 5 * 1024 * 1024) {
            res.status(502).json({ error: 'Respons manifest terlalu besar untuk diproses sekaligus.' });
            return;
          }

          let parsedRaw: unknown;
          try {
            parsedRaw = JSON.parse(rawText);
          } catch {
            res.status(502).json({
              error: 'Respons dari sistem lama bukan JSON manifest yang valid (kemungkinan HTML/halaman login).',
            });
            return;
          }

          if (!isPlainObject(parsedRaw)) {
            res.status(502).json({ error: 'Struktur manifest sistem lama tidak valid.' });
            return;
          }

          // Support both flat manifest { folders, files, tasks } and wrapped { success, data: { ... } }
          const parsed = isPlainObject(parsedRaw.data) ? parsedRaw.data : parsedRaw;

          if (!exportedAt && typeof parsed.exportedAt === 'string') {
            exportedAt = sanitizeCleanText(parsed.exportedAt, 60);
          }

          if (Array.isArray(parsed.folders)) {
            for (const f of parsed.folders) {
              if (!isPlainObject(f) || foldersOut.length >= MAX_IMPORT_FOLDERS) continue;
              const date = normalizeImportDate(f.date);
              const cleanPath = normalizeImportSubfolder(f.path);
              if (!cleanPath) continue;
              const segments = cleanPath.split('/');
              const name = sanitizeCleanText(f.name, 48).replace(/[\\/]/g, '') || segments[segments.length - 1];
              const parentPath = segments.length > 1 ? segments.slice(0, -1).join('/') : '';
              const key = `${date}|${cleanPath.toLowerCase()}`;
              if (folderKeys.has(key)) continue;
              folderKeys.add(key);
              foldersOut.push({ date, name: name.slice(0, 48), path: cleanPath, parentPath });
            }
          }

          if (Array.isArray(parsed.files)) {
            for (const item of parsed.files) {
              if (!isPlainObject(item) || filesOut.length >= MAX_IMPORT_FILES) continue;
              const id = sanitizeCleanText(item.id, 128);
              const rawName = typeof item.name === 'string' ? item.name : '';
              const name = sanitizeDisplayName(rawName || `file-${filesOut.length + 1}`);
              const extFromField = sanitizeCleanText(item.ext, 16).toLowerCase().replace(/[^a-z0-9]/g, '');
              const ext = extFromField || getExt(name);
              const date = normalizeImportDate(item.date);
              const subfolder = normalizeImportSubfolder(item.subfolder);
              const category = sanitizeCleanText(item.category, 40) || 'Umum';
              const sizeBytes = Math.max(0, Math.round(Number(item.sizeBytes) || 0));
              const rawDownload = typeof item.downloadUrl === 'string' ? item.downloadUrl.trim() : '';
              if (!rawDownload) continue;

              let resolvedDownload = '';
              try {
                const candidate = new URL(rawDownload, `${origin}/`);
                if (candidate.protocol !== 'https:' || candidate.origin !== origin) continue;
                resolvedDownload = candidate.pathname + candidate.search;
              } catch {
                continue;
              }

              const dedupKey = id || `${date}|${subfolder}|${name}|${sizeBytes}`;
              if (fileKeys.has(dedupKey)) continue;
              fileKeys.add(dedupKey);

              filesOut.push({
                id: id || crypto.randomBytes(6).toString('hex'),
                name,
                category,
                date,
                subfolder,
                ext,
                mimeType: EXT_MIME_MAP[ext] || 'application/octet-stream',
                sizeBytes,
                downloadUrl: resolvedDownload,
                supported: Boolean(ext && ALLOWED_EXTS.has(ext)),
                oversized: sizeBytes > MAX_FILE_BYTES,
              });
            }
          }

          if (Array.isArray(parsed.tasks)) {
            for (const t of parsed.tasks) {
              if (!isPlainObject(t) || tasksOut.length >= MAX_IMPORT_TASKS) continue;
              const id = sanitizeCleanText(t.id, 128) || crypto.randomBytes(6).toString('hex');
              if (taskKeys.has(id)) continue;
              taskKeys.add(id);
              const status =
                t.status === 'done' || t.status === 'in_progress' || t.status === 'todo' ? t.status : 'todo';
              tasksOut.push({
                id,
                title: sanitizeCleanText(t.title, 160) || 'Tugas Impor',
                category: sanitizeCleanText(t.category, 40) || 'Umum',
                status,
                date: normalizeImportDate(t.date),
              });
            }
          }

          const next = typeof parsed.nextCursor === 'string' && parsed.nextCursor.trim()
            ? parsed.nextCursor.trim().slice(0, 256)
            : null;
          if (!next || next === cursor) {
            break;
          }
          if (page === MAX_IMPORT_PAGES - 1) {
            truncated = true;
          }
          cursor = next;
        }
      } catch (err) {
        const causeCode =
          typeof (err as { cause?: { code?: unknown } })?.cause?.code === 'string'
            ? (err as { cause: { code: string } }).cause.code
            : '';
        console.warn('[import/preview] fetch error:', err instanceof Error ? err.message : err, causeCode);
        const msg =
          err instanceof Error && err.name === 'AbortError'
            ? 'Waktu koneksi ke sistem lama habis.'
            : causeCode
              ? `Koneksi ke sistem lama gagal (${causeCode}).`
              : err instanceof Error
                ? err.message
                : 'Gagal membaca data dari sistem lama.';
        res.status(502).json({ error: msg });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.json({
        sourceOrigin: origin,
        exportedAt,
        folders: foldersOut,
        files: filesOut,
        tasks: tasksOut,
        truncated,
      });
    }
  );

  // Owner: stream-copy one verified file from legacy export API straight into user's disk storage
  app.post(
    '/api/import/file',
    rateLimitMiddleware('importFile', 180, 10 * 60 * 1000),
    express.json({ limit: '50kb' }),
    requireAuth,
    async (req: AuthedRequest, res: Response) => {
      const uid = req.uid!;
      if (!isPlainObject(req.body)) {
        res.status(400).json({ error: 'Format permintaan tidak valid.' });
        return;
      }
      const rawBaseUrl = typeof req.body.baseUrl === 'string' ? req.body.baseUrl.trim() : '';
      const rawDownloadUrl = typeof req.body.downloadUrl === 'string' ? req.body.downloadUrl.trim() : '';
      const rawToken = typeof req.body.token === 'string' ? req.body.token.trim().slice(0, 512) : '';
      const cleanName = sanitizeDisplayName(typeof req.body.name === 'string' ? req.body.name : 'design-file');
      const rawExt = sanitizeCleanText(req.body.ext, 16).toLowerCase().replace(/[^a-z0-9]/g, '');
      const fileExt = rawExt || getExt(cleanName);

      if (!rawBaseUrl || !rawDownloadUrl) {
        res.status(400).json({ error: 'Parameter URL berkas tidak lengkap.' });
        return;
      }
      if (!fileExt || !ALLOWED_EXTS.has(fileExt)) {
        res.status(400).json({ error: `Format file .${fileExt || 'unknown'} tidak didukung.` });
        return;
      }

      const userDir = resolveUserDir(uid);
      if (!userDir) {
        res.status(400).json({ error: 'ID pengguna tidak valid.' });
        return;
      }
      ensureDir(userDir);

      let origin = '';
      let targetUrl = '';
      try {
        const validatedBase = await validateExternalHttpsUrl(rawBaseUrl);
        origin = validatedBase.origin;
        const resolved = new URL(rawDownloadUrl, `${origin}/`);
        if (resolved.protocol !== 'https:' || resolved.origin !== origin) {
          throw new Error('Tautan berkas harus berada pada domain yang sama dengan sistem lama.');
        }
        targetUrl = resolved.toString();
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'URL berkas tidak valid.' });
        return;
      }

      const startedAt = Date.now();
      const fileId = crypto.randomBytes(12).toString('hex');
      const storedName = `${fileId}.${fileExt}`;
      const destPath = resolveUserFile(uid, storedName);
      if (!destPath) {
        res.status(400).json({ error: 'Tujuan penyimpanan tidak valid.' });
        return;
      }

      const headers: Record<string, string> = {
        'User-Agent': 'dhims-migrator/1.0',
      };
      if (rawToken) {
        headers.Authorization = `Bearer ${rawToken}`;
      }

      let sizeBytes = 0;
      const cleanup = () => {
        fs.promises.unlink(destPath).catch(() => {});
      };

      try {
        const { response } = await safeExternalFetch(targetUrl, headers, 120_000, origin);
        if (!response.ok || !response.body) {
          res.status(response.status === 404 ? 404 : 502).json({
            error: response.status === 404 ? 'Berkas tidak ditemukan di sistem lama.' : `Gagal mengunduh berkas (HTTP ${response.status}).`,
          });
          return;
        }

        const contentLen = Number(response.headers.get('content-length') || 0);
        if (contentLen > MAX_FILE_BYTES) {
          res.status(413).json({ error: 'Ukuran berkas melebihi batas maksimal 250 MB.' });
          return;
        }

        const outStream = fs.createWriteStream(destPath);
        const nodeStream = Readable.fromWeb(response.body as unknown as import('stream/web').ReadableStream);
        let overflowed = false;

        await new Promise<void>((resolve, reject) => {
          nodeStream.on('data', (chunk: Buffer) => {
            sizeBytes += chunk.length;
            if (sizeBytes > MAX_FILE_BYTES) {
              overflowed = true;
              nodeStream.destroy();
              outStream.destroy();
              reject(new Error('Ukuran berkas melebihi batas maksimal 250 MB.'));
            }
          });
          nodeStream.on('error', (err) => {
            outStream.destroy();
            reject(err);
          });
          outStream.on('error', reject);
          outStream.on('finish', resolve);
          nodeStream.pipe(outStream);
        });

        if (overflowed) {
          cleanup();
          res.status(413).json({ error: 'Ukuran berkas melebihi batas maksimal 250 MB.' });
          return;
        }

        const sigError = await verifyUploadedFileSignature(destPath, fileExt);
        if (sigError) {
          cleanup();
          res.status(400).json({ error: sigError });
          return;
        }

        const usage = await getUserStorageUsage(uid);
        if (usage.usedBytes > MAX_USER_STORAGE_BYTES) {
          cleanup();
          res.status(413).json({
            error: `Kuota penyimpanan akun (${USER_STORAGE_QUOTA_MB} MB) telah penuh.`,
          });
          return;
        }

        const uploadMs = Math.max(1, Math.min(600000, Date.now() - startedAt));
        const exp = Date.now() + SIGN_TTL_MS;
        const sig = signFileToken(uid, storedName, exp);

        res.setHeader('Cache-Control', 'no-store');
        res.status(201).json({
          fileId,
          name: cleanName,
          storedName,
          thumbName: '',
          mimeType: EXT_MIME_MAP[fileExt] || 'application/octet-stream',
          ext: fileExt,
          sizeBytes,
          uploadMs,
          url: `/api/files/${encodeURIComponent(uid)}/${encodeURIComponent(storedName)}?exp=${exp}&sig=${sig}`,
          thumbUrl: '',
        });
      } catch (err) {
        cleanup();
        const msg =
          err instanceof Error && err.name === 'AbortError'
            ? 'Waktu unduhan berkas habis.'
            : err instanceof Error
              ? err.message
              : 'Gagal menyalin berkas dari sistem lama.';
        if (!res.headersSent) {
          res.status(502).json({ error: msg });
        }
      }
    }
  );

  // Always return JSON 404 for unknown API paths
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint tidak ditemukan.' });
  });

  // Serve Vite in dev mode or built SPA in production
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distDir, {
        dotfiles: 'deny',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'), { dotfiles: 'deny' });
    });
  }

  // Global error handler — never leak stack traces or internal details
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    if (!res.headersSent) {
      if (status === 400 || err instanceof SyntaxError) {
        res.status(400).json({ error: 'Format permintaan tidak valid.' });
        return;
      }
      if (status === 413) {
        res.status(413).json({ error: 'Ukuran permintaan melebihi batas.' });
        return;
      }
      res.status(500).json({ error: 'Terjadi kesalahan pada server.' });
    }
  });

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`.dhims server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start .dhims server:', err);
  process.exit(1);
});
