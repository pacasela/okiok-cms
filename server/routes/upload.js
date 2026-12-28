import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { auth, asyncHandler, extractToken, getUserById, verifyToken } from '../auth.js';
import { upload, sniffUploadedFile } from '../middleware.js';
import {
  privateFilePath, signPrivatePath, storePrivateFile, verifyPrivateSignature,
} from '../lib/privateFiles.js';

const router = express.Router();

const PRIVATE_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
  '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.ogg': 'audio/ogg', '.oga': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
  '.aac': 'audio/aac', '.wav': 'audio/wav', '.weba': 'audio/webm', '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
};

// POST /api/upload (auth) — single public file upload.
router.post(
  '/',
  auth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Файл не загружен (поле "file")' });
    }
    // Проверяем содержимое по сигнатуре, а не доверяем MIME/имени от клиента.
    const sniff = sniffUploadedFile(req.file.path, req.file.originalname);
    if (!sniff.ok) {
      try {
        fs.unlinkSync(req.file.path);
      } catch {
        /* ignore */
      }
      return res.status(400).json({ error: sniff.reason || 'Недопустимый файл' });
    }
    const url = `/uploads/${req.file.filename}`;
    res.status(201).json({ url, filename: req.file.filename });
  })
);

// POST /api/upload/private (auth) — документы верификации и другие приватные
// файлы. В ответе path (стабильный, его сохраняют в БД) и url (для превью).
router.post(
  '/private',
  auth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'Файл не загружен (поле "file")' });
    const sniff = sniffUploadedFile(req.file.path, req.file.originalname);
    if (!sniff.ok) {
      try { fs.unlinkSync(req.file.path); } catch { /* ignore */ }
      return res.status(400).json({ error: sniff.reason || 'Недопустимый файл' });
    }
    const { storedPath } = storePrivateFile(req.file.path, req.file.originalname, req.user.id);
    res.status(201).json({ path: storedPath, url: signPrivatePath(storedPath, 10 * 60) });
  })
);

// GET /api/upload/private/:name?exp=&sig= — приватный файл.
// Доступ: владелец файла или staff по сессии, либо валидная подписанная ссылка
// (её выдаёт API админке приложения, открывающей документ во внешнем браузере).
router.get(
  '/private/:name',
  asyncHandler(async (req, res) => {
    const name = String(req.params.name || '');
    let allowed = verifyPrivateSignature(name, req.query.exp, req.query.sig);

    if (!allowed) {
      const token = extractToken(req);
      if (token) {
        try {
          const payload = verifyToken(token);
          const user = await getUserById(payload.id);
          if (user) {
            const ownerPrefix = name.slice(0, 36);
            allowed =
              ['admin', 'operator', 'senior_operator'].includes(user.role) ||
              ownerPrefix === user.id;
          }
        } catch {
          /* невалидная сессия */
        }
      }
    }
    if (!allowed) return res.status(403).json({ error: 'Нет доступа к файлу' });

    const file = privateFilePath(name);
    if (!file || !fs.existsSync(file)) return res.status(404).json({ error: 'Файл не найден' });

    const mime = PRIVATE_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Content-Type', mime);
    res.setHeader(
      'Content-Disposition',
      /^(image|audio|video)\//.test(mime) || mime === 'application/pdf' ? 'inline' : 'attachment'
    );
    res.setHeader('Cache-Control', 'private, max-age=300');
    fs.createReadStream(file).pipe(res);
  })
);

export default router;
