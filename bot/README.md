# Бот на Cloudflare Workers

Приветствие на /start с кнопками. Бесплатного тарифа достаточно.

1. Cloudflare → **Workers & Pages** → создать приложение → импорт репозитория GitHub → `alchemy-universe`.
2. **Project name** `alchemy-bot`, **Build command** пусто,
   **Deploy command** `npx wrangler deploy --config bot/wrangler.toml`, остальное не менять.
3. У созданного Worker: **Settings → Variables and Secrets → Add**, тип **Secret**, имя `BOT_TOKEN`,
   значение — токен из @BotFather. Затем **Deploy**.
4. Открыть в браузере `https://<адрес Worker>/setup` — должно появиться «Готово!».

## Подсказки за Telegram Stars
- Цены и условия — в начале `worker.js`. Счёт хранится в Durable Objects, создаётся сам при запуске.
- Продажи включаются, когда заданы `SUPPORT_URL` в `wrangler.toml`, секрет `ADMIN_ID` в Cloudflare (твой номер,
  бот покажет его по /paysupport) и адрес сервера в `hints.js` (`HINT_API`).
- Вопросы об оплате: игрок пишет боту через /paysupport, владельцу приходит карточка; ответ на неё уходит игроку.
- После смены адреса Worker и после первого запуска с оплатой ещё раз открыть `/setup`.
- Возврат: кнопка «Вернуть» под карточкой вопроса от игрока. Вручную владелец пишет боту
  `/refund <номер игрока> <код платежа>` — то и другое игрок видит по /paysupport.

## Обновления
Дальше бот обновляется сам при изменениях в `main`. Ссылки на поддержку и чат — в `wrangler.toml`.
Если токен сменили, обновить секрет и ещё раз открыть `/setup`.
Токен никому не присылать и в репозиторий не класть.

Проверка: `node bot/test.mjs`.
