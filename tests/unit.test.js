import test from 'node:test';
import assert from 'node:assert/strict';
import { csvCell, toCsv } from '../server/utils/csv.js';
import {
  PUBLIC_SETTINGS_FIELDS,
  ADMIN_SETTINGS_FIELDS,
  pickSettings,
} from '../server/utils/settings-fields.js';

// ---------------------------------------------------------------------------
// CSV: экранирование и Formula Injection
// ---------------------------------------------------------------------------
test('csvCell: обычные значения не меняются', () => {
  assert.equal(csvCell('Продам группу'), 'Продам группу');
  assert.equal(csvCell(25000), '25000');
  assert.equal(csvCell(null), '');
  assert.equal(csvCell(undefined), '');
});

test('csvCell: формулы нейтрализуются апострофом', () => {
  for (const bad of ['=HYPERLINK("http://x")', '+1+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1']) {
    const out = csvCell(bad);
    assert.ok(out.startsWith("'") || out.startsWith('"\'') || out.startsWith('"\'\''), `не защищено: ${bad} → ${out}`);
  }
});

test('csvCell: кавычки, запятые и переводы строк экранируются', () => {
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell('a\nb'), '"a\nb"');
  // Формула + запятая: апостроф, затем кавычки.
  assert.equal(csvCell('=1,2'), '"\'=1,2"');
});

test('toCsv: BOM, заголовок и строки', () => {
  const csv = toCsv(
    [
      { key: 'title', label: 'Название' },
      { key: 'price', label: 'Цена' },
    ],
    [
      { title: '=cmd', price: 10 },
      { title: 'Товар', price: 20 },
    ]
  );
  assert.ok(csv.startsWith('\uFEFFНазвание,Цена\n'));
  assert.ok(csv.includes(`'=cmd,10`));
  assert.ok(csv.includes('Товар,20'));
});

test('toCsv: пустой набор — только заголовок', () => {
  const csv = toCsv([{ key: 'a', label: 'A' }], []);
  assert.equal(csv, '\uFEFFA\n');
});

// ---------------------------------------------------------------------------
// settings: белый список публичных полей
// ---------------------------------------------------------------------------
test('pickSettings: публичный набор не содержит секретов', () => {
  const row = {
    id: 1,
    site_name: 'OkiOk',
    contact_email: 'a@b.c',
    smtp_pass: 'secret',
    smtp_user: 'user',
    telegram_bot_token: 'tg',
    max_bot_token: 'max',
    smtp_host: 'smtp.example.com',
    mail_enabled: true,
    unknown_future_field: 'leak',
  };
  const pub = pickSettings(row, PUBLIC_SETTINGS_FIELDS);
  assert.equal(pub.site_name, 'OkiOk');
  assert.equal(pub.smtp_pass, undefined);
  assert.equal(pub.telegram_bot_token, undefined);
  assert.equal(pub.smtp_host, undefined);
  assert.equal(pub.unknown_future_field, undefined);
});

test('pickSettings: админский набор содержит SMTP-хост, но не секреты', () => {
  const row = {
    id: 1,
    site_name: 'OkiOk',
    smtp_host: 'smtp.example.com',
    smtp_user: 'user',
    smtp_pass: 'secret',
    telegram_bot_token: 'tg',
    max_bot_token: 'max',
  };
  const admin = pickSettings(row, ADMIN_SETTINGS_FIELDS);
  assert.equal(admin.smtp_host, 'smtp.example.com');
  assert.equal(admin.smtp_user, 'user');
  assert.equal(admin.smtp_pass, undefined);
  assert.equal(admin.telegram_bot_token, undefined);
  assert.equal(admin.max_bot_token, undefined);
});

test('pickSettings: null → пустой объект', () => {
  assert.deepEqual(pickSettings(null, PUBLIC_SETTINGS_FIELDS), {});
});
