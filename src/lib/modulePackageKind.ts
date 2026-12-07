import type { LegacyAny } from '@/lib/legacyTypes';
/**
 * Определение формата ZIP на клиенте.
 *
 * Имена файлов в центральном каталоге ZIP хранятся в открытом виде, но
 * содержимое manifest.json может быть сжато deflate — старый способ «прочитать
 * архив как текст и найти "type":"module"» ломался на архивах из Windows/7-Zip.
 * Поэтому читаем central directory сами (без новой зависимости), а manifest
 * при необходимости распаковываем через нативный DecompressionStream.
 *
 * ВАЖНО: defining-признак нового модуля — наличие module.json. Требовать
 * дополнительно папки backend/|migrations/|public/ нельзя: frontend-only
 * модуль состоит из module.json + frontend.js в корне.
 */

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  localOffset: number;
}

interface ZipInfo {
  names: string[];
  manifestText: string | null;
}

const SIG_LOCAL = 0x04034b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_EOCD = 0x06054b50;

function u16(view: DataView, offset: number): number {
  if (offset + 2 > view.byteLength) throw new Error('broken zip');
  return view.getUint16(offset, true);
}

function u32(view: DataView, offset: number): number {
  if (offset + 4 > view.byteLength) throw new Error('broken zip');
  return view.getUint32(offset, true);
}

function decodeName(bytes: Uint8Array, utf8: boolean): string {
  if (utf8) return new TextDecoder('utf-8').decode(bytes);
  let out = '';
  for (const byte of bytes) out += String.fromCharCode(byte);
  return out;
}

function findEocd(view: DataView): number {
  if (view.byteLength < 22) throw new Error('broken zip');
  const min = Math.max(0, view.byteLength - (22 + 0xffff));
  for (let offset = view.byteLength - 22; offset >= min; offset -= 1) {
    if (u32(view, offset) !== SIG_EOCD) continue;
    if (offset + 22 + u16(view, offset + 20) === view.byteLength) return offset;
  }
  throw new Error('broken zip');
}

function readEntries(bytes: Uint8Array): ZipEntry[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocd = findEocd(view);
  const total = u16(view, eocd + 10);
  const centralOffset = u32(view, eocd + 16);
  if (!total || total === 0xffff || centralOffset + u32(view, eocd + 12) > eocd) {
    throw new Error('unsupported zip');
  }

  const entries: ZipEntry[] = [];
  let cursor = centralOffset;
  for (let i = 0; i < total; i += 1) {
    if (u32(view, cursor) !== SIG_CENTRAL) throw new Error('broken zip');
    const flags = u16(view, cursor + 8);
    const method = u16(view, cursor + 10);
    const compressedSize = u32(view, cursor + 20);
    const nameLength = u16(view, cursor + 28);
    const extraLength = u16(view, cursor + 30);
    const commentLength = u16(view, cursor + 32);
    const localOffset = u32(view, cursor + 42);
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLength);
    entries.push({
      name: decodeName(nameBytes, Boolean(flags & 0x0800)).replace(/\\/g, '/'),
      method,
      compressedSize,
      localOffset,
    });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

async function readEntryText(bytes: Uint8Array, entry: ZipEntry): Promise<string | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (u32(view, entry.localOffset) !== SIG_LOCAL) return null;
  const nameLength = u16(view, entry.localOffset + 26);
  const extraLength = u16(view, entry.localOffset + 28);
  const start = entry.localOffset + 30 + nameLength + extraLength;
  const compressed = bytes.subarray(start, start + entry.compressedSize);
  if (entry.method === 0) return new TextDecoder('utf-8').decode(compressed);
  if (entry.method !== 8) return null;

  const DecompressionStreamCtor = (globalThis as LegacyAny).DecompressionStream;
  if (!DecompressionStreamCtor || typeof Response === 'undefined') return null;
  try {
    const stream = new DecompressionStreamCtor('deflate-raw');
    const decoded = new Response(new Blob([compressed]).stream().pipeThrough(stream));
    return new TextDecoder('utf-8').decode(new Uint8Array(await decoded.arrayBuffer()));
  } catch {
    return null;
  }
}

async function readZipInfo(file: File): Promise<ZipInfo> {
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch {
    return { names: [], manifestText: null };
  }

  try {
    const entries = readEntries(bytes);
    const manifest = entries.find((entry) => entry.name === 'manifest.json');
    return {
      names: entries.map((entry) => entry.name),
      manifestText: manifest ? await readEntryText(bytes, manifest) : null,
    };
  } catch {
    // Тесты и редкие клиенты могут передать «псевдо-ZIP» — старый текстовый
    // эвристический путь остаётся совместимым с ними.
    return { names: [], manifestText: new TextDecoder('latin1').decode(bytes) };
  }
}

function hasRuntimeManifest(info: ZipInfo, raw: string): boolean {
  return info.names.includes('module.json') || raw.includes('module.json');
}

function hasLegacyManifest(info: ZipInfo, raw: string): boolean {
  return info.names.includes('manifest.json') || raw.includes('manifest.json');
}

/** Новый runtime-модуль: в архиве есть module.json. */
export async function isRuntimeModuleZip(file: File): Promise<boolean> {
  const info = await readZipInfo(file);
  const raw = info.manifestText ?? '';
  return hasRuntimeManifest(info, raw);
}

/**
 * Legacy-пакет SiteRuntime: manifest.json с type="module".
 * Если manifest сжат и распаковать его не удалось, но module.json отсутствует,
 * считаем пакет legacy — сервер всё равно проверит ожидаемый тип и покажет
 * конкретную причину, если пользователь загрузил шаблон.
 */
export async function isLegacyModuleZip(file: File): Promise<boolean> {
  const info = await readZipInfo(file);
  const raw = info.manifestText ?? '';
  if (!hasLegacyManifest(info, raw)) return false;
  if (/"type"\s*:\s*"(template|script)"/i.test(raw)) return false;
  if (/"type"\s*:\s*"module"/i.test(raw)) return true;
  return !hasRuntimeManifest(info, raw);
}
