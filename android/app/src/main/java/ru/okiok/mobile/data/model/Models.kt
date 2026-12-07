package ru.okiok.mobile.data.model

data class Listing(
    val id: String,
    val slug: String = "",
    val title: String,
    val description: String = "",
    val price: String = "",
    val currency: String = "RUB",
    val city: String = "",
    val district: String? = null,
    val images: List<String> = emptyList(),
    val categoryName: String = "",
    val sellerName: String = "",
    val sellerId: String = "",
    val companyName: String? = null,
    val status: String = "",
    val condition: String = "",
    val phone: String? = null,
    val hidePhone: Boolean = false,
    val views: Int = 0,
    val createdAt: String = "",
    val lat: Double? = null,
    val lng: Double? = null,
    val filters: List<ListingAttribute> = emptyList(),
)

data class ListingAttribute(
    val label: String,
    val value: String,
)

data class CategoryNode(
    val id: String,
    val name: String,
    val slug: String,
    val icon: String = "",
    val parentId: String? = null,
    val children: List<CategoryNode> = emptyList(),
)

data class SiteSettings(
    val siteName: String = "OkiOk",
    val heroTitle: String = "Наайдите всё, что нужно",
    val heroSubtitle: String = "Тысячи объявлений по всей стране",
    val rules: String = "",
    val contactEmail: String = "",
    val contactPhone: String = "",
    val contactName: String = "",
    val contactInn: String = "",
    val merchantFeePercent: String = "",
    val platformMarginPercent: String = "",
    val mapProvider: String = "",
)

data class AuthUser(
    val id: String = "",
    val email: String = "",
    val name: String = "",
    val phone: String = "",
    val role: String = "user",
    val businessName: String? = null,
    val emailVerified: Boolean = false,
)

data class AuthResult(
    val token: String? = null,
    val user: AuthUser? = null,
    val requiresVerification: Boolean = false,
    val email: String = "",
    val message: String = "",
)

data class AppNotification(
    val id: String,
    val title: String = "",
    val body: String = "",
    val type: String = "",
    val link: String? = null,
    val isRead: Boolean = false,
    val createdAt: String = "",
)

data class Conversation(
    val id: String,
    val title: String = "",
    val listingId: String? = null,
    val sellerId: String? = null,
    val buyerId: String? = null,
    val lastMessage: String = "",
    val unread: Int = 0,
    val updatedAt: String = "",
)

data class Message(
    val id: String,
    val conversationId: String,
    val senderId: String = "",
    val senderName: String = "",
    val body: String = "",
    val createdAt: String = "",
    val attachmentUrl: String? = null,
)

data class UserProfile(
    val id: String,
    val name: String = "",
    val email: String = "",
    val phone: String = "",
    val role: String = "user",
    val city: String = "",
    val avatar: String = "",
    val businessName: String? = null,
    val rating: Double = 0.0,
    val reviewsCount: Int = 0,
    val createdAt: String = "",
)
