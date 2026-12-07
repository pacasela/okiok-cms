/**
 * HTTP-ошибки с понятным пользователю сообщением.
 *
 * Использование: throw badRequest('Недостаточно средств на балансе');
 * Глобальный обработчик ошибок в index.js отдаёт клиенту err.publicMessage
 * для статусов < 500, сохраняя текст для бизнес-валидаций (раньше такие
 * ошибки превращались в безликие «Внутренняя ошибка сервера» с кодом 500).
 */
export class HttpError extends Error {
  constructor(status, publicMessage) {
    super(publicMessage);
    this.status = status;
    this.publicMessage = publicMessage;
  }
}

export function badRequest(message) {
  return new HttpError(400, message);
}

export function unauthorized(message = 'Требуется авторизация') {
  return new HttpError(401, message);
}

export function forbidden(message = 'Доступ запрещён') {
  return new HttpError(403, message);
}

export function notFound(message = 'Ресурс не найден') {
  return new HttpError(404, message);
}

export function isUuid(value) {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}