# Fast Track Bot

Telegram-бот: подсказывает, есть ли в аэропорту **Mastercard Fast Track**, доступный
бесплатно по карте **Mastercard World Elite**. Если fast track нет — предлагает платный
проход (VABA / AirportAssist) и лаунж LoungeKey.

- **UX кнопками** (reply + inline), без слэш-команд.
- **Гибрид данных:** выверенный справочник аэропортов Mastercard + Groq для незнакомых.
- **Только бесплатные сервисы:** Telegram Bot API + Groq free tier.
- **Обход блокировок:** если у хостера заблокирован Telegram, `deploy.sh` сам ставит
  Cloudflare WARP (SOCKS5) и пускает трафик к Telegram через него.

## 🔐 Секреты
В репозитории **нет** ни токена бота, ни Groq-ключа. Они передаются при деплое и живут
только в `.env` на сервере (`.env` в `.gitignore`).

## 🚀 Деплой на сервер (одна команда)
```bash
# на Ubuntu/Debian-сервере под root
git clone https://github.com/taksa1973/fasttrack-bot.git /opt/fasttrack-bot
cd /opt/fasttrack-bot
sudo BOT_TOKEN='123456:AA...' GROQ_API_KEY='gsk_...' bash deploy.sh
```
`deploy.sh` сам: поставит зависимости, проверит доступ к Telegram (при блокировке — поднимет
WARP), создаст `.env`, настроит systemd-автозапуск и запустит бота.

Проверка / управление:
```bash
systemctl status fasttrack-bot
journalctl -u fasttrack-bot -f
systemctl restart fasttrack-bot
```

## 🔁 Redeploy после переустановки сервера
Всё сносится при переустановке ОС — просто повтори команду деплоя выше. Данные бота
хранить не нужно, справочник аэропортов — в репозитории.

## 🖥 Локальный запуск (для теста)
```bash
python3 -m venv venv && venv/bin/pip install -r requirements.txt
cp .env.example .env      # впиши BOT_TOKEN и GROQ_API_KEY
venv/bin/python bot.py
```

## 🔑 Токен бота
Создаётся у [@BotFather](https://t.me/BotFather): `/newbot`.

## 🗺 Обновить список аэропортов
Список Mastercard fast track конечный и периодически меняется. Правь `airports.json`
(сверяйся с приложением Mastercard Travel Experiences), затем `git pull` на сервере и
`systemctl restart fasttrack-bot`.

## 📁 Файлы
- `bot.py` — логика (aiogram 3, Python 3.8+).
- `airports.json` — справочник аэропортов Mastercard Fast Track.
- `deploy.sh` — установка на сервер (venv, WARP при блокировке, systemd).
- `requirements.txt`, `.env.example`, `fasttrack-bot.service`.
