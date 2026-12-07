package ru.okiok.mobile.data.remote

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import ru.okiok.mobile.data.model.AppNotification
import ru.okiok.mobile.data.model.AuthResult
import ru.okiok.mobile.data.model.AuthUser
import ru.okiok.mobile.data.model.CategoryNode
import ru.okiok.mobile.data.model.Conversation
import ru.okiok.mobile.data.model.Listing
import ru.okiok.mobile.data.model.ListingAttribute
import ru.okiok.mobile.data.model.Message
import ru.okiok.mobile.data.model.SiteSettings
import ru.okiok.mobile.data.model.UserProfile

internal fun JsonElement?.text(): String = when (this) {
    is JsonPrimitive -> content
    is JsonNull, null -> ""
    else -> toString()
}

internal fun JsonObject.str(key: String): String = this[key].text()

internal fun JsonObject.bool(key: String): Boolean = this[key]?.booleanOrNull == true

internal fun JsonObject.num(key: String): Double = this[key]?.doubleOrNull ?: 0.0

internal fun JsonObject.int(key: String): Int = num(key).toInt()

internal fun JsonElement?.stringList(): List<String> = when (this) {
    is JsonArray -> mapNotNull { element ->
        element.text().takeIf { it.isNotBlank() }
    }
    is JsonPrimitive -> content.takeIf { it.isNotBlank() }?.let { listOf(it) } ?: emptyList()
    else -> emptyList()
}

internal fun JsonObject.nested(key: String): JsonObject = this[key] as? JsonObject ?: JsonObject(emptyMap())

internal fun JsonObject.asListing(): Listing = Listing(
    id = str("id"),
    slug = str("slug"),
    title = str("title"),
    description = str("description"),
    price = str("price"),
    currency = str("currency").ifBlank { "RUB" },
    city = str("city"),
    district = this["district"]?.text()?.takeIf { it.isNotBlank() },
    images = this["images"].stringList(),
    categoryName = str("category_name").ifBlank { str("category_slug") },
    sellerName = str("user_name").ifBlank { str("seller_name") },
    sellerId = str("user_id").ifBlank { str("seller_id") },
    companyName = this["company_name"]?.text()?.takeIf { it.isNotBlank() },
    status = str("status"),
    condition = str("condition"),
    phone = this["phone"]?.text()?.takeIf { it.isNotBlank() },
    hidePhone = bool("hide_phone"),
    views = int("views_count"),
    createdAt = str("created_at"),
    lat = this["lat"]?.doubleOrNull,
    lng = this["lng"]?.doubleOrNull,
    filters = (this["filters"] as? JsonArray).orEmpty().mapNotNull { element ->
        (element as? JsonObject)?.let { obj ->
            val label = obj.str("label")
            val value = obj.str("value_label").ifBlank { obj.str("value") }
            if (label.isBlank() || value.isBlank() || label == "null" || value == "null") null
            else ListingAttribute(label, value)
        }
    },
)

internal fun JsonObject.asCategoryNode(): CategoryNode {
    val children = (this["children"] as? JsonArray).orEmpty().mapNotNull { element ->
        (element as? JsonObject)?.asCategoryNode()
    }
    return CategoryNode(
        id = str("id"),
        name = str("name"),
        slug = str("slug"),
        icon = str("icon"),
        parentId = this["parent_id"]?.text()?.takeIf { it.isNotBlank() },
        children = children,
    )
}

internal fun JsonObject.asSiteSettings(): SiteSettings = SiteSettings(
    siteName = str("site_name").ifBlank { "OkiOk" },
    heroTitle = str("hero_title").ifBlank { "Найдите всё, что нужно" },
    heroSubtitle = str("hero_subtitle").ifBlank { "Тысячи объявлений по всей стране" },
    rules = str("rules"),
    contactEmail = str("contact_email"),
    contactPhone = str("contact_phone"),
    contactName = str("contact_name"),
    contactInn = str("contact_inn"),
    merchantFeePercent = str("merchant_fee_percent"),
    platformMarginPercent = str("platform_margin_percent"),
    mapProvider = str("map_provider"),
)

internal fun JsonObject.asAuthUser(): AuthUser = AuthUser(
    id = str("id"),
    email = str("email"),
    name = str("name"),
    phone = str("phone"),
    role = str("role").ifBlank { "user" },
    businessName = this["business_name"]?.text()?.takeIf { it.isNotBlank() },
    emailVerified = bool("email_verified"),
)

internal fun JsonObject.asAuthResult(): AuthResult {
    val userObj = this["user"] as? JsonObject
    return AuthResult(
        token = this["token"]?.text()?.takeIf { it.isNotBlank() },
        user = userObj?.asAuthUser(),
        requiresVerification = bool("requiresVerification"),
        email = str("email"),
        message = str("message"),
    )
}

internal fun JsonObject.asNotification(): AppNotification = AppNotification(
    id = str("id"),
    title = str("title").ifBlank { "Уведомление" },
    body = str("body").ifBlank { str("message") },
    type = str("type"),
    link = this["link"]?.text()?.takeIf { it.isNotBlank() },
    isRead = bool("read"),
    createdAt = str("created_at"),
)

internal fun JsonObject.asConversation(): Conversation = Conversation(
    id = str("id"),
    title = str("title").ifBlank {
        val other = nested("other_user").str("name")
        other.ifBlank { str("subject").ifBlank { "Переписка" } }
    },
    listingId = this["listing_id"]?.text()?.takeIf { it.isNotBlank() },
    sellerId = this["seller_id"]?.text()?.takeIf { it.isNotBlank() },
    buyerId = this["buyer_id"]?.text()?.takeIf { it.isNotBlank() },
    lastMessage = str("last_message").ifBlank { nested("last_message_obj").str("body") },
    unread = int("unread_count"),
    updatedAt = str("updated_at").ifBlank { str("created_at") },
)

internal fun JsonObject.asMessage(): Message = Message(
    id = str("id"),
    conversationId = str("conversation_id"),
    senderId = str("sender_id"),
    senderName = str("sender_name"),
    body = str("body").ifBlank { str("message") },
    createdAt = str("created_at"),
    attachmentUrl = this["attachment_url"]?.text()?.takeIf { it.isNotBlank() },
)

internal fun JsonObject.asUserProfile(): UserProfile = UserProfile(
    id = str("id"),
    name = str("name"),
    email = str("email"),
    phone = str("phone"),
    role = str("role").ifBlank { "user" },
    city = str("city"),
    avatar = str("avatar").ifBlank { str("avatar_url") },
    businessName = this["business_name"]?.text()?.takeIf { it.isNotBlank() },
    rating = num("rating"),
    reviewsCount = int("reviews_count"),
    createdAt = str("created_at"),
)

internal fun jsonArray(obj: JsonObject, key: String): List<JsonObject> =
    (obj[key] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
