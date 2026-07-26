#!/usr/bin/env bash
# Fast Track бот — разворачивание на Ubuntu/Debian-сервере одной командой.
# СЕКРЕТЫ НЕ ХРАНЯТСЯ В РЕПОЗИТОРИИ — передаются при запуске:
#
#   sudo BOT_TOKEN='123:AA...' GROQ_API_KEY='gsk_...' bash deploy.sh
#
# Скрипт сам определит, заблокирован ли Telegram у хостера, и при необходимости
# поставит Cloudflare WARP (бесплатный SOCKS5-прокси) для обхода блокировки.
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
DIR="$(pwd)"

: "${BOT_TOKEN:?Задай секреты: BOT_TOKEN=... GROQ_API_KEY=... bash deploy.sh}"
GROQ_API_KEY="${GROQ_API_KEY:-}"

echo "[1/6] Системные пакеты"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq python3-venv curl gnupg >/dev/null

echo "[2/6] venv + зависимости"
python3 -m venv venv
venv/bin/pip install -q --upgrade pip
venv/bin/pip install -q -r requirements.txt

echo "[3/6] Проверка доступа к Telegram"
TG_PROXY=""
WARP_DEP=""
if curl -4 -s -o /dev/null --max-time 8 "https://api.telegram.org/bot${BOT_TOKEN}/getMe"; then
  echo "     Telegram доступен напрямую — WARP не нужен"
else
  echo "     Telegram недоступен напрямую — ставлю Cloudflare WARP (proxy)"
  if ! command -v warp-cli >/dev/null 2>&1; then
    curl -fsSL https://pkg.cloudflareclient.com/pubkey.gpg | gpg --yes --dearmor -o /usr/share/keyrings/cloudflare-warp-archive-keyring.gpg
    echo "deb [signed-by=/usr/share/keyrings/cloudflare-warp-archive-keyring.gpg] https://pkg.cloudflareclient.com/ $(lsb_release -cs 2>/dev/null || echo focal) main" > /etc/apt/sources.list.d/cloudflare-client.list
    apt-get update -qq
    apt-get install -y -qq cloudflare-warp >/dev/null
  fi
  systemctl enable --now warp-svc >/dev/null 2>&1 || systemctl start warp-svc || true
  for i in $(seq 1 15); do warp-cli --accept-tos status >/dev/null 2>&1 && break; sleep 2; done
  warp-cli --accept-tos registration delete >/dev/null 2>&1 || true
  warp-cli --accept-tos registration new >/dev/null 2>&1 || true
  warp-cli --accept-tos mode proxy >/dev/null 2>&1 || true
  warp-cli --accept-tos connect >/dev/null 2>&1 || true
  echo -n "     жду доступ к Telegram через WARP"
  for i in $(seq 1 20); do
    if curl --socks5-hostname 127.0.0.1:40000 -s -o /dev/null --max-time 5 "https://api.telegram.org/bot${BOT_TOKEN}/getMe"; then echo " — ok"; break; fi
    echo -n "."; sleep 2
  done
  venv/bin/pip install -q aiohttp_socks
  TG_PROXY="socks5://127.0.0.1:40000"
  WARP_DEP="warp-svc.service"
fi

echo "[4/6] .env (секреты, права 600)"
( umask 177; cat > .env <<EOF
BOT_TOKEN=${BOT_TOKEN}
GROQ_API_KEY=${GROQ_API_KEY}
GROQ_MODEL=llama-3.3-70b-versatile
TG_PROXY=${TG_PROXY}
EOF
)

echo "[5/6] systemd-сервис"
{
  echo "[Unit]"
  echo "Description=Fast Track Telegram Bot"
  echo "After=network-online.target ${WARP_DEP}"
  echo "Wants=network-online.target"
  [ -n "$WARP_DEP" ] && echo "Requires=${WARP_DEP}"
  echo ""
  echo "[Service]"
  echo "Type=simple"
  echo "WorkingDirectory=${DIR}"
  echo "EnvironmentFile=${DIR}/.env"
  [ -n "$WARP_DEP" ] && echo "ExecStartPre=/bin/bash -c 'warp-cli --accept-tos connect 2>/dev/null || true; for i in \$(seq 1 12); do curl --socks5-hostname 127.0.0.1:40000 -s -o /dev/null --max-time 5 https://api.telegram.org && break; sleep 2; done'"
  echo "ExecStart=${DIR}/venv/bin/python ${DIR}/bot.py"
  echo "Restart=always"
  echo "RestartSec=5"
  echo "User=root"
  echo ""
  echo "[Install]"
  echo "WantedBy=multi-user.target"
} > /etc/systemd/system/fasttrack-bot.service
systemctl daemon-reload
systemctl enable fasttrack-bot >/dev/null 2>&1

echo "[6/6] Запуск"
systemctl restart fasttrack-bot
sleep 3
if systemctl is-active --quiet fasttrack-bot; then
  echo "✅ Готово — бот запущен (systemctl status fasttrack-bot)"
else
  echo "❌ Не стартовал, логи:"; journalctl -u fasttrack-bot -n 20 --no-pager; exit 1
fi
