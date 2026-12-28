import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Centralized error handler.
export function errorHandler(err, req, res, next) {
  console.error('[error]', req.id || '-', err);

  if (err && err.name === 'MulterError') {
    return res.status(400).json({ error: `Ошибка загрузки файла: ${err.message}` });
  }

  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Некорректный JSON' });
  }

  // Ошибки Postgres не должны превращаться в 500 с общим текстом:
  //  22P02 — «invalid input syntax for uuid»: невалидный id в пути/теле;
  //  23503 — нарушение внешнего ключа (чужой/удалённый category_id и т.п.);
  //  23505 — нарушение уникальности (например, slug занят);
  //  23514 — нарушение CHECK (недопустимое значение поля).
  if (err && typeof err.code === 'string') {
    if (err.code === '22P02') return res.status(400).json({ error: 'Некорректный идентификатор' });
    if (err.code === '23503') return res.status(400).json({ error: 'Связанная запись не существует' });
    if (err.code === '23505') return res.status(409).json({ error: 'Такая запись уже существует' });
    if (err.code === '23514') return res.status(400).json({ error: 'Недопустимое значение поля' });
  }

  // Custom "AppError" with status code. AttributeValidationError carries a
  // per-field list so the wizard can highlight exact inputs after a 400.
  if (err && typeof err.status === 'number') {
    return res.status(err.status).json({
      error: err.message,
      ...(Array.isArray(err.errors) ? { errors: err.errors } : {}),
    });
  }

  res.status(500).json({ error: 'Внутренняя ошибка сервера' });
}

// Not-found for /api routes.
export function notFoundApi(req, res, next) {
  res.status(404).json({ error: 'Маршрут не найден' });
}

// --- File upload (multer) ---
const uploadDir = process.env.UPLOAD_DIR
  ? path.resolve(process.env.UPLOAD_DIR)
  : path.join(__dirname, 'uploads');

fs.mkdirSync(uploadDir, { recursive: true });

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    // Криптостойкое имя: файл лежит в публичном /uploads, и предсказуемый
    // Math.random-суффикс позволял подбирать чужие вложения.
    const name = `${Date.now()}-${crypto.randomUUID()}${ext}`;
    cb(null, name);
  },
});

// SVG отключён в пользовательских загрузках: SVG может содержать
// встроенный JavaScript (stored XSS при открытии по прямой ссылке).
//
// Разрешены растровые изображения, видео, аудио (голосовые сообщения)
// и офисные документы. Исполняемые файлы (.apk, .exe и прочие) и
// скрипты запрещены: ни в объявлениях, ни в переписке им не место.
const allowed = /\.(png|jpe?g|gif|webp|bmp|mp4|webm|mov|m4v|ogg|oga|mp3|m4a|wav|weba|aac|flac|pdf|txt|rtf|docx?|xlsx?|csv|odt|ods|odp|pptx?)$/i;

// Denylist проверяется ДО allowlist. Смотрим на КАЖДОЕ расширение в имени,
// а не только на последнее: иначе «вредонос.apk.pdf» или «photo.png.exe»
// проходили бы проверку по «безобидному» хвосту.
const dangerous = /\.(apk|exe|msi|dll|bat|cmd|com|scr|pif|vbs|vbe|js|jse|wsf|wsh|jar|app|dmg|pkg|deb|rpm|bin|reg|hta|cpl|ps1|psm1|sh|bash|py|pl|rb|php\d?|node|so|elf|cgi|asp|aspx|jsp|cfm|action)$/i;

const fileFilter = (req, file, cb) => {
  const name = String(file.originalname || '');
  // Разбираем имя по точкам и проверяем КАЖДЫЙ сегмент: «a.sh.pdf» недопустим.
  const segments = name.toLowerCase().split('.').slice(1).map((s) => `.${s}`);
  for (const seg of segments) {
    if (dangerous.test(seg)) {
      const err = new Error('Запрещённый тип файла: исполняемые файлы и скрипты нельзя прикреплять');
      err.status = 400;
      return cb(err);
    }
  }

  const ext = path.extname(name).toLowerCase();
  if (!allowed.test(ext)) {
    const err = new Error('Недопустимый тип файла');
    err.status = 400;
    return cb(err);
  }
  cb(null, true);
};

export const upload = multer({
  storage,
  fileFilter,
  // 50 MB: столько же, сколько разрешает nginx (client_max_body_size 50m).
  // Прежние 500 MB были и недостижимы через прокси, и опасны для диска.
  limits: { fileSize: 50 * 1024 * 1024 },
});

/**
 * Проверка ФАКТИЧЕСКОГО содержимого загруженного файла по сигнатуре (magic
 * bytes). Расширение и MIME из запроса подделываются тривиально: файл
 * `shell.exe`, переименованный в `photo.png`, проходил fileFilter. Здесь
 * смотрим первые байты и убеждаемся, что это действительно картинка/медиа,
 * а не исполняемый файл с «безобидным» именем.
 *
 * Возвращает { ok: true } либо { ok: false, reason }.
 */
