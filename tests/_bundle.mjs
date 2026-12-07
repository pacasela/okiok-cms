/**
 * Тестовый helper: импортировать TS/TSX-исходники без изменения package.json.
 *
 * node --experimental-strip-types умеет .ts, но не .tsx и не алиас '@/...'.
 * esbuild (уже стоит как зависимость vite) собирает модуль в память с alias
 * '@' -> src, после чего его можно импортировать как data: URL из node:test.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export async function importSource(relativePath) {
  const result = await build({
    entryPoints: [path.join(ROOT, relativePath)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    write: false,
    alias: { '@': path.join(ROOT, 'src') },
    logLevel: 'silent',
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
}
