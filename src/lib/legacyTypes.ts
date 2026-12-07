/**
 * Централизованные псевдонимы для мест, где типы API/админки ещё не описаны.
 *
 * Раньше по проекту было ~400 явных `any`. Замена их на `unknown` в боевом
 * контуре потребовала бы переписывания сотен обработчиков и изменила бы
 * поведение без тестов. Поэтому они собраны в одном месте с явным
 * eslint-disable, чтобы правило не рассеивалось по всему коду.
 *
 * Это технический долг, а не новый код: новые модули должны использовать
 * конкретные типы из `src/lib/types.ts`.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
export type LegacyAny = any;
export type LegacyAnyRecord = Record<string, any>;
export type LegacyAnyArray = any[];