export function sniffUploadedFile(filePath, originalName) {
  const ext = path.extname(String(originalName || '')).toLowerCase();
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const buf = Buffer.alloc(32);
    const read = fs.readSync(fd, buf, 0, 32, 0);
    const head = buf.subarray(0, read);

    const starts = (sig, offset = 0) =>
      head.length >= offset + sig.length && head.subarray(offset, offset + sig.length).equals(Buffer.from(sig));

    // Исполняемые форматы — отказ в любом случае, как бы файл ни назвали.
    if (starts([0x4d, 0x5a])) return { ok: false, reason: 'Исполняемые файлы запрещены' }; // MZ (exe/dll)
    if (starts([0x7f, 0x45, 0x4c, 0x46])) return { ok: false, reason: 'Исполняемые файлы запрещены' }; // ELF
    if (starts([0xca, 0xfe, 0xba, 0xbe]) || starts([0xcf, 0xfa, 0xed, 0xfe])) {
      return { ok: false, reason: 'Исполняемые файлы запрещены' }; // Mach-O
    }
    if (starts([0x23, 0x21])) return { ok: false, reason: 'Скрипты запрещены' }; // #!
    if (head.includes(Buffer.from('<?php', 'utf8'))) return { ok: false, reason: 'Скрипты запрещены' };

    const IMG = {
      png: () => starts([0x89, 0x50, 0x4e, 0x47]),
      jpg: () => starts([0xff, 0xd8, 0xff]),
      jpeg: () => starts([0xff, 0xd8, 0xff]),
      gif: () => starts([0x47, 0x49, 0x46, 0x38]),
      webp: () => starts([0x52, 0x49, 0x46, 0x46]) && head.subarray(8, 12).toString('latin1') === 'WEBP',
      bmp: () => starts([0x42, 0x4d]),
    };
    const MEDIA = {
      mp4: () => head.subarray(4, 8).toString('latin1') === 'ftyp',
      m4v: () => head.subarray(4, 8).toString('latin1') === 'ftyp',
      mov: () => head.subarray(4, 8).toString('latin1') === 'ftyp',
      webm: () => starts([0x1a, 0x45, 0xdf, 0xa3]),
      ogg: () => starts([0x4f, 0x67, 0x67, 0x53]),
      oga: () => starts([0x4f, 0x67, 0x67, 0x53]),
      mp3: () => starts([0x49, 0x44, 0x33]) || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0),
      m4a: () => head.subarray(4, 8).toString('latin1') === 'ftyp',
      aac: () => (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) || starts([0x41, 0x44, 0x49, 0x46]),
      wav: () => starts([0x52, 0x49, 0x46, 0x46]) && head.subarray(8, 12).toString('latin1') === 'WAVE',
      weba: () => starts([0x1a, 0x45, 0xdf, 0xa3]),
      flac: () => starts([0x66, 0x4c, 0x61, 0x43]),
    };
    const DOC = {
      pdf: () => starts([0x25, 0x50, 0x44, 0x46]),
      // docx/xlsx/pptx/odt/ods/odp — ZIP-контейнеры.
      docx: () => starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]),
      xlsx: () => starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]),
      pptx: () => starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]),
      odt: () => starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]),
      ods: () => starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]),
      odp: () => starts([0x50, 0x4b, 0x03, 0x04]) || starts([0x50, 0x4b, 0x05, 0x06]),
      doc: () => starts([0xd0, 0xcf, 0x11, 0xe0]),
      xls: () => starts([0xd0, 0xcf, 0x11, 0xe0]),
      rtf: () => starts(Buffer.from('{\\rtf', 'latin1')),
      txt: () => null, // обычный текст — проверяем только отсутствие бинарей
      csv: () => null,
    };
    const extNoDot = ext.replace(/^\./, '');
    // Битые/пустые файлы не пускаем.
    if (read === 0) return { ok: false, reason: 'Файл пуст' };
    const check = IMG[extNoDot] || MEDIA[extNoDot] || DOC[extNoDot];
    if (check === null) {
      // txt/csv: управляющие байты (кроме \t \r \n) — признак бинарника.
      const text = head.toString('latin1');
      if (/[\x00-\x08\x0e-\x1f]/.test(text)) {
        return { ok: false, reason: 'Содержимое файла не соответствует его типу' };
      }
      return { ok: true };
    }
    if (!check) return { ok: true }; // прочие разрешённые типы — без сигнатуры
    if (!check()) return { ok: false, reason: 'Содержимое файла не соответствует его типу' };
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: 'Не удалось прочитать загруженный файл' };
  } finally {
    if (fd !== undefined) {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
    }
  }
}

export { uploadDir };