import express from 'express';
import fs from 'node:fs';
import { auth, asyncHandler } from '../auth.js';
import { upload, sniffUploadedFile } from '../middleware.js';

const router = express.Router();

// POST /api/upload (auth) — single file upload
router.post(
  '/',
  auth,
  upload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) {
      return res.status(400).json({ error: 'Файл не загружен (поле "file")' });
    }
    // Расширение и MIME приходят от клиента и легко подделываются. Проверяем
    // реальные байты: фото должно быть фото, exe под видом png не пройдёт.
    const sniff = sniffUploadedFile(req.file.path, req.file.originalname);
    if (!sniff.ok) {
      // Отклонённый файл не должен оставаться на диске (публичный /uploads).
      try {
        fs.unlinkSync(req.file.path);
      } catch {
        /* ignore */
      }
      return res.status(400).json({ error: sniff.reason || 'Недопустимый файл' });
    }
    // Public URL served by the server's static /uploads mount.
    const url = `/uploads/${req.file.filename}`;
    res.status(201).json({ url, filename: req.file.filename });
  })
);

export default router;
