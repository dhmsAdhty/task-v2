import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import { ZipArchive } from 'archiver';
import busboy from 'busboy';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApps, getApp, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const UPLOAD_ROOT = path.resolve(__dirname, 'data', 'uploads');
const SHARES_ROOT = path.resolve(__dirname, 'data', 'shares');
const MAX_FILE_BYTES = 250 * 1024 * 1024; // 250 MB per design file
const MAX_THUMB_BYTES = 2 * 1024 * 1024; // 2 MB thumbnail
const SIGN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours
const SIGN_SECRET = process.env.FILE_SIGN_SECRET?.trim() || crypto.randomBytes(32).toString('hex');
const SAFE_SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;
const SHARE_STATUSES = new Set(['pending', 'approved', 'revision']);
const MAX_SHARE_FILES = 120;
const MAX_SHARE_TASKS = 200;
const MAX_SHARE_COMMENTS = 100;
const MAX_SHARES_PER_OWNER = 50;
const MAX_ZIP_ITEMS = 200;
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

function buildContentDisposition(disposition: 'inline' | 'attachment', rawName: string): string {
  const cleaned = sanitizeDisplayName(rawName).replace(/[\r\n\0";\\]/g, '_');
  const asciiFallback = cleaned.replace(/[^\x20-\x7e]/g, '_') || 'download';
  const encoded = encodeURIComponent(cleaned).replace(/['()*]/g, (c) =>
    '%' + c.charCodeAt(0).toString(16).toUpperCase()
  );
  return `${disposition}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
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

function sanitizeDisplayName(rawName: string): string {
  const base = path.basename(rawName || 'design-file').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (base || 'design-file').slice(0, 200);
}

function getExt(name: string): string {
  const ext = path.extname(name).toLowerCase().replace('.', '');
  return ext.slice(0, 16);
}

function sanitizeCleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

function sanitizeZipFilename(rawName: string): string {
  const base = sanitizeDisplayName(rawName).replace(/[\\/:*?"<>|]/g, '_');
  const clean = base.replace(/\.zip$/i, '').trim() || 'dhims-arsip';
  return `${clean.slice(0, 80)}.zip`;
}

function sanitizeZipFolder(rawFolder: unknown): string {
  if (typeof rawFolder !== 'string') return '';
  return rawFolder
    .replace(/\\/g, '/')
    .split('/')
    .map((seg) => seg.replace(/[\u0000-\u001f\u007f:*?"<>|]/g, '').trim())
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .slice(0, 5)
    .join('/');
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

  // Public read-only weekly report gallery (no login required)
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
      res.setHeader('Cache-Control', 'no-store');
      res.json({ share: toPublicShareResponse(record) });
    }
  );

  // Public client ZIP download for shared report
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
      const archiveName = `dhims-${record.weekLabel.toLowerCase().replace(/\s+/g, '-')}`;
      streamZipResponse(
        res,
        record.ownerId,
        archiveName,
        record.files.map((f) => ({ storedName: f.storedName, name: f.name, folder: f.category }))
      );
    }
  );

  // Public client comment & approval submission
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

    const item: StoredShareFeedback = {
      id: crypto.randomBytes(6).toString('hex'),
      author,
      status,
      comment,
      createdAt: new Date().toISOString(),
    };

    record.feedback.unshift(item);
    record.status = status;
    record.updatedAt = new Date().toISOString();
    await writeShareAtomic(record);

    res.status(201).json({ status: record.status, feedback: record.feedback });
  });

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
