import { type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { useRouter } from '@/lib/router';

/**
 * PageTransition — входная анимация смены страниц.
 *
 * Ключ строится ТОЛЬКО по path: смена query (фильтры, сортировка, поиск)
 * не должна перемонтировать всю страницу — иначе SearchPage теряет состояние
 * и заново запрашивает список при каждом нажатии на фильтр.
 *
 * <AnimatePresence> и exit-анимация намеренно не используются: старый контент
 * сразу заменяется новым, сборка анимаций не накапливается.
 */
interface PageTransitionProps {
  children: ReactNode;
  routeKey?: string;
}

export function PageTransition({ children, routeKey }: PageTransitionProps) {
  const { route } = useRouter();
  const reduceMotion = useReducedMotion();
  const effectiveKey = routeKey ?? route.path;

  if (reduceMotion) {
    return <div key={effectiveKey} className="w-full">{children}</div>;
  }

  return (
    <motion.div
      key={effectiveKey}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.2, ease: 'easeInOut' }}
      className="w-full"
    >
      {children}
    </motion.div>
  );
}
