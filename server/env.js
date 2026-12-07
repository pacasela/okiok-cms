// Loads the server's own .env file (located next to this module) explicitly,
// regardless of the process cwd. `dotenv` never overrides already-set
// environment variables, so real env vars take precedence over the .env file.
//
// Import this module FIRST in any server module that reads process.env, so
// values like JWT_SECRET and DATABASE_URL are available before that module's
// own top-level code runs.
import { config as loadDotenv } from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  loadDotenv({ path: envPath });
}
