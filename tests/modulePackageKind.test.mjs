import test from 'node:test';
import assert from 'node:assert/strict';
import { isRuntimeModuleZip, isLegacyModuleZip } from '../src/lib/modulePackageKind.ts';

/** Минимальный ZIP store-only: локальные заголовки + central directory + EOCD. */
function makeZip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of entries) {
    const nameBytes = Buffer.from(name, 'utf8');
    const data = Buffer.from(content, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);       // version needed
    local.writeUInt16LE(0x0800, 6);   // UTF-8 names
    local.writeUInt16LE(0, 8);        // store
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    locals.push(local, nameBytes, data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt32LE(data.length, 20);
    cd.writeUInt32LE(data.length, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt32LE(offset, 42);
    central.push(cd, nameBytes);

    offset += local.length + nameBytes.length + data.length;
  }
  const centralBuffer = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuffer.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, centralBuffer, eocd]));
}

const zipFile = (bytes) => new File([bytes], 'module.zip', { type: 'application/zip' });

test('runtime-пакет: module.json в central directory достаточно', async () => {
  const file = zipFile(makeZip([
    ['module.json', '{"id":"ads","type":"module"}'],
    ['frontend.js', 'export default {};'],
  ]));
  assert.equal(await isRuntimeModuleZip(file), true);
  assert.equal(await isLegacyModuleZip(file), false);
});

test('legacy-пакет: manifest.json с type=module', async () => {
  const file = zipFile(makeZip([
    ['manifest.json', '{"type":"module","name":"old"}'],
    ['frontend.js', ''],
  ]));
  assert.equal(await isLegacyModuleZip(file), true);
  assert.equal(await isRuntimeModuleZip(file), false);
});

test('шаблон (type=template) не считается модулем', async () => {
  const file = zipFile(makeZip([['manifest.json', '{"type":"template"}']]));
  assert.equal(await isLegacyModuleZip(file), false);
  assert.equal(await isRuntimeModuleZip(file), false);
});

test('не-ZIP и пустой файл не падают, а дают false', async () => {
  assert.equal(await isRuntimeModuleZip(zipFile(new Uint8Array([]))), false);
  assert.equal(await isLegacyModuleZip(zipFile(new Uint8Array([1, 2, 3]))), false);
});
