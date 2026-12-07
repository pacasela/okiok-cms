/* eslint-disable react-refresh/only-export-components -- rule only affects dev Fast Refresh; splitting exports is a separate refactor */
import { createRoot, type Root } from 'react-dom/client';
import { useEffect, useState, useCallback, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';

type ToastType = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  type: ToastType;
  message: string;
}

let toastRoot: Root | null = null;
let toastId = 0;
const listeners = new Set<(items: ToastItem[]) => void>();
let items: ToastItem[] = [];

function getToastRoot(): Root {
  if (!toastRoot) {
    const el = document.createElement('div');
    el.id = 'toast-container';
    document.body.appendChild(el);
    toastRoot = createRoot(el);
  }
  return toastRoot;
}

function notify() {
  listeners.forEach((fn) => fn([...items]));
}

function pushToast(type: ToastType, message: string, duration = 3000) {
  const id = ++toastId;
  items = [...items, { id, type, message }];
  notify();
  setTimeout(() => {
    items = items.filter((t) => t.id !== id);
    notify();
  }, duration);
}

export const toast = {
  success: (msg: string) => pushToast('success', msg),
  error: (msg: string) => pushToast('error', msg),
  info: (msg: string) => pushToast('info', msg),
};

function ToastContainer() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    listeners.add(setToasts);
    return () => {
      listeners.delete(setToasts);
    };
  }, []);

  const remove = useCallback((id: number) => {
    items = items.filter((t) => t.id !== id);
    notify();
  }, []);

  const colors: Record<ToastType, string> = {
    success: 'bg-emerald-600',
    error: 'bg-red-600',
    info: 'bg-gray-800',
  };

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[9999] flex w-[min(92vw,360px)] flex-col-reverse gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout={!reduceMotion}
            initial={reduceMotion ? false : { opacity: 0, y: 16, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32, mass: 0.7 }}
            onClick={() => remove(t.id)}
            role="status"
            className={`${colors[t.type]} pointer-events-auto cursor-pointer rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg backdrop-blur-sm`}
          >
            {t.message}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function ToastProvider({ children }: { children: ReactNode }) {
  useEffect(() => {
    const root = getToastRoot();
    root.render(<ToastContainer />);
  }, []);
  return <>{children}</>;
}
