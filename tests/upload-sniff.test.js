import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sniffUploadedFile } from '../server/middleware.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'okiok-sniff-'));

function writeFile(name, bytes) {
  const file = path.join(tmp, name);
  fs.writeFileSync(file, Buffer.from(bytes));
  return file;
}

test('sniffUploadedFile принимает настоящий PNG', () => {
  const file = writeFile('photo.png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  assert.deepEqual(sniffUploadedFile(file, 'photo.png'), { ok: true });
});

test('sniffUploadedFile принимает настоящий JPEG', () => {
  const file = writeFile('photo.jpg', [0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
  assert.deepEqual(sniffUploadedFile(file, 'photo.jpg'), { ok: true });
});

test('sniffUploadedFile отклоняет exe, переименованный в png (MZ)', () => {
  const file = writeFile('fake.png', [0x4d, 0x5a, 0x90, 0x00, 0x03]);
  const result = sniffUploadedFile(file, 'fake.png');
  assert.equal(result.ok, false);
});

test('sniffUploadedFile отклоняет ELF', () => {
  const file = writeFile('fake.jpg', [0x7f, 0x45, 0x4c, 0x46, 0x02]);
  assert.equal(sniffUploadedFile(file, 'fake.jpg').ok, false);
});

test('sniffUploadedFile отклоняет шебанг-скрипт', () => {
  const file = writeFile('script.txt', Buffer.from('#!/bin/sh\necho hi\n'));
  assert.equal(sniffUploadedFile(file, 'script.txt').ok, false);
});

test('sniffUploadedFile отклоняет PHP внутри картинки-обманки', () => {
  const file = writeFile('shell.png', Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    Buffer.from('<?php echo 1; ?>'),
  ]));
  assert.equal(sniffUploadedFile(file, 'shell.png').ok, false);
});

test('sniffUploadedFile отклоняет пустой файл', () => {
  const file = writeFile('empty.png', []);
  assert.equal(sniffUploadedFile(file, 'empty.png').ok, false);
});

test('sniffUploadedFile отклоняет несоответствие содержимого и расширения', () => {
  const file = writeFile('not-a-png.png', Buffer.from('просто текст'));
  assert.equal(sniffUploadedFile(file, 'not-a-png.png').ok, false);
});

test.after(() => {
  fs.rmSync(tmp, { recursive: true, force: true });
});
