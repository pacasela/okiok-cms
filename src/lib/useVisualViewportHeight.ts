import { useEffect, useState, type RefObject } from 'react';

/**
 * Высота элемента под текущий visualViewport.
 *
 * На мобильных адресная строка и экранная клавиатура меняют видимую область.
 * Жёсткие 100vh/55vh в этот момент «прыгают» и прячут поле ввода. Хук
 * измеряет реальную доступную высоту от верха элемента до низа видимой
 * области и возвращает её в пикселях.
 */
export function useVisualViewportHeight(ref: RefObject<HTMLElement | null>) {
  const [height, setHeight] = useState<number | null>(null);

  useEffect(() => {
    const vv = window.visualViewport;
    const update = () => {
      const el = ref.current;
      if (!el) return;
      const top = el.getBoundingClientRect().top - (vv?.offsetTop ?? 0);
      const available = (vv?.height ?? window.innerHeight) - top;
      setHeight(Math.max(240, available));
    };

    update();
    vv?.addEventListener('resize', update);
    vv?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    return () => {
      vv?.removeEventListener('resize', update);
      vv?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
    };
  }, [ref]);

  return height;
}
