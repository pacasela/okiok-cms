import { motion, AnimatePresence } from 'framer-motion';

interface LoaderProps {
  /** Показывать ли лоадер. Используется для fade out после загрузки. */
  visible?: boolean;
  /** Заголовок/текст под галочкой. */
  text?: string;
  /** Блокировать ли прокрутку/взаимодействие (по умолчанию true). */
  overlay?: boolean;
}

/**
 * Лоадер в стиле OkiOk: полупрозрачный тёмный фон, в центре — анимированная
 * галочка в градиенте бренда с пульсацией и вращением, снизу текст «Загрузка...»
 * с анимированными точками. Плавно появляется и исчезает (fade in/out).
 *
 * На мобильных занимает только центральную компактную часть экрана.
 */
export default function Loader({
  visible = true,
  text = 'Загрузка',
  overlay = true,
}: LoaderProps) {
  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className={
            overlay
              ? 'pointer-events-none fixed inset-0 z-[90] flex items-center justify-center bg-[var(--scrim)] p-6 backdrop-blur-[2px]'
              : 'pointer-events-none flex items-center justify-center p-6'
          }
        >
          <div
            className="flex w-full max-w-[220px] flex-col items-center gap-4 rounded-2xl border px-8 py-10 shadow-2xl"
            style={{
              background: 'color-mix(in srgb, var(--card) 94%, transparent)',
              borderColor: 'var(--outline)',
              color: 'var(--text)',
            }}
            role="status"
            aria-live="polite"
          >
            {/* Анимированная галочка с вращением и пульсацией */}
            <div className="relative flex h-16 w-16 items-center justify-center">
              {/* Пульсирующее кольцо */}
              <motion.span
                className="absolute inset-0 rounded-full bg-gradient-to-tr from-blue-600 via-emerald-400 to-pink-500 opacity-40"
                animate={{ scale: [1, 1.35, 1], opacity: [0.4, 0.15, 0.4] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
              />
              {/* Вращающееся кольцо-ободок */}
              <motion.span
                className="absolute inset-0 rounded-full border-2 border-transparent"
                style={{
                  borderTopColor: '#4f46e5',
                  borderRightColor: '#34d399',
                  borderBottomColor: '#ec4899',
                }}
                animate={{ rotate: 360 }}
                transition={{ duration: 1.4, repeat: Infinity, ease: 'linear' }}
              />
              {/* Центр с галочкой */}
              <motion.div
                className="flex h-10 w-10 items-center justify-center rounded-full bg-gradient-to-tr from-blue-600 via-emerald-400 to-pink-500 shadow-lg shadow-blue-600/40"
                animate={{ scale: [1, 1.08, 1] }}
                transition={{ duration: 1.6, repeat: Infinity, ease: 'easeInOut' }}
              >
                <motion.svg
                  viewBox="0 0 24 24"
                  className="h-6 w-6 text-white"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="3.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  initial={{ pathLength: 0, opacity: 0 }}
                  animate={{ pathLength: 1, opacity: 1 }}
                  transition={{ duration: 0.8, ease: 'easeOut' }}
                >
                  <motion.path d="M5 13l4 4L19 7" />
                </motion.svg>
              </motion.div>
            </div>

            {/* Текст с анимированными точками */}
            <div
              className="font-[Inter,system-ui,sans-serif] text-sm font-medium"
              style={{ color: 'var(--text)' }}
            >
              {text}
              <motion.span
                className="inline-flex w-5 justify-start"
                animate={{ opacity: [0.2, 1, 0.2] }}
                transition={{ duration: 1.2, repeat: Infinity, ease: 'easeInOut' }}
              >
                ...
              </motion.span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}