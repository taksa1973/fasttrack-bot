"""
Fast Track Bot — подсказывает, есть ли в аэропорту Mastercard Fast Track,
доступный по карте MBANK Mastercard World Elite.

Гибрид: выверенный справочник аэропортов Mastercard + Groq для незнакомых.
UX — кнопками. Только бесплатные сервисы (Telegram Bot API + Groq free tier).
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
from pathlib import Path

import httpx
from aiogram import Bot, Dispatcher, F
from aiogram.enums import ParseMode
from aiogram.filters import Command, CommandStart
from aiogram.types import (
    CallbackQuery,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    KeyboardButton,
    Message,
    ReplyKeyboardMarkup,
)
from dotenv import load_dotenv

load_dotenv()

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("fasttrack-bot")

BOT_TOKEN = os.getenv("BOT_TOKEN", "").strip()
GROQ_API_KEY = os.getenv("GROQ_API_KEY", "").strip()
GROQ_MODEL = os.getenv("GROQ_MODEL", "llama-3.3-70b-versatile").strip()

if not BOT_TOKEN:
    raise SystemExit("Не задан BOT_TOKEN (см. .env.example)")

# --- Данные ---------------------------------------------------------------
DATA = json.loads((Path(__file__).parent / "airports.json").read_text(encoding="utf-8"))
AIRPORTS = DATA["airports"]
META = DATA["meta"]

# Индексы для быстрого поиска
BY_CODE = {a["code"].upper(): a for a in AIRPORTS}
BY_ALIAS = {}
for a in AIRPORTS:
    BY_ALIAS[a["city"].lower()] = a
    for al in a.get("aliases", []):
        BY_ALIAS[al.lower()] = a

MC_APP = 'приложении <b>Mastercard Travel Experiences</b> (travelexperiences.mastercard.com)'
LINK_VABA = "https://vaba.io"
LINK_AIRPORTASSIST = "https://www.airportassist.com"
LINK_MC = "https://travelexperiences.mastercard.com/airport-list"

# --- Клавиатуры -----------------------------------------------------------
MENU_CHECK = "🔎 Проверить аэропорт"
MENU_CARD = "🧳 Моя карта (MBANK World Elite)"
MENU_HOW = "ℹ️ Как это работает"

MAIN_KB = ReplyKeyboardMarkup(
    keyboard=[
        [KeyboardButton(text=MENU_CHECK)],
        [KeyboardButton(text=MENU_CARD), KeyboardButton(text=MENU_HOW)],
    ],
    resize_keyboard=True,
    input_field_placeholder="Пришли код аэропорта, напр. IST",
)


def result_kb(show_buy: bool = True) -> InlineKeyboardMarkup:
    rows = [[InlineKeyboardButton(text="🔁 Другой аэропорт", callback_data="again")]]
    extra = [InlineKeyboardButton(text="🛋 Лаунжи (LoungeKey)", callback_data="lounge")]
    if show_buy:
        extra.insert(0, InlineKeyboardButton(text="🛒 Купить проход", callback_data="buy"))
    rows.append(extra)
    return InlineKeyboardMarkup(inline_keyboard=rows)


# --- Логика ---------------------------------------------------------------
def find_airport(query: str):
    q = query.strip().lower()
    q_code = re.sub(r"[^a-z]", "", q).upper()
    if len(q_code) == 3 and q_code in BY_CODE:
        return BY_CODE[q_code]
    if q in BY_ALIAS:
        return BY_ALIAS[q]
    # частичное совпадение по названию/алиасу
    for key, a in BY_ALIAS.items():
        if q and (q in key or key in q):
            return a
    return None


def format_found(a: dict) -> str:
    note = f"\n📍 {a['note']}." if a.get("note") else ""
    return (
        f"✅ {a['flag']} <b>{a['city']} ({a['code']})</b> — <b>есть Mastercard Fast Track</b>\n\n"
        f"По твоей <b>MBANK World Elite</b> это <b>бесплатно</b>.{note}\n\n"
        f"<b>Как пройти:</b>\n"
        f"1. Открой {MC_APP}\n"
        f"2. Забронируй Fast Track под свой рейс <b>заранее</b> (лучше за ~72 ч)\n"
        f"3. Покажи QR на выделенной полосе досмотра\n\n"
        f"🛋 Плюс по World Elite — <b>безлимитный лаунж LoungeKey</b> (вход по карте в приложении LoungeKey)."
    )


async def groq_assess(query: str, label: str) -> str | None:
    """Оценка для аэропортов вне справочника. Возвращает текст или None."""
    if not GROQ_API_KEY:
        return None
    prompt = (
        f"Аэропорт: {label}. Кратко и честно, на русском (2–3 предложения): "
        f"есть ли в этом аэропорту Mastercard Airport Security Fast Track (приоритет на досмотре) "
        f"для карт Mastercard World Elite; если точно не знаешь — скажи 'не подтверждено'. "
        f"Затем: есть ли там платный fast track, который можно купить онлайн. "
        f"Не выдумывай факты, лучше признай неопределённость."
    )
    try:
        async with httpx.AsyncClient(timeout=20) as client:
            r = await client.post(
                "https://api.groq.com/openai/v1/chat/completions",
                headers={"Authorization": f"Bearer {GROQ_API_KEY}"},
                json={
                    "model": GROQ_MODEL,
                    "messages": [
                        {"role": "system", "content": "Ты точный тревел-ассистент. Не выдумываешь."},
                        {"role": "user", "content": prompt},
                    ],
                    "temperature": 0.2,
                    "max_tokens": 220,
                },
            )
            r.raise_for_status()
            return r.json()["choices"][0]["message"]["content"].strip()
    except Exception as e:  # noqa: BLE001
        log.warning("Groq error: %s", e)
        return None


def format_not_found(label: str, ai: str | None) -> str:
    ai_block = f"\n🤖 <i>Оценка ИИ (не гарантия):</i> {ai}\n" if ai else ""
    return (
        f"❔ <b>{label}</b> нет в моём выверенном списке аэропортов Mastercard Fast Track.\n"
        f"{ai_block}\n"
        f"<b>Что делать:</b>\n"
        f"• Проверь актуальный список и наличие в терминале в {MC_APP}\n"
        f"• Купить разовый проход: <a href=\"{LINK_VABA}\">VABA</a> / "
        f"<a href=\"{LINK_AIRPORTASSIST}\">AirportAssist</a>\n"
        f"• По World Elite почти везде есть <b>лаунж LoungeKey</b> — проверь в приложении LoungeKey (работает куда шире, чем fast track)."
    )


# --- Тексты меню ----------------------------------------------------------
WELCOME = (
    "✈️ <b>Fast Track бот</b>\n\n"
    "Скажу, есть ли в аэропорту <b>Mastercard Fast Track</b> — тот самый приоритетный "
    "проход на досмотре, что бесплатен по твоей <b>MBANK World Elite</b>.\n\n"
    "Пришли <b>код аэропорта</b> (напр. <code>IST</code>) или название города — и я проверю.\n\n"
    f"📋 В базе {len(AIRPORTS)} аэропортов Mastercard; для остальных подскажу через поиск."
)

HOW_TEXT = (
    "ℹ️ <b>Как это работает</b>\n\n"
    "Fast track по картам World Elite — это <b>единая программа Mastercard</b> "
    "(Airport Security Fast Track), а не фишка банка. Ключевое:\n\n"
    "• Работает только в <b>ограниченном списке аэропортов</b> (в основном Европа + Турция) — "
    "не во всех аэропортах мира.\n"
    "• Проход надо <b>бронировать заранее в приложении</b> Mastercard Travel Experiences под рейс.\n"
    "• Это приоритет на <b>досмотре</b>, а не на паспортном контроле (кроме Стамбула и единичных).\n"
    "• «Безлимит» = число проходов, а не аэропортов.\n\n"
    f"Актуальный список: <a href=\"{LINK_MC}\">Mastercard Travel Experiences</a>."
)

CARD_TEXT = (
    "🧳 <b>Твоя карта — MBANK Mastercard World Elite</b>\n\n"
    "Что она даёт в аэропорту:\n"
    "• <b>Fast Track</b> — приоритет на досмотре в аэропортах из программы Mastercard "
    "(бронь в приложении Mastercard Travel Experiences).\n"
    "• <b>LoungeKey</b> — безлимитный доступ в 1100+ бизнес-залов по миру (вход по карте в приложении LoungeKey). "
    "Работает намного шире, чем fast track.\n"
    "• Страховка путешественника до $500 000, Flexiroam eSIM (3 ГБ).\n\n"
    "⚠️ В домашнем Манасе (Бишкек) — только лаунж, не fast track.\n"
    "⚠️ Fast track нет в США, большинстве СНГ, Дубае, на Ближнем Востоке — там бери платный проход."
)

BUY_TEXT = (
    "🛒 <b>Купить разовый проход</b>\n\n"
    "Там, где Mastercard fast track не работает, можно купить проход на конкретный рейс:\n"
    f"• <a href=\"{LINK_VABA}\">VABA</a> — агрегатор fast track по аэропортам\n"
    f"• <a href=\"{LINK_AIRPORTASSIST}\">AirportAssist</a> — 1156 аэропортов в 195 странах\n"
    "• Часто дешевле — на сайте самого аэропорта в разделе Fast Track.\n\n"
    "Цена обычно $20–100 с человека."
)

LOUNGE_TEXT = (
    "🛋 <b>Лаунжи по World Elite (LoungeKey)</b>\n\n"
    "Твоя MBANK World Elite даёт <b>безлимитный</b> доступ в 1100+ бизнес-залов по миру.\n\n"
    "<b>Как войти:</b> поставь приложение <b>LoungeKey</b>, добавь карту, на месте покажи "
    "карту/QR из приложения. Работает почти везде, где есть партнёрский лаунж (шире, чем fast track).\n\n"
    "Гостей обычно можно провести за доплату — смотри условия в приложении."
)


# --- Хендлеры -------------------------------------------------------------
dp = Dispatcher()


@dp.message(CommandStart())
async def on_start(m: Message):
    await m.answer(WELCOME, reply_markup=MAIN_KB)


@dp.message(Command("help"))
async def on_help(m: Message):
    await m.answer(HOW_TEXT, disable_web_page_preview=True)


@dp.message(F.text == MENU_CHECK)
async def on_check(m: Message):
    await m.answer("Пришли <b>код аэропорта</b> (напр. <code>IST</code>, <code>BCN</code>) или название города 👇")


@dp.message(F.text == MENU_HOW)
async def on_how(m: Message):
    await m.answer(HOW_TEXT, disable_web_page_preview=True)


@dp.message(F.text == MENU_CARD)
async def on_card(m: Message):
    await m.answer(CARD_TEXT)


@dp.message(F.text)
async def on_query(m: Message):
    query = (m.text or "").strip()
    if not query:
        return
    a = find_airport(query)
    if a:
        await m.answer(format_found(a), reply_markup=result_kb(show_buy=False),
                       disable_web_page_preview=True)
        return
    # Незнакомый аэропорт → Groq
    thinking = await m.answer("🔎 Проверяю…")
    ai = await groq_assess(query, query)
    await thinking.delete()
    await m.answer(format_not_found(query, ai), reply_markup=result_kb(show_buy=True),
                   disable_web_page_preview=True)


@dp.callback_query(F.data == "again")
async def cb_again(c: CallbackQuery):
    await c.message.answer("Пришли код или название следующего аэропорта 👇")
    await c.answer()


@dp.callback_query(F.data == "buy")
async def cb_buy(c: CallbackQuery):
    await c.message.answer(BUY_TEXT, disable_web_page_preview=True)
    await c.answer()


@dp.callback_query(F.data == "lounge")
async def cb_lounge(c: CallbackQuery):
    await c.message.answer(LOUNGE_TEXT)
    await c.answer()


TG_PROXY = os.getenv("TG_PROXY", "").strip() or None  # напр. socks5://127.0.0.1:40000 (WARP)


def make_bot() -> Bot:
    # Прокси для Telegram, если api.telegram.org заблокирован у хостера (напр. WARP SOCKS5).
    session = None
    if TG_PROXY:
        from aiogram.client.session.aiohttp import AiohttpSession
        session = AiohttpSession(proxy=TG_PROXY)
    # aiogram >=3.7 требует DefaultBotProperties; на старых версиях — parse_mode напрямую
    try:
        from aiogram.client.default import DefaultBotProperties
        return Bot(token=BOT_TOKEN, session=session, default=DefaultBotProperties(parse_mode=ParseMode.HTML))
    except ImportError:
        return Bot(token=BOT_TOKEN, session=session, parse_mode=ParseMode.HTML)


async def main():
    bot = make_bot()
    log.info("Bot started. Airports in base: %d. Groq: %s. Proxy: %s",
             len(AIRPORTS), "on" if GROQ_API_KEY else "off", TG_PROXY or "нет")
    await bot.delete_webhook(drop_pending_updates=True)
    await dp.start_polling(bot)


if __name__ == "__main__":
    asyncio.run(main())
