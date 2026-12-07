package ru.okiok.mobile.ui.navigation

import java.net.URLEncoder

object Routes {
    const val FEED = "feed"
    const val SEARCH = "search?categoryId={categoryId}&q={q}&city={city}"
    fun search(categoryId: String? = null, q: String? = null, city: String? = null): String =
        "search?categoryId=${categoryId.orEmpty()}&q=${enc(q)}&city=${enc(city)}"

    const val CATEGORIES = "categories"
    const val LISTING = "listing/{id}"
    fun listing(id: String) = "listing/$id"
    const val LISTING_BY_SLUG = "product/{slug}"
    fun listingBySlug(slug: String) = "product/$slug"

    const val AUTH = "auth?mode={mode}&next={next}"
    fun auth(mode: String = "login", next: String? = null) = "auth?mode=$mode&next=${enc(next)}"

    const val PUBLISH = "publish"
    const val EDIT_LISTING = "edit/{id}"
    fun editListing(id: String) = "edit/$id"
    const val PROMOTE = "promote/{id}"
    fun promote(id: String) = "promote/$id"

    const val MY_LISTINGS = "my-listings"
    const val FAVORITES = "favorites"
    const val NOTIFICATIONS = "notifications"
    const val WALLET = "wallet"
    const val CHATS = "chats"
    const val CHAT = "chat/{id}"
    fun chat(id: String) = "chat/$id"
    const val AUTO_REPLIES = "auto-replies"

    const val PROFILE = "profile"
    const val EDIT_PROFILE = "edit-profile"
    const val SETTINGS = "settings"
    const val MESSENGER_SETTINGS = "messenger-settings"
    const val REVIEWS = "reviews/{targetType}/{targetId}?name={name}"
    fun reviews(targetType: String, targetId: String, name: String = "") =
        "reviews/$targetType/$targetId?name=${enc(name)}"

    const val STORES = "stores"
    const val SHOPS = "shops"
    const val STORE = "store/{userId}"
    fun store(userId: String) = "store/$userId"
    const val COMPANY = "company/{slugOrId}"
    fun company(slugOrId: String) = "company/$slugOrId"
    const val COMPANY_JOIN = "company-join/{code}"
    fun companyJoin(code: String) = "company-join/$code"
    const val COMPANY_EDIT = "company-edit/{id}"
    fun companyEdit(id: String) = "company-edit/$id"
    const val CREATE_COMPANY = "create-company"
    const val CREATE_SHOP = "create-shop"
    const val STORIES = "stories?index={index}"
    fun stories(index: Int = 0) = "stories?index=$index"

    const val PRICING = "pricing?listingId={listingId}"
    fun pricing(listingId: String? = null) = "pricing?listingId=${listingId.orEmpty()}"
    const val CONTACTS = "contacts"
    const val RULES = "rules"
    const val LEGAL_TERMS = "legal/terms"
    const val LEGAL_PRIVACY = "legal/privacy"
    const val LEGAL_OFFER = "legal/offer"
    const val LEGAL_USER_AGREEMENT = "legal/user-agreement"
    const val FORUM = "forum"
    const val FORUM_TOPIC = "forum/topic/{id}"
    fun forumTopic(id: String) = "forum/topic/$id"
    const val PAYMENT_SUCCESS = "payment-success"
    const val PAYMENT_ERROR = "payment-error"
    const val STAFF = "staff"

    private fun enc(v: String?): String = URLEncoder.encode(v.orEmpty(), "UTF-8")
}
