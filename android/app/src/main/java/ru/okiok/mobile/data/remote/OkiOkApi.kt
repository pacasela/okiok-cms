package ru.okiok.mobile.data.remote

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import okhttp3.MultipartBody
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.Multipart
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Part
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.QueryMap

@Serializable
data class LoginRequest(val email: String, val password: String)

@Serializable
data class RegisterRequest(
    val email: String,
    val password: String,
    val name: String = "",
    val phone: String = "",
)

@Serializable
data class VerifyEmailRequest(val email: String? = null, val code: String? = null, val token: String? = null)

@Serializable
data class ForgotPasswordRequest(val email: String)

@Serializable
data class ResetPasswordRequest(val token: String, val password: String)

@Serializable
data class PushTokenRequest(val token: String, val platform: String = "android", val project: String? = null)

@Serializable
data class NotificationSettingsRequest(val email: Boolean, val site: Boolean)

interface OkiOkApi {
    @GET("settings")
    suspend fun settings(): JsonObject

    @GET("categories")
    suspend fun categories(): JsonObject

    @GET("listings")
    suspend fun listings(@QueryMap params: Map<String, String>): JsonObject

    @GET("listings/featured")
    suspend fun featuredListings(@Query("limit") limit: Int = 12): JsonObject

    @GET("listings/popular")
    suspend fun popularListings(@Query("limit") limit: Int = 12): JsonObject

    @GET("listings/new")
    suspend fun newListings(@Query("limit") limit: Int = 12): JsonObject

    @GET("listings/{slug}")
    suspend fun listingBySlug(@Path("slug") slug: String): JsonObject

    @GET("listings/by-id/{id}")
    suspend fun listingById(@Path("id") id: String): JsonObject

    @GET("listings/user/{userId}")
    suspend fun userListings(@Path("userId") userId: String): JsonObject

    @POST("listings")
    suspend fun createListing(@Body payload: JsonObject): JsonObject

    @PATCH("listings/{id}")
    suspend fun updateListing(@Path("id") id: String, @Body payload: JsonObject): JsonObject

    @DELETE("listings/{id}")
    suspend fun deleteListing(@Path("id") id: String): JsonObject

    @POST("listings/{id}/view")
    suspend fun incrementViews(@Path("id") id: String): JsonObject

    @POST("auth/login")
    suspend fun login(@Body request: LoginRequest): JsonObject

    @POST("auth/register")
    suspend fun register(@Body request: RegisterRequest): JsonObject

    @POST("auth/verify-email")
    suspend fun verifyEmail(@Body request: VerifyEmailRequest): JsonObject

    @POST("auth/resend-code")
    suspend fun resendCode(@Body request: Map<String, String>): JsonObject

    @POST("auth/forgot-password")
    suspend fun forgotPassword(@Body request: ForgotPasswordRequest): JsonObject

    @POST("auth/reset-password")
    suspend fun resetPassword(@Body request: ResetPasswordRequest): JsonObject

    @GET("auth/me")
    suspend fun me(): JsonObject

    @POST("auth/logout")
    suspend fun logout(): JsonObject

    @POST("auth/push-token")
    suspend fun registerPushToken(@Body request: PushTokenRequest): JsonObject

    @DELETE("auth/push-token")
    suspend fun unregisterPushToken(@Body request: Map<String, String>): JsonObject

    @GET("favorites")
    suspend fun favorites(): JsonObject

    @GET("favorites/check/{listingId}")
    suspend fun isFavorite(@Path("listingId") listingId: String): JsonObject

    @POST("favorites/{listingId}")
    suspend fun addFavorite(@Path("listingId") listingId: String): JsonObject

    @DELETE("favorites/{listingId}")
    suspend fun removeFavorite(@Path("listingId") listingId: String): JsonObject

    @GET("notifications")
    suspend fun notifications(@Query("limit") limit: Int = 50, @Query("offset") offset: Int = 0): JsonObject

    @GET("notifications/unread-count")
    suspend fun unreadCount(): JsonObject

    @POST("notifications/{id}/read")
    suspend fun markNotificationRead(@Path("id") id: String): JsonObject

    @POST("notifications/read-all")
    suspend fun markAllNotificationsRead(): JsonObject

    @GET("notifications/settings")
    suspend fun notificationSettings(): JsonObject

    @PUT("notifications/settings")
    suspend fun updateNotificationSettings(@Body request: NotificationSettingsRequest): JsonObject

    @GET("conversations")
    suspend fun conversations(@Query("limit") limit: Int = 100): JsonObject

    @GET("conversations/{id}")
    suspend fun conversation(@Path("id") id: String): JsonObject

    @GET("conversations/{id}/messages")
    suspend fun messages(@Path("id") id: String, @Query("limit") limit: Int = 200): JsonObject

    @POST("conversations/{id}/messages")
    suspend fun sendMessage(@Path("id") id: String, @Body body: Map<String, String>): JsonObject

    @PATCH("conversations/{id}/read")
    suspend fun markConversationRead(@Path("id") id: String): JsonObject

    @POST("conversations")
    suspend fun createConversation(@Body body: Map<String, String>): JsonObject

    @GET("profiles/me")
    suspend fun myProfile(): JsonObject

    @GET("profiles/{userId}")
    suspend fun profile(@Path("userId") userId: String): JsonObject

    @PATCH("profiles/me")
    suspend fun updateProfile(@Body payload: JsonObject): JsonObject

    @GET("reviews")
    suspend fun reviews(@Query("target_type") targetType: String, @Query("target_id") targetId: String): JsonObject

    @Multipart
    @POST("upload")
    suspend fun upload(@Part file: MultipartBody.Part): JsonObject
}
