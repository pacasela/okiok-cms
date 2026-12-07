/**
 * Entry point for OkiOk board server.
 *
 * Configuration is provided manually via server/.env (see server/.env.example).
 * There is no interactive installer: create server/.env, run migrations, then start.
 */
import './env.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function hasInstallConfig() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return false;
  try {
    const raw = fs.readFileSync(envPath, 'utf8').replace(/^\uFEFF/, '');
    const database = raw.match(/^DATABASE_URL\s*=\s*(.+)$/m)?.[1]?.trim() || '';
    const secret = raw.match(/^JWT_SECRET\s*=\s*(.+)$/m)?.[1]?.trim() || '';
    const placeholder = /^(your-secret-change-me|change-me|changeme|secret|example)$/i.test(secret);
    return Boolean(database) && Boolean(secret) && !placeholder;
  } catch {
    return false;
  }
}

if (!hasInstallConfig()) {
  console.error('[okiok-server] Missing server/.env with DATABASE_URL and JWT_SECRET. See server/.env.example.');
  process.exit(1);
}

await import('./app.js');
