/**
 * Минимальный безопасный reader для ZIP-пакетов runtime-модулей.
 *
 * В проекте нет ZIP-зависимости, поэтому читаем central directory сами.
 * Поддерживаются store (0) и deflate (8) — этого достаточно для архивов,
 * созданных Windows/.NET/7-Zip. ZIP64, шифрование, символьные ссылки и
 * многотомные архивы отклоняются.
 */

import { inflateRawSync } from 'node:zlib';

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

export const MODULE_ZIP_LIMITS = Object.freeze({
  archiveBytes: 20 * 1024 * 1024,
  totalUnpackedBytes: 50 * 1024 * 1024,
  fileBytes: 10 * 1024 * 1024,
  entries: 300,
  pathChars: 300,
});

function fail(message) {
  const err = new Error(message);
  err.status = 400;
  err.publicMessage = message;
  return err;
}

function u16(buf, offset) {
  if (offset + 2 > buf.length) throw fail('Повреждён ZIP-архив');
  return buf.readUInt16LE(offset);
}

function u32(buf, offset) {
  if (offset + 4 > buf.length) throw fail('Повреждён ZIP-архив');
  return buf.readUInt32LE(offset);
}

function findEocd(buf) {
  if (buf.length < 22) throw fail('Файл слишком маленький для ZIP-архива');
  const min = Math.max(0, buf.length - (22 + 0xffff));

  for (let offset = buf.length - 22; offset >= min; offset -= 1) {
    if (u32(buf, offset) !== SIG_EOCD) continue;
    const commentLength = u16(buf, offset + 20);
    // Строгая проверка: мусор после комментария не допускается.
    if (offset + 22 + commentLength === buf.length) return offset;
  }
  throw fail('Не найден конец ZIP-архива');
}

function normalizeEntryName(rawName) {
  const original = String(rawName ?? '');
  if (!original || original.includes('\0')) throw fail('Некорректное имя файла в архиве');

  const name = original.replace(/\\/g, '/');
  if (name.startsWith('/') || /^[a-z]:/i.test(name)) {
    throw fail('Абсолютные пути в архиве запрещены');
  }
  if (name.length > MODULE_ZIP_LIMITS.pathChars) {
    throw fail('Слишком длинный путь в архиве');
  }

  const segments = name.split('/');
  const isDir = segments[segments.length - 1] === '';
  const parts = isDir ? segments.slice(0, -1) : segments;

  if (!parts.length) throw fail('Некорректная пустая запись в архиве');

  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw fail('Обход каталогов в архиве запрещён');
    }
    if (/[\x00-\x1f<>"|?*]/.test(part)) {
      throw fail('Недопустимые символы в пути архива');
    }
  }

  return { path: parts.join('/') + (isDir ? '/' : ''), isDir };
}

let crcTable = null;
function getCrcTable() {
  if (crcTable) return crcTable;
  crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    crcTable[i] = c >>> 0;
  }
  return crcTable;
}

