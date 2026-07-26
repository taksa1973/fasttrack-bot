// Fast Track бот на Cloudflare Workers — serverless, без сервера, free tier.
// Работает через webhook: Telegram шлёт апдейты на этот Worker.
// Секреты (не в коде): env.BOT_TOKEN, env.GROQ_API_KEY, env.GROQ_MODEL (опц.), env.WEBHOOK_SECRET (опц.)

const AIRPORTS = [
  { code: "IST", city: "Стамбул", country: "Турция", flag: "🇹🇷", aliases: ["istanbul", "стамбул"], note: "Есть приоритет и на паспортном контроле (редкость)" },
  { code: "BCN", city: "Барселона", country: "Испания", flag: "🇪🇸", aliases: ["barcelona", "барселона"] },
  { code: "MAD", city: "Мадрид", country: "Испания", flag: "🇪🇸", aliases: ["madrid", "мадрид"] },
  { code: "ATH", city: "Афины", country: "Греция", flag: "🇬🇷", aliases: ["athens", "афины"] },
  { code: "FCO", city: "Рим (Фьюмичино)", country: "Италия", flag: "🇮🇹", aliases: ["rome", "roma", "рим", "fiumicino", "фьюмичино"] },
  { code: "VCE", city: "Венеция (Марко Поло)", country: "Италия", flag: "🇮🇹", aliases: ["venice", "venezia", "венеция", "marco polo"] },
  { code: "LIN", city: "Милан (Линате)", country: "Италия", flag: "🇮🇹", aliases: ["milan", "milano", "милан", "linate", "линате"] },
  { code: "BGY", city: "Бергамо", country: "Италия", flag: "🇮🇹", aliases: ["bergamo", "бергамо", "orio al serio"] },
  { code: "NAP", city: "Неаполь", country: "Италия", flag: "🇮🇹", aliases: ["naples", "napoli", "неаполь"] },
  { code: "OLB", city: "Ольбия", country: "Италия", flag: "🇮🇹", aliases: ["olbia", "ольбия"] },
  { code: "CTA", city: "Катания", country: "Италия", flag: "🇮🇹", aliases: ["catania", "катания"] },
  { code: "TRN", city: "Турин", country: "Италия", flag: "🇮🇹", aliases: ["turin", "torino", "турин"] },
  { code: "GOA", city: "Генуя", country: "Италия", flag: "🇮🇹", aliases: ["genoa", "genova", "генуя"] },
  { code: "LGW", city: "Лондон (Гатвик)", country: "Великобритания", flag: "🇬🇧", aliases: ["gatwick", "гатвик", "london gatwick"] },
  { code: "LTN", city: "Лондон (Лутон)", country: "Великобритания", flag: "🇬🇧", aliases: ["luton", "лутон", "london luton"] },
  { code: "GLA", city: "Глазго", country: "Великобритания", flag: "🇬🇧", aliases: ["glasgow", "глазго"] },
  { code: "EDI", city: "Эдинбург", country: "Великобритания", flag: "🇬🇧", aliases: ["edinburgh", "эдинбург"] },
  { code: "LPL", city: "Ливерпуль", country: "Великобритания", flag: "🇬🇧", aliases: ["liverpool", "ливерпуль"] },
  { code: "BRS", city: "Бристоль", country: "Великобритания", flag: "🇬🇧", aliases: ["bristol", "бристоль"] },
  { code: "ABZ", city: "Абердин", country: "Великобритания", flag: "🇬🇧", aliases: ["aberdeen", "абердин"] },
  { code: "SOU", city: "Саутгемптон", country: "Великобритания", flag: "🇬🇧", aliases: ["southampton", "саутгемптон"] },
  { code: "NCL", city: "Ньюкасл", country: "Великобритания", flag: "🇬🇧", aliases: ["newcastle", "ньюкасл"] },
  { code: "RIX", city: "Рига", country: "Латвия", flag: "🇱🇻", aliases: ["riga", "рига"] },
];

const BY_CODE = {};
const BY_ALIAS = {};
for (const a of AIRPORTS) {
  BY_CODE[a.code.toUpperCase()] = a;
  BY_ALIAS[a.city.toLowerCase()] = a;
  for (const al of a.aliases || []) BY_ALIAS[al.toLowerCase()] = a;
}

const MENU_CHECK = "🔎 Проверить аэропорт";
const MENU_CARD = "🧳 Моя карта (World Elite)";
const MENU_HOW = "ℹ️ Как это работает";

