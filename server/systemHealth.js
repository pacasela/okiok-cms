import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';
import pool from './db.js';

/** Суммарный размер каталога (с ограничением числа файлов, чтобы не зависнуть). */
async function dirSize(dir, fileCap = 200000) {
  let total = 0;
  let count = 0;
  const stack = [dir];
  while (stack.length && count < fileCap) {
    const current = stack.pop();
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile()) {
        try {
          const stat = await fs.stat(full);
          total += stat.size;
          count++;
        } catch {
          /* файл мог исчезнуть */
        }
      }
    }
  }
  return total;
}

/**
 * Состояние системы для админ-центра (Health System):
 * нагрузка, память, диск, размер БД и загрузок, рекомендации.
 * Вызывается по запросу из админки, ничего не кэширует.
 */
export async function collectHealth() {
  const memTotal = os.totalmem();
  const memFree = os.freemem();
  const cpus = os.cpus().length;
  const load = os.loadavg();

  let disk = null;
  try {
    // statfs поддерживается с Node 18.15.
    const st = await fs.statfs(process.cwd());
    const total = Number(st.bsize) * Number(st.blocks);
    const free = Number(st.bsize) * Number(st.bavail);
    disk = { total, free, used: total - free };
  } catch {
    disk = null;
  }

  const { rows: dbRows } = await pool.query(
    `SELECT pg_database_size(current_database())::bigint AS size,
            (SELECT count(*)::int FROM pg_stat_activity WHERE datname = current_database()) AS connections,
            current_setting('max_connections')::int AS max_connections,
            version() AS version`
  );
  const db = dbRows[0];

  const { rows: tables } = await pool.query(
    `SELECT relname AS name, pg_total_relation_size(oid)::bigint AS size
       FROM pg_class
      WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace
      ORDER BY pg_total_relation_size(oid) DESC
      LIMIT 5`
  );

  const uploadsBytes = await dirSize(path.join(process.cwd(), 'server', 'uploads')).catch(() => 0);

  const memUsedPct = Math.round(((memTotal - memFree) / memTotal) * 100);
  const diskUsedPct = disk ? Math.round((disk.used / disk.total) * 100) : null;
  const connPct = Math.round((Number(db.connections) / Number(db.max_connections)) * 100);

  const recommendations = [];
  if (memUsedPct > 95) recommendations.push({ level: 'crit', text: `Память занята на ${memUsedPct}% — срочно проверьте процессы.` });
  else if (memUsedPct > 85) recommendations.push({ level: 'warn', text: `Память занята на ${memUsedPct}% — стоит увеличить RAM или проверить тяжёлые процессы.` });
  if (diskUsedPct != null && diskUsedPct > 95) recommendations.push({ level: 'crit', text: `Диск заполнен на ${diskUsedPct}% — очистите логи/бэкапы или расширьте диск.` });
  else if (diskUsedPct != null && diskUsedPct > 85) recommendations.push({ level: 'warn', text: `Диск заполнен на ${diskUsedPct}% — запланируйте очистку или расширение.` });
  if (connPct > 80) recommendations.push({ level: 'warn', text: `Соединения с БД: ${connPct}% от лимита (${db.connections}/${db.max_connections}).` });
  if (Number(db.size) > 1024 * 1024 * 1024) recommendations.push({ level: 'info', text: `База данных больше 1 ГБ (${Math.round(Number(db.size) / 1024 / 1024)} МБ) — проверьте индексы и архив старых записей.` });
  if (load[0] > cpus * 1.5) recommendations.push({ level: 'warn', text: `Высокая нагрузка: ${load[0].toFixed(2)} при ${cpus} ядрах.` });
  if (!recommendations.length) recommendations.push({ level: 'ok', text: 'Всё в порядке: ресурсы в норме.' });

  return {
    system: {
      platform: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      cpus,
      load: load.map((n) => Math.round(n * 100) / 100),
      uptime_os: Math.round(os.uptime()),
      uptime_process: Math.round(process.uptime()),
      node: process.version,
      memory: { total: memTotal, free: memFree, used_pct: memUsedPct, rss: process.memoryUsage().rss },
      disk,
    },
    db: {
      size: Number(db.size),
      connections: Number(db.connections),
      max_connections: Number(db.max_connections),
      version: String(db.version).split(' ').slice(0, 2).join(' '),
      top_tables: tables.map((t) => ({ name: t.name, size: Number(t.size) })),
    },
    uploads_bytes: uploadsBytes,
    recommendations,
    generated_at: new Date().toISOString(),
  };
}