function crc32(buf) {
  const table = getCrcTable();
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = table[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function decodeName(buf, utf8) {
  return buf.toString(utf8 ? 'utf8' : 'latin1');
}

/**
 * @returns {{manifest: object, files: Array<{path: string, data: Buffer}>}}
 */
export function readModuleZip(buffer) {
  if (!Buffer.isBuffer(buffer)) throw fail('Архив не передан');
  if (buffer.length > MODULE_ZIP_LIMITS.archiveBytes) {
    throw fail(`Архив слишком большой (максимум ${Math.round(MODULE_ZIP_LIMITS.archiveBytes / 1024 / 1024)} МБ)`);
  }

  const eocd = findEocd(buffer);
  const totalEntries = u16(buffer, eocd + 10);
  const centralSize = u32(buffer, eocd + 12);
  const centralOffset = u32(buffer, eocd + 16);

  if (
    totalEntries === 0xffff ||
    centralSize === 0xffffffff ||
    centralOffset === 0xffffffff ||
    u16(buffer, eocd + 4) !== 0 ||
    u16(buffer, eocd + 6) !== 0 ||
    u16(buffer, eocd + 8) !== totalEntries
  ) {
    throw fail('ZIP64 и многотомные архивы не поддерживаются');
  }
  if (!totalEntries) throw fail('Архив не содержит файлов');
  if (totalEntries > MODULE_ZIP_LIMITS.entries) {
    throw fail(`Слишком много записей в архиве (максимум ${MODULE_ZIP_LIMITS.entries})`);
  }
  if (centralOffset + centralSize > eocd) {
    throw fail('Повреждён central directory архива');
  }

  const seen = new Set();
  const files = [];
  let totalUnpacked = 0;
  let cursor = centralOffset;

  for (let index = 0; index < totalEntries; index += 1) {
    if (u32(buffer, cursor) !== SIG_CENTRAL) {
      throw fail('Повреждён central directory архива');
    }

    const flags = u16(buffer, cursor + 8);
    const method = u16(buffer, cursor + 10);
    const expectedCrc = u32(buffer, cursor + 16);
    const compressedSize = u32(buffer, cursor + 20);
    const uncompressedSize = u32(buffer, cursor + 24);
    const nameLength = u16(buffer, cursor + 28);
    const extraLength = u16(buffer, cursor + 30);
    const commentLength = u16(buffer, cursor + 32);
    const externalAttrs = u32(buffer, cursor + 38);
    const localOffset = u32(buffer, cursor + 42);

    // Bit 0 — шифрование, bit 6 — strong encryption, bit 13 — masked sizes
    // в local header. Всё это не нужно легальным пакетам модулей.
    if (flags & 0x2041) throw fail('Шифрованные ZIP-архивы не поддерживаются');
    if (method !== 0 && method !== 8) {
      throw fail(`Неподдерживаемый метод сжатия ZIP: ${method}`);
    }
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw fail('ZIP64 не поддерживается');
    }
    if (uncompressedSize > MODULE_ZIP_LIMITS.fileBytes) {
      throw fail(`Файл в архиве слишком большой (максимум ${Math.round(MODULE_ZIP_LIMITS.fileBytes / 1024 / 1024)} МБ)`);
    }
    totalUnpacked += uncompressedSize;
    if (totalUnpacked > MODULE_ZIP_LIMITS.totalUnpackedBytes) {
      throw fail('Распакованный архив слишком большой');
    }

    const centralNameAt = cursor + 46;
    const centralNameEnd = centralNameAt + nameLength;
    if (centralNameEnd + extraLength + commentLength > eocd) {
      throw fail('Повреждён central directory архива');
    }
    const centralName = decodeName(buffer.subarray(centralNameAt, centralNameEnd), Boolean(flags & 0x0800));
    const entry = normalizeEntryName(centralName);
    const key = entry.path.toLowerCase();
    if (seen.has(key)) throw fail(`Дублирующийся путь в архиве: ${entry.path}`);
    seen.add(key);

    // Unix mode в старших 16 битах: симлинки создавать нельзя ни при каких
    // обстоятельствах — они позволили бы выйти за пределы пакета.
    const unixMode = (externalAttrs >>> 16) & 0xffff;
    const fileType = unixMode & 0xf000;
    if (fileType === 0xa000) throw fail('Символические ссылки в архиве запрещены');
    if (fileType && fileType !== 0x8000 && fileType !== 0x4000) {
      throw fail('Недопустимый тип файла в архиве');
    }

    if (u32(buffer, localOffset) !== SIG_LOCAL) {
      throw fail('Повреждён local header архива');
    }
    const localNameLength = u16(buffer, localOffset + 26);
    const localExtraLength = u16(buffer, localOffset + 28);
    const localName = decodeName(
      buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength),
      Boolean(flags & 0x0800)
    );
    if (normalizeEntryName(localName).path !== entry.path) {
      throw fail('Имена файла в local/central header не совпадают');
    }

    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const dataEnd = dataStart + compressedSize;
    if (dataStart < 0 || dataEnd > buffer.length || dataStart > dataEnd) {
      throw fail('Повреждены данные ZIP-архива');
    }

    cursor = centralNameEnd + extraLength + commentLength;

    if (entry.isDir) continue;

    const compressed = buffer.subarray(dataStart, dataEnd);
    let data;
    try {
      data = method === 8
        ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, uncompressedSize) })
        : Buffer.from(compressed);
    } catch {
      throw fail(`Не удалось распаковать файл ${entry.path}`);
    }
    if (data.length !== uncompressedSize) {
      throw fail(`Неверный размер файла ${entry.path}`);
    }
    if (crc32(data) !== expectedCrc) {
      throw fail(`Контрольная сумма файла не совпала: ${entry.path}`);
    }

    files.push({ path: entry.path, data });
  }

  const manifestEntry = files.find((file) => file.path === 'module.json');
  if (!manifestEntry) {
    throw fail('В корне архива должен быть module.json');
  }

  let manifest;
  try {
    manifest = JSON.parse(manifestEntry.data.toString('utf8').replace(/^\uFEFF/, ''));
  } catch {
    throw fail('module.json не является корректным JSON');
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    throw fail('module.json должен быть объектом');
  }

  return { manifest, files };
}

export default readModuleZip;