const MC_APP = 'приложении <b>Mastercard Travel Experiences</b> (travelexperiences.mastercard.com)';
const LINK_VABA = "https://vaba.io";
const LINK_AA = "https://www.airportassist.com";
const LINK_MC = "https://travelexperiences.mastercard.com/airport-list";

const MAIN_KB = {
  keyboard: [[{ text: MENU_CHECK }], [{ text: MENU_CARD }, { text: MENU_HOW }]],
  resize_keyboard: true,
  input_field_placeholder: "Пришли код аэропорта, напр. IST",
};

function resultKb(showBuy) {
  const extra = [];
  if (showBuy) extra.push({ text: "🛒 Купить проход", callback_data: "buy" });
  extra.push({ text: "🛋 Лаунжи (LoungeKey)", callback_data: "lounge" });
  return { inline_keyboard: [[{ text: "🔁 Другой аэропорт", callback_data: "again" }], extra] };
}

const WELCOME =
  "✈️ <b>Fast Track бот</b>\n\n" +
  "Скажу, есть ли в аэропорту <b>Mastercard Fast Track</b> — приоритетный проход на досмотре, " +
  "бесплатный по твоей карте <b>Mastercard World Elite</b>.\n\n" +
  "Пришли <b>код аэропорта</b> (напр. <code>IST</code>) или название города.\n\n" +
  `📋 В базе ${AIRPORTS.length} аэропортов Mastercard; для остальных подскажу через поиск.`;

const HOW_TEXT =
  "ℹ️ <b>Как это работает</b>\n\n" +
  "Fast track по картам World Elite — это <b>единая программа Mastercard</b>, а не фишка банка:\n\n" +
  "• Работает только в <b>ограниченном списке аэропортов</b> (в основном Европа + Турция).\n" +
  "• Проход надо <b>бронировать заранее в приложении</b> Mastercard Travel Experiences.\n" +
  "• Это приоритет на <b>досмотре</b>, а не на паспортном контроле (кроме Стамбула).\n" +
  "• «Безлимит» = число проходов, а не аэропортов.\n\n" +
  `Актуальный список: <a href="${LINK_MC}">Mastercard Travel Experiences</a>.`;

const CARD_TEXT =
  "🧳 <b>Твоя карта — Mastercard World Elite</b>\n\n" +
  "В аэропорту она даёт:\n" +
  "• <b>Fast Track</b> — приоритет на досмотре (бронь в приложении Mastercard Travel Experiences).\n" +
  "• <b>LoungeKey</b> — безлимитный доступ в 1100+ бизнес-залов (шире, чем fast track).\n" +
  "• Страховку до $500 000.\n\n" +
  "⚠️ Fast track нет в США, большинстве СНГ, Дубае — там бери платный проход.";

const BUY_TEXT =
  "🛒 <b>Купить разовый проход</b>\n\n" +
  "Где Mastercard fast track не работает — покупай на конкретный рейс:\n" +
  `• <a href="${LINK_VABA}">VABA</a> — агрегатор fast track\n` +
  `• <a href="${LINK_AA}">AirportAssist</a> — 1156 аэропортов\n` +
  "• Часто дешевле — на сайте самого аэропорта.\n\n" +
  "Обычно $20–100 с человека.";

const LOUNGE_TEXT =
  "🛋 <b>Лаунжи по World Elite (LoungeKey)</b>\n\n" +
  "Безлимитный доступ в 1100+ бизнес-залов по миру.\n\n" +
  "<b>Как войти:</b> приложение <b>LoungeKey</b> → добавь карту → на месте покажи карту/QR. " +
  "Работает почти везде (шире, чем fast track). Гостей обычно можно провести за доплату.";

function findAirport(query) {
  const q = query.trim().toLowerCase();
  const qCode = q.replace(/[^a-z]/g, "").toUpperCase();
  if (qCode.length === 3 && BY_CODE[qCode]) return BY_CODE[qCode];
  if (BY_ALIAS[q]) return BY_ALIAS[q];
  for (const [key, a] of Object.entries(BY_ALIAS)) {
    if (q && (q.includes(key) || key.includes(q))) return a;
  }
  return null;
}

function formatFound(a) {
  const note = a.note ? `\n📍 ${a.note}.` : "";
  return (
    `✅ ${a.flag} <b>${a.city} (${a.code})</b> — <b>есть Mastercard Fast Track</b>\n\n` +
    `По твоей <b>World Elite</b> это <b>бесплатно</b>.${note}\n\n` +
    `<b>Как пройти:</b>\n` +
    `1. Открой ${MC_APP}\n` +
    `2. Забронируй Fast Track под свой рейс <b>заранее</b> (лучше за ~72 ч)\n` +
    `3. Покажи QR на выделенной полосе досмотра\n\n` +
    `🛋 Плюс по World Elite — <b>безлимитный лаунж LoungeKey</b>.`
  );
}

