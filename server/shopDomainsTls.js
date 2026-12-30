/**
 * Синхронизация Let's Encrypt-сертификата для поддоменов магазинов.
 *
 * На Linux-сервере запускает root-скрипт
 * `/usr/local/bin/okiok-shop-domains-sync` через `sudo -n` (правило в
 * /etc/sudoers.d/okiok-shop-domains). Скрипт читает активные company_domains,
 * расширяет сертификат `shop-domains`, проверяет конфиг nginx и перезагружает
 * его. Если запуск недоступен/упал — одобрение заявки не откатывается:
 * страховочный systemd timer повторит синхронизацию в течение пары минут.
 */
import { execFile } from 'node:child_process';

const SYNC_SCRIPT = '/usr/local/bin/okiok-shop-domains-sync';

export async function syncShopDomainsTls({ timeoutMs = 150000 } = {}) {
  if (process.platform !== 'linux') {
    return { ok: false, skipped: true, error: 'Синхронизация TLS доступна только на Linux-сервере' };
  }
  return new Promise((resolve) => {
    execFile(
      'sudo',
      ['-n', SYNC_SCRIPT],
      { timeout: timeoutMs, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          const detail = String(stderr || err.message || '').trim().split('\n').slice(-3).join(' ').slice(0, 500);
          resolve({
            ok: false,
            error: detail || 'Не удалось обновить SSL-сертификат',
          });
          return;
        }
        resolve({ ok: true });
      }
    );
  });
}
