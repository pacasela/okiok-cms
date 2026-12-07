package ru.okiok.mobile.core.network

sealed class AppError(message: String? = null, cause: Throwable? = null) : Exception(message, cause) {
    class Network(cause: Throwable? = null) : AppError("Нет подключения к сети", cause)
    class Timeout(cause: Throwable? = null) : AppError("Сервер не отвечает", cause)
    class Unauthorized(message: String? = null) : AppError(message ?: "Нужна авторизация")
    class Forbidden(message: String? = null) : AppError(message ?: "Недостаточно прав")
    class NotFound(message: String? = null) : AppError(message ?: "Не найдено")
    class Validation(message: String? = null) : AppError(message ?: "Некорректные данные")
    class PaymentRequired(message: String? = null) : AppError(message ?: "Нужна оплата")
    class Server(message: String? = null, cause: Throwable? = null) : AppError(message ?: "Ошибка сервера", cause)
    class Unknown(message: String? = null, cause: Throwable? = null) : AppError(message ?: "Неизвестная ошибка", cause)
}
