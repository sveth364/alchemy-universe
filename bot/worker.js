// Бот @alchemia_universumbot на Cloudflare Workers.
// Токен лежит только в секрете BOT_TOKEN в Cloudflare, в коде его нет и быть не должно.
// Адреса:  /setup — подключить бота (открыть один раз в браузере), /webhook — сюда пишет Telegram.

const WELCOME =
  '<b>Алхимия Вселенной</b>\n\n' +
  'Соединяй элементы и открывай новые: от огня и воды или первых частиц до целой Вселенной.\n\n' +
  'Два режима: «Классика» — полегче, «Космос» — для тех, кто любит подумать.';
const HELP =
  '<b>Как играть</b>\n\n' +
  '• Перетащи один элемент на другой: если они сочетаются, появится новый.\n' +
  '• Двойной тап по элементу — его копия.\n' +
  '• Двойной тап по пустому месту — снова стартовые элементы.\n' +
  '• «Список» — всё, что ты уже открыл.\n' +
  '• Застрял? Нажми «Подсказка».\n' +
  '• Кнопка «?» вверху расскажет об элементе.\n\n' +
  'Цель — создать «Вселенную».';
const UNKNOWN = 'Я отвечаю только на кнопки. Чтобы начать игру, нажми «Играть».';

const api = async (env, method, body) => {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  return r.json();
};

// Пароль вебхука выводим из токена: Telegram присылает его в заголовке, чужие запросы отсекаются
async function webhookSecret(env) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('webhook:' + env.BOT_TOKEN));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// Кнопки «Поддержка» и «Чат игроков» видны, только если ссылка задана в wrangler.toml
function keyboard(env, withHelp) {
  const rows = [[{ text: '▶️ Играть', web_app: { url: env.GAME_URL } }]];
  if (withHelp) rows.push([{ text: 'Как играть', callback_data: 'help' }]);
  const links = [];
  if (env.SUPPORT_URL) links.push({ text: 'Поддержка', url: env.SUPPORT_URL });
  if (env.CHAT_URL) links.push({ text: 'Чат игроков', url: env.CHAT_URL });
  if (links.length) rows.push(links);
  return { inline_keyboard: rows };
}

const sendText = (env, chat_id, text, withHelp) =>
  api(env, 'sendMessage', { chat_id, text, parse_mode: 'HTML', reply_markup: keyboard(env, withHelp) });

async function welcome(env, chat_id) {
  const r = await api(env, 'sendPhoto', {
    chat_id, photo: env.GAME_URL + 'img/share.jpg', caption: WELCOME, parse_mode: 'HTML', reply_markup: keyboard(env, true),
  });
  if (!r.ok) {   // картинка не загрузилась — приветствие всё равно должно дойти
    console.warn('sendPhoto:', r.description);
    const t = await sendText(env, chat_id, WELCOME, true);
    if (!t.ok) console.error('sendMessage:', t.description);
  }
}

async function handle(env, u) {
  if (u.callback_query) {
    const q = u.callback_query;
    await api(env, 'answerCallbackQuery', { callback_query_id: q.id });   // убирает «часики» на кнопке
    if (q.data === 'help' && q.message) await sendText(env, q.message.chat.id, HELP, false);
    return;
  }
  const m = u.message;
  if (!m || !m.chat || m.chat.type !== 'private') return;   // в группах молчим
  const cmd = (m.text || '').split(/[\s@]/)[0];
  if (cmd === '/start') return welcome(env, m.chat.id);
  if (cmd === '/help') return sendText(env, m.chat.id, HELP, false);
  if (m.text) return sendText(env, m.chat.id, UNKNOWN, true);
}

async function setup(env, origin) {
  const me = await api(env, 'getMe');
  if (!me.ok) return ['Telegram не принял токен. Проверь секрет BOT_TOKEN: без пробелов и целиком.', 500];
  const steps = [
    ['вебхук', await api(env, 'setWebhook', {
      url: origin + '/webhook', secret_token: await webhookSecret(env), allowed_updates: ['message', 'callback_query'],
    })],
    ['команды', await api(env, 'setMyCommands', {
      commands: [{ command: 'start', description: 'Начать' }, { command: 'help', description: 'Как играть' }],
    })],
  ];
  const bad = steps.filter(([, r]) => !r.ok);
  if (bad.length) return ['Не получилось:\n' + bad.map(([n, r]) => `${n}: ${r.description}`).join('\n'), 500];
  return [`Готово! Бот @${me.result.username} подключён. Открой его в Telegram и отправь /start.`, 200];
}

const text = (s, status = 200) => new Response(s, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!env.BOT_TOKEN) return text('Нет секрета BOT_TOKEN. Добавь его в Cloudflare: Settings → Variables and Secrets.', 500);
    if (url.pathname === '/setup' && req.method === 'GET') {
      try { return text(...await setup(env, url.origin)); }
      catch (e) { console.error('setup:', e.name); return text('Telegram не ответил, попробуй ещё раз.', 502); }
    }
    if (url.pathname === '/webhook' && req.method === 'POST') {
      if (req.headers.get('x-telegram-bot-api-secret-token') !== await webhookSecret(env)) return text('Нет доступа', 403);
      let u; try { u = await req.json(); } catch (e) { return text('Плохой запрос', 400); }
      // отвечаем сразу, иначе Telegram будет присылать то же сообщение повторно
      ctx.waitUntil(handle(env, u).catch(e => console.error('handle:', e.name)));
      return text('ok');
    }
    return text('Бот «Алхимия Вселенной» работает.');
  },
};
