/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { getThemeConstraints } from './templates';

/**
 * Три цветовые темы шаблона OkiOk (Material 3).
 *
 *   light     — светлая (базовая), исторический алиас "okiok"
 *   graphite  — тёмная графитовая, исторический алиас "gold"
 *   slate     — тёмная сланцевая (оставлена в CSS/коде как необязательный
 *               шаблон; по умолчанию выключена в site_templates)
 *
 * Старые значения в localStorage (`okiok` / `gold`) нормализуются, поэтому
 * пользователи с прежней темой не теряют настройку. Если тема выключена
 * админом, тёмные темы откатываются к `graphite`, а не к светлой. Ключ
 * хранения — `board_theme`, как и раньше.
 */
export type Theme = 'light' | 'graphite' | 'slate';

export const THEMES: Theme[] = ['light', 'graphite', 'slate'];

const STORAGE_KEY = 'board_theme';

/** Цвет адресной строки браузера под каждую тему (--surface). */
const THEME_COLOR: Record<Theme, string> = {
  light: '#f9f9ff',
  graphite: '#14161a',
  slate: '#1a222d',
};

export const THEME_META: Record<Theme, { label: string; description: string }> = {
  light: { label: 'Светлая', description: 'Дневная палитра OkiOk' },
  graphite: { label: 'Графит', description: 'Тёмная нейтральная палитра' },
  slate: { label: 'Сланец', description: 'Тёмная синевато-серая палитра' },
};

interface ThemeContextValue {
  theme: Theme;
  /** Циклическое переключение light → graphite → slate → light. */
  toggle: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

/** Приводит любое сохранённое/внешнее значение к валидной теме. */
export function normalizeTheme(value: unknown): Theme {
  if (value === 'light' || value === 'okiok') return 'light';
  if (value === 'graphite' || value === 'gold' || value === 'dark') return 'graphite';
  if (value === 'slate') return 'slate';
  return 'light';
}

/** Оставляет только темы, включённые админом в разделе «Шаблоны». */
export function getAvailableThemes(): Theme[] {
  return allowedThemes();
}

function allowedThemes(): Theme[] {
  const { themes } = getThemeConstraints();
  const list = themes
    .map((t) => normalizeTheme(t))
    .filter((t, i, arr) => arr.indexOf(t) === i);
  return list.length ? list : THEMES;
}

/**
 * Приводит тему к допустимой: если шаблон заблокировал тему (lockTheme)
 * или выбранная тема выключена админом — возвращаем тему по умолчанию.
 * Если у пользователя сохранена выключенная тёмная тема (slate), а графит
 * доступен — оставляем его в тёмной, а не переводим в светлую.
 */
function clampTheme(theme: Theme): Theme {
  const { defaultTheme, lockTheme } = getThemeConstraints();
  const fallback = normalizeTheme(defaultTheme);
  if (lockTheme) return fallback;
  const allowed = allowedThemes();
  if (allowed.includes(theme)) return theme;
  if (theme === 'slate' && allowed.includes('graphite')) return 'graphite';
  return fallback;
}

function getInitialTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  try {
    return clampTheme(normalizeTheme(localStorage.getItem(STORAGE_KEY)));
  } catch {
    return 'light';
  }
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', THEME_COLOR[theme]);
  // Токены загруженного шаблона могут различаться у light/dark — сообщаем
  // шаблонизатору, что нужно перечитать активный файл токенов.
  window.dispatchEvent(new CustomEvent('site:theme-changed', { detail: theme }));
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>(getInitialTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* localStorage может быть недоступен — тема всё равно применится */
    }
  }, [theme]);

  // Админ может выключить тему/шаблон на лету — сразу пересчитываем тему.
  useEffect(() => {
    const sync = () => setThemeState((prev) => clampTheme(prev));
    sync();
    window.addEventListener('site:templates-changed', sync);
    return () => window.removeEventListener('site:templates-changed', sync);
  }, []);

  const setTheme = useCallback(
    (next: Theme) => setThemeState(clampTheme(normalizeTheme(next))),
    []
  );

  const toggle = useCallback(() => {
    const allowed = allowedThemes();
    if (getThemeConstraints().lockTheme) return;
    setThemeState((prev) => {
      const idx = allowed.indexOf(prev);
      return allowed[(idx + 1) % allowed.length];
    });
  }, []);

  return (
    <ThemeContext.Provider value={{ theme, toggle, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within ThemeProvider');
  }
  return ctx;
}
