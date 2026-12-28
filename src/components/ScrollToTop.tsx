import { useEffect, useState } from 'react';
import { ArrowUp } from 'lucide-react';

/**
 * Плавающая кнопка «наверх»: показывается после прокрутки страницы и
 * плавно возвращает к началу. Учитывает prefers-reduced-motion.
 */
export function ScrollToTop() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 400);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  if (!visible) return null;

  return (
    <button
      type="button"
      className="ok-scroll-top"
      aria-label="Наверх"
      title="Наверх"
      onClick={() => {
        const reduce =
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
      }}
    >
      <ArrowUp size={20} />
    </button>
  );
}
