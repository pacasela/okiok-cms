import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const seedDir = path.join(__dirname, '..', 'db', 'seed');

async function run() {
  if (!fs.existsSync(seedDir)) {
    console.error(`Директория seed не найдена: ${seedDir}`);
    process.exit(1);
  }

  const files = fs
    .readdirSync(seedDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  console.log(`Найдено seed-файлов: ${files.length}`);
  for (const file of files) {
    const sql = fs.readFileSync(path.join(seedDir, file), 'utf8');
    console.log(`>>> Выполняю seed: ${file}`);
    try {
      await pool.query(sql);
      console.log(`    OK: ${file}`);
    } catch (err) {
      console.error(`    FAILED: ${file}`);
      console.error(err.message);
      process.exit(1);
    }
  }

  await pool.end();
  console.log('Seed-данные успешно загружены.');
}

run().catch((err) => {
  console.error('Ошибка при выполнении seed:', err);
  process.exit(1);
});