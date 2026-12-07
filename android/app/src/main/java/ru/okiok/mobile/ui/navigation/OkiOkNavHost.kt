package ru.okiok.mobile.ui.navigation

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable

@Composable
fun OkiOkNavHost(navController: NavHostController, modifier: Modifier = Modifier) {
    NavHost(navController = navController, startDestination = Routes.FEED, modifier = modifier) {
        composable(Routes.FEED) { Placeholder("Лента объявлений") }
        composable(Routes.SEARCH) { Placeholder("Поиск") }
        composable(Routes.CATEGORIES) { Placeholder("Категории") }
        composable(Routes.LISTING) { Placeholder("Карточка объявления") }
        composable(Routes.LISTING_BY_SLUG) { Placeholder("Карточка объявления") }
        composable(Routes.AUTH) { Placeholder("Вход / регистрация") }
        composable(Routes.PUBLISH) { Placeholder("Разместить объявление") }
        composable(Routes.EDIT_LISTING) { Placeholder("Редактировать объявление") }
        composable(Routes.PROMOTE) { Placeholder("Продвижение") }
        composable(Routes.MY_LISTINGS) { Placeholder("Мои объявления") }
        composable(Routes.FAVORITES) { Placeholder("Избранное") }
        composable(Routes.NOTIFICATIONS) { Placeholder("Уведомления") }
        composable(Routes.WALLET) { Placeholder("Кошелёк") }
        composable(Routes.CHATS) { Placeholder("Сообщения") }
        composable(Routes.CHAT) { Placeholder("Чат") }
        composable(Routes.AUTO_REPLIES) { Placeholder("Автоответы") }
        composable(Routes.PROFILE) { Placeholder("Профиль") }
        composable(Routes.EDIT_PROFILE) { Placeholder("Редактирование профиля") }
        composable(Routes.SETTINGS) { Placeholder("Настройки") }
        composable(Routes.MESSENGER_SETTINGS) { Placeholder("Настройки мессенджеров") }
        composable(Routes.REVIEWS) { Placeholder("Отзывы") }
        composable(Routes.STORES) { Placeholder("Магазины") }
        composable(Routes.SHOPS) { Placeholder("Шопсы") }
        composable(Routes.STORE) { Placeholder("Витрина продавца") }
        composable(Routes.COMPANY) { Placeholder("Компания") }
        composable(Routes.COMPANY_JOIN) { Placeholder("Вступление в компанию") }
        composable(Routes.COMPANY_EDIT) { Placeholder("Редактирование компании") }
        composable(Routes.CREATE_COMPANY) { Placeholder("Создать компанию") }
        composable(Routes.CREATE_SHOP) { Placeholder("Создать шопс") }
        composable(Routes.STORIES) { Placeholder("Сторис") }
        composable(Routes.PRICING) { Placeholder("Тарифы") }
        composable(Routes.CONTACTS) { Placeholder("Контакты") }
        composable(Routes.RULES) { Placeholder("Правила") }
        composable(Routes.LEGAL_TERMS) { Placeholder("Пользовательское соглашение") }
        composable(Routes.LEGAL_PRIVACY) { Placeholder("Политика конфиденциальности") }
        composable(Routes.LEGAL_OFFER) { Placeholder("Оферта") }
        composable(Routes.LEGAL_USER_AGREEMENT) { Placeholder("Соглашение") }
        composable(Routes.FORUM) { Placeholder("Форум") }
        composable(Routes.FORUM_TOPIC) { Placeholder("Тема форума") }
        composable(Routes.PAYMENT_SUCCESS) { Placeholder("Оплата успешна") }
        composable(Routes.PAYMENT_ERROR) { Placeholder("Ошибка оплаты") }
        composable(Routes.STAFF) { Placeholder("Панель сотрудника") }
    }
}

@Composable
private fun Placeholder(title: String) {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Text(title)
    }
}
