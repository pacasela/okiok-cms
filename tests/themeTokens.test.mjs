import test from 'node:test';
import assert from 'node:assert/strict';
import { importSource } from './_bundle.mjs';

const theme = await importSource('src/lib/theme.tsx');
const templates = await importSource('src/lib/templates.tsx');

test('THEMES и THEME_META описывают одни и те же три темы', () => {
  assert.deepEqual(theme.THEMES, ['light', 'graphite', 'slate']);
  assert.deepEqual(Object.keys(theme.THEME_META), theme.THEMES);
  for (const name of theme.THEMES) {
    assert.ok(theme.THEME_META[name].label);
    assert.ok(theme.THEME_META[name].description);
  }
});

test('normalizeTheme:legacy-значения и мусор сводятся к валидной теме', () => {
  assert.equal(theme.normalizeTheme('light'), 'light');
  assert.equal(theme.normalizeTheme('okiok'), 'light');
  assert.equal(theme.normalizeTheme('graphite'), 'graphite');
  assert.equal(theme.normalizeTheme('gold'), 'graphite');
  assert.equal(theme.normalizeTheme('dark'), 'graphite');
  assert.equal(theme.normalizeTheme('slate'), 'slate');
  assert.equal(theme.normalizeTheme('неизвестно'), 'light');
  assert.equal(theme.normalizeTheme(null), 'light');
});

test('getAvailableThemes / getThemeConstraints: безопасные значения по умолчанию', () => {
  assert.deepEqual(theme.getAvailableThemes(), ['light', 'graphite', 'slate']);
  const constraints = templates.getThemeConstraints();
  assert.deepEqual(constraints.themes, ['light', 'graphite', 'slate']);
  assert.equal(constraints.defaultTheme, 'light');
  assert.equal(constraints.lockTheme, false);
});