function formatNotFound(label, ai) {
  const aiBlock = ai ? `\n🤖 <i>Оценка ИИ (не гарантия):</i> ${ai}\n` : "";
  return (
    `❔ <b>${label}</b> нет в моём выверенном списке аэропортов Mastercard Fast Track.\n` +
    `${aiBlock}\n` +
    `<b>Что делать:</b>\n` +
    `• Проверь актуальный список в ${MC_APP}\n` +
    `• Купить разовый проход: <a href="${LINK_VABA}">VABA</a> / <a href="${LINK_AA}">AirportAssist</a>\n` +
    `• По World Elite почти везде есть <b>лаунж LoungeKey</b> (работает шире, чем fast track).`
  );
}

async function groqAssess(env, label) {
  if (!env.GROQ_API_KEY) return null;
  const prompt =
    `Аэропорт: ${label}. Кратко и честно, на русском (2–3 предложения): ` +
    `есть ли в этом аэропорту Mastercard Airport Security Fast Track (приоритет на досмотре) ` +
    `для карт Mastercard World Elite; если точно не знаешь — скажи «не подтверждено». ` +
    `Затем: есть ли там платный fast track, который можно купить онлайн. Не выдумывай факты.`;
  try {
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { "Authorization": `Bearer ${env.GROQ_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: env.GROQ_MODEL || "llama-3.3-70b-versatile",
        messages: [
          { role: "system", content: "Ты точный тревел-ассистент. Не выдумываешь." },
          { role: "user", content: prompt },
        ],
        temperature: 0.2,
        max_tokens: 220,
      }),
    });
    if (!r.ok) return null;
    const d = await r.json();
    return d.choices?.[0]?.message?.content?.trim() || null;
  } catch (e) {
    return null;
  }
}

function tg(env, method, payload) {
  return fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
}

async function handleMessage(env, msg) {
  const chatId = msg.chat.id;
  const text = (msg.text || "").trim();
  if (!text) return;

  if (text === "/start") return tg(env, "sendMessage", { chat_id: chatId, text: WELCOME, parse_mode: "HTML", reply_markup: MAIN_KB, disable_web_page_preview: true });
  if (text === "/help" || text === MENU_HOW) return tg(env, "sendMessage", { chat_id: chatId, text: HOW_TEXT, parse_mode: "HTML", disable_web_page_preview: true });
  if (text === MENU_CARD) return tg(env, "sendMessage", { chat_id: chatId, text: CARD_TEXT, parse_mode: "HTML" });
  if (text === MENU_CHECK) return tg(env, "sendMessage", { chat_id: chatId, text: "Пришли <b>код аэропорта</b> (напр. <code>IST</code>, <code>BCN</code>) или название города 👇", parse_mode: "HTML" });

  const a = findAirport(text);
  if (a) {
    return tg(env, "sendMessage", { chat_id: chatId, text: formatFound(a), parse_mode: "HTML", reply_markup: resultKb(false), disable_web_page_preview: true });
  }
  const ai = await groqAssess(env, text);
  return tg(env, "sendMessage", { chat_id: chatId, text: formatNotFound(text, ai), parse_mode: "HTML", reply_markup: resultKb(true), disable_web_page_preview: true });
}

async function handleCallback(env, cq) {
  const chatId = cq.message?.chat?.id;
  const data = cq.data;
  const map = { buy: BUY_TEXT, lounge: LOUNGE_TEXT, again: "Пришли код или название следующего аэропорта 👇" };
  if (chatId && map[data]) {
    await tg(env, "sendMessage", { chat_id: chatId, text: map[data], parse_mode: "HTML", disable_web_page_preview: true });
  }
  return tg(env, "answerCallbackQuery", { callback_query_id: cq.id });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "GET") {
      return new Response("Fast Track bot (Cloudflare Worker) — OK", { status: 200 });
    }
    // Проверка секрета вебхука (если задан)
    if (env.WEBHOOK_SECRET) {
      const got = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
      if (got !== env.WEBHOOK_SECRET) return new Response("forbidden", { status: 403 });
    }
    let update;
    try { update = await request.json(); } catch { return new Response("bad request", { status: 400 }); }

    try {
      if (update.message) await handleMessage(env, update.message);
      else if (update.callback_query) await handleCallback(env, update.callback_query);
    } catch (e) {
      // не роняем вебхук — Telegram иначе будет ретраить
    }
    return new Response("ok", { status: 200 });
  },
};
