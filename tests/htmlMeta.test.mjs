import test from 'node:test';
import assert from 'node:assert/strict';
import { applyMeta } from '../server/html-meta.js';

const TEMPLATE = `<!doctype html><html><head>
<title>Old title</title>
<meta name="description" content="old description" />
<meta name="robots" content="index, follow" />
<meta property="og:title" content="OkiOk" />
<meta property="og:description" content="old og description" />
<meta property="og:image" content="https://okiok.ru/pwa-512x512.png" />
<meta name="twitter:title" content="OkiOk" />
<meta name="twitter:description" content="old twitter description" />
<meta name="twitter:image" content="https://okiok.ru/pwa-512x512.png" />
</head><body></body></html>`;

function count(html, needle) {
  return html.split(needle).length - 1;
}

test('applyMeta заменяет метатеги без дублей', () => {
  const html = applyMeta(TEMPLATE, {
    title: 'Телефон <новый>',
    description: 'Описание "товара"',
    url: 'https://okiok.ru/product/phone',
    type: 'product',
    image: 'https://okiok.ru/uploads/phone.jpg',
    noindex: true,
    status: 200,
  });

  assert.match(html, /<title>Телефон &lt;новый&gt;<\/title>/);
  assert.match(html, /content="Описание &quot;товара&quot;"/);
  assert.equal(count(html, 'property="og:image"'), 1);
  assert.equal(count(html, 'name="twitter:image"'), 1);
  assert.equal(count(html, 'name="robots"'), 1);
  assert.match(html, /content="noindex, nofollow"/);
  assert.match(html, /rel="canonical" href="https:\/\/okiok.ru\/product\/phone"/);
  assert.match(html, /property="og:type" content="product"/);
});

test('applyMeta для индексируемой страницы без картинки ставит логотип по умолчанию', () => {
  const html = applyMeta(TEMPLATE, {
    title: 'Каталог',
    description: 'Все объявления',
    url: 'https://okiok.ru/catalog',
    status: 200,
  });

  assert.match(html, /name="robots" content="index, follow"/);
  assert.match(html, /property="og:image" content="https:\/\/okiok.ru\/pwa-512x512\.png"/);
  assert.equal(count(html, 'property="og:image"'), 1);
});

test('applyMeta экранирует JSON-LD и не даёт закрыть script', () => {
  const html = applyMeta(TEMPLATE, {
    title: 'Товар',
    description: 'Описание',
    url: 'https://okiok.ru/product/x',
    status: 200,
    structuredData: { '@type': 'Product', name: '</script><script>alert(1)</script>' },
  });

  assert.ok(html.includes('\\u003c/script>'));
  assert.equal(count(html, '<script>alert(1)</script>'), 0);
});
