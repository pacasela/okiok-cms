package ru.okiok.mobile.core.network

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import retrofit2.HttpException
import java.io.IOException
import java.net.SocketTimeoutException

@Serializable
data class ApiErrorBody(
    val error: String? = null,
    val message: String? = null,
    @SerialName("code") val code: String? = null,
)

suspend fun <T> safeApiCall(call: suspend () -> T): ApiResult<T> = try {
    ApiResult.Ok(call())
} catch (e: HttpException) {
    val body = e.response()?.errorBody()?.string()
    val parsed = body?.let { runCatching { Json { ignoreUnknownKeys = true }.decodeFromString(ApiErrorBody.serializer(), it) }.getOrNull() }
    val msg = parsed?.error ?: parsed?.message
    val err = when (e.code()) {
        401 -> AppError.Unauthorized(msg)
        403 -> AppError.Forbidden(msg)
        404 -> AppError.NotFound(msg)
        402 -> AppError.PaymentRequired(msg)
        422, 400 -> AppError.Validation(msg)
        in 500..599 -> AppError.Server(msg, e)
        else -> AppError.Unknown(msg, e)
    }
    ApiResult.Err(err)
} catch (e: SocketTimeoutException) {
    ApiResult.Err(AppError.Timeout(e))
} catch (e: IOException) {
    ApiResult.Err(AppError.Network(e))
} catch (e: Throwable) {
    ApiResult.Err(AppError.Unknown(e.message, e))
}
