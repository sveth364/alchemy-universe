# Бот на Cloudflare Workers

Приветствие на /start с кнопками. Бесплатного тарифа достаточно.

1. Cloudflare → **Workers & Pages** → создать приложение → импорт репозитория GitHub → `alchemy-universe`.
2. **Project name** `alchemy-bot`, **Build command** пусто,
   **Deploy command** `npx wrangler deploy --config bot/wrangler.toml`, остальное не менять.
3. У созданного Worker: **Settings → Variables and Secrets → Add**, тип **Secret**, имя `BOT_TOKEN`,
   значение — токен из @BotFather. Затем **Deploy**.
4. Открыть в браузере `https://<адрес Worker>/setup` — должно появиться «Готово!».

Дальше бот обновляется сам при изменениях в `main`. Ссылки на поддержку и чат — в `wrangler.toml`.
Если токен сменили, обновить секрет и ещё раз открыть `/setup`.
Токен никому не присылать и в репозиторий не класть.

Проверка: `node bot/test.mjs`.
