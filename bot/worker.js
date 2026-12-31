// Бот @alchemia_universumbot на Cloudflare Workers.
// Токен лежит только в секрете BOT_TOKEN в Cloudflare, в коде его нет и быть не должно.
// Адреса:  /setup — подключить бота (открыть в браузере после первого запуска и смены токена/адреса),
//          /webhook — сюда пишет Telegram, /hints — сюда обращается игра за подсказками.

// ---------- Подсказки: условия и цены ----------
const FREE_START = 5;                  // первые подсказки без ожидания
const FREE_PAUSE = 6 * 60 * 1000;      // потом одна бесплатная раз в 6 минут (то же число — HINT_COOLDOWN в index.html)
const PACKS = [{ n: 1, stars: 2 }, { n: 10, stars: 15 }, { n: 30, stars: 35 }];
const INIT_DATA_TTL = 24 * 3600;       // сколько секунд верим подписи Telegram из игры
const word = (n) => n % 10 === 1 && n % 100 !== 11 ? 'подсказка' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'подсказки' : 'подсказок';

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
const TERMS =
  '<b>Условия покупки</b>\n\n' +
  'За Telegram Stars продаются подсказки для игры «Алхимия Вселенной». Они начисляются сразу после оплаты, ' +
  'привязаны к твоему аккаунту Telegram, не сгорают и действуют в обоих режимах.\n\n' +
  'Покупать не обязательно: игру можно пройти целиком бесплатно.\n\n' +
  'Если подсказки не появились или нужен возврат звёзд, отправь /paysupport.';
const UNKNOWN = 'Я отвечаю только на кнопки. Чтобы начать игру, нажми «Играть».';

const api = async (env, method, body) => {
  const r = await fetch(`${env.TG_API || 'https://api.telegram.org'}/bot${env.BOT_TOKEN}/${method}`, {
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

// ---------- Игрок: счёт подсказок ----------
// Отдельный объект на каждого игрока; запросы к нему идут по очереди, поэтому списать дважды нельзя.
export class Player {
  constructor(ctx) { this.db = ctx.storage; }
  async fetch(req) {
    const q = await req.json(), now = Date.now();
    const s = await this.db.get('s') || { free: FREE_START, next: 0, paid: 0, buys: [] };
    let res = { ok: true };
    if (q.do === 'use') {
      if (q.rid && s.rid === q.rid) res = { ok: true };                       // повтор того же запроса: уже списано
      else {
        if (q.kind === 'paid' && s.paid > 0) s.paid--;
        else if (q.kind === 'free' && s.free > 0) { if (!--s.free) s.next = now + FREE_PAUSE; }
        else if (q.kind === 'free' && s.next <= now) s.next = now + FREE_PAUSE;
        else res = { ok: false };
        if (res.ok) { s.rid = q.rid; await this.db.put('s', s); }
      }
    } else if (q.do === 'credit') {                                           // оплата; повтор того же платежа не начисляем
      if (s.buys.some(b => b.id === q.id)) res = { ok: true, repeat: true };
      else { s.paid += q.n; s.buys.push({ id: q.id, n: q.n, stars: q.stars, t: now }); await this.db.put('s', s); }
    } else if (q.do === 'refund') {
      const b = s.buys.find(b => b.id === q.id);
      if (!b) res = { ok: false };
      else if (!b.back) { b.back = true; s.paid = Math.max(0, s.paid - b.n); await this.db.put('s', s); }
    }
    return Response.json({ ...res, free: s.free, wait: s.free ? 0 : Math.max(0, s.next - now), paid: s.paid, buys: q.do === 'buys' ? s.buys : undefined });
  }
}
async function player(env, id, q) {
  const r = await env.PLAYERS.get(env.PLAYERS.idFromName(String(id))).fetch('https://player/', { method: 'POST', body: JSON.stringify(q) });
  if (!r.ok) throw new Error('player ' + r.status);
  return r.json();
}

// Подпись Telegram: доказывает, что запрос из игры прислал именно этот игрок
const hmac = async (key, msg) => {
  const enc = new TextEncoder(), raw = typeof key === 'string' ? enc.encode(key) : key;
  const k = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, enc.encode(msg)));
};
async function userFrom(env, initData) {
  const p = new URLSearchParams(String(initData || '')), hash = p.get('hash');
  if (!hash) return null;
  p.delete('hash');
  const check = [...p].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const sign = await hmac(await hmac('WebAppData', env.BOT_TOKEN), check);
  if ([...sign].map(b => b.toString(16).padStart(2, '0')).join('') !== hash) return null;
  if (Date.now() / 1000 - Number(p.get('auth_date')) > INIT_DATA_TTL) return null;
  try { return JSON.parse(p.get('user')).id || null; } catch (e) { return null; }
}

// Продажи включаются, только когда есть кому ответить на вопрос об оплате
const salesOn = (env) => !!(env.SUPPORT_URL && env.ADMIN_ID);
const packs = (env) => salesOn(env) ? PACKS : [];
async function hints(env, req) {
  let q; try { q = await req.json(); } catch (e) { return [{ error: 'bad' }, 400]; }
  const id = q && await userFrom(env, q.initData);
  if (!id) return [{ error: 'auth' }, 401];
  if (q.do === 'buy') {
    const p = packs(env).find(p => p.n === q.n);
    if (!p) return [{ error: 'pack' }, 400];
    const r = await api(env, 'createInvoiceLink', {
      title: `${p.n} ${word(p.n)}`, description: 'Подсказки для «Алхимии Вселенной». Не сгорают, действуют в обоих режимах.',
      payload: `h:${p.n}:${p.stars}:${id}`, currency: 'XTR', prices: [{ label: `${p.n} ${word(p.n)}`, amount: p.stars }],
    });
    if (!r.ok) { console.error('createInvoiceLink:', r.description); return [{ error: 'invoice' }, 502]; }
    return [{ link: r.result }, 200];
  }
  const r = await player(env, id, q.do === 'use' ? { do: 'use', kind: q.kind, rid: String(q.rid || '').slice(0, 40) } : { do: 'get' });
  return [{ ...r, packs: packs(env) }, 200];
}

// ---------- Оплата ----------
const parsePayload = (s) => { const m = /^h:(\d+):(\d+):(\d+)$/.exec(s || ''); return m && { n: +m[1], stars: +m[2], user: +m[3] }; };
async function preCheckout(env, q) {
  const p = parsePayload(q.invoice_payload);
  const ok = !!p && q.currency === 'XTR' && q.total_amount === p.stars && q.from.id === p.user && PACKS.some(x => x.n === p.n && x.stars === p.stars);
  const r = await api(env, 'answerPreCheckoutQuery', { pre_checkout_query_id: q.id, ok, ...(ok ? {} : { error_message: 'Этот счёт устарел или выписан другому игроку. Открой магазин в игре ещё раз.' }) });
  if (!r.ok) console.error('answerPreCheckoutQuery:', r.description);
}
async function paid(env, m) {
  const pay = m.successful_payment, p = parsePayload(pay.invoice_payload);
  if (!p) { console.error('оплата с неизвестным payload'); return; }
  const r = await player(env, p.user, { do: 'credit', id: pay.telegram_payment_charge_id, n: p.n, stars: pay.total_amount });
  if (r.repeat) return;
  await sendText(env, m.chat.id, `Спасибо! Начислено: ${p.n} ${word(p.n)}. Всего купленных: ${r.paid}.`, false).catch(() => {});
}
const buyLines = (buys) => buys.slice(-5).reverse().map(b => `${b.n} ${word(b.n)}, ${b.stars}⭐${b.back ? ' (возвращено)' : ''}: ${b.id}`);
async function paySupport(env, m) {
  const { buys } = await player(env, m.from.id, { do: 'buys' });
  const list = buyLines(buys);
  const text = 'Помощь с оплатой\n\n' +
    (salesOn(env) ? 'Подсказки не пришли или нужен возврат звёзд? Нажми кнопку ниже и опиши, что случилось. Сообщение увидит только поддержка.' : 'Покупки пока не включены.') +
    `\n\nТвой номер: ${m.from.id}\n` + (list.length ? 'Последние покупки:\n' + list.join('\n') : 'Покупок пока нет.');
  return api(env, 'sendMessage', { chat_id: m.chat.id, text,
    ...(salesOn(env) ? { reply_markup: { inline_keyboard: [[{ text: 'Написать в поддержку', callback_data: 'pay' }]] } } : {}) });
}
// ---------- Личная переписка об оплате ----------
// Игрок отвечает на вопрос бота — владелец получает карточку; отвечает на карточку — ответ уходит игроку.
// Игрок не видит, кто ему пишет. Историю не храним: всё нужное есть в самих сообщениях.
const ASK = 'Опиши проблему с оплатой в ответ на это сообщение.';
const ANSWER = 'Ответ поддержки:';
const CARD = /^Вопрос об оплате\nИгрок: (\d+)/;
const isAdmin = (env, m) => !!env.ADMIN_ID && String(m.from.id) === env.ADMIN_ID.trim();
async function support(env, m) {   // true — сообщение относилось к переписке
  const r = m.reply_to_message;
  if (!r || !r.from || String(r.from.id) !== env.BOT_TOKEN.split(':')[0]) return false;
  const quoted = r.text || '', say = (t) => api(env, 'sendMessage', { chat_id: m.chat.id, text: t });
  const card = isAdmin(env, m) && CARD.exec(quoted);
  if (card) {
    if (!m.text) { await say('Игроку можно отправить только текст.'); return true; }
    const s = await api(env, 'sendMessage', { chat_id: +card[1], text: `${ANSWER}\n\n${m.text.slice(0, 3500)}\n\nЧтобы написать ещё, ответь на это сообщение.` });
    await say(s.ok ? 'Отправлено игроку.' : 'Не доставлено: ' + s.description);
    return true;
  }
  if (!env.ADMIN_ID || !(quoted.startsWith(ASK) || quoted.startsWith(ANSWER))) return false;
  const { buys, paid } = await player(env, m.from.id, { do: 'buys' });
  const admin = +env.ADMIN_ID, name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ');
  const s = await api(env, 'sendMessage', { chat_id: admin, text: `Вопрос об оплате\nИгрок: ${m.from.id}\nИмя: ${name}${m.from.username ? ' @' + m.from.username : ''}\n` +
    `Купленных подсказок: ${paid}\n${buyLines(buys).join('\n') || 'Покупок нет'}\n\n${(m.text || m.caption || '(вложение ниже)').slice(0, 2500)}\n\nЧтобы ответить игроку, ответь на это сообщение.`,
    reply_markup: { inline_keyboard: refundButtons(m.from.id, buys) } });
  if (s.ok && !m.text) await api(env, 'copyMessage', { chat_id: admin, from_chat_id: m.chat.id, message_id: m.message_id });
  if (!s.ok) console.error('support:', s.description);
  await say(s.ok ? 'Передал в поддержку. Ответ придёт сюда же.' : 'Не получилось передать, попробуй чуть позже.');
  return true;
}
// ---------- Возврат, только для владельца ----------
// Кнопками под карточкой вопроса (с подтверждением) или командой /refund <номер игрока> <код платежа>.
// Покупку в кнопке обозначаем временем: код платежа не влезает в 64 байта callback_data.
const refundButtons = (user, buys) => buys.filter(b => !b.back).slice(-5).reverse()
  .map(b => [{ text: `Вернуть ${b.stars}⭐ (${b.n} ${word(b.n)})`, callback_data: `rf:${user}:${b.t}` }]);
async function doRefund(env, user, b) {
  if (b.back) return 'Этот платёж уже возвращён.';
  const r = await api(env, 'refundStarPayment', { user_id: +user, telegram_payment_charge_id: b.id });
  if (!r.ok) return 'Telegram не вернул звёзды: ' + r.description;
  await player(env, user, { do: 'refund', id: b.id });
  await api(env, 'sendMessage', { chat_id: +user, text: `Возврат: ${b.stars}⭐ вернулись на твой счёт, купленные за них подсказки списаны.` }).catch(() => {});
  return `Игроку ${user} возвращено ${b.stars}⭐, подсказки списаны.`;
}
async function refund(env, m) {
  const [, user, id] = m.text.trim().split(/\s+/);
  const say = (t) => api(env, 'sendMessage', { chat_id: m.chat.id, text: t });
  if (!/^\d+$/.test(user || '') || !id) return say('Проще всего нажать «Вернуть» под карточкой вопроса от игрока.\n\nВручную: /refund номер_игрока код_платежа');
  const { buys } = await player(env, user, { do: 'buys' }), b = buys.find(b => b.id === id);
  return say(b ? await doRefund(env, user, b) : 'У этого игрока нет такого платежа.');
}
async function refundButton(env, q) {
  const [, step, user, t] = /^(rf|rfy):(\d+):(\d+)$/.exec(q.data);
  const { buys, paid } = await player(env, user, { do: 'buys' }), b = buys.find(b => b.t === +t);
  const chat_id = q.message.chat.id;
  if (!b) return api(env, 'sendMessage', { chat_id, text: 'Платёж не найден.' });
  if (step === 'rf' && !b.back) return api(env, 'sendMessage', { chat_id,
    text: `Вернуть ${b.stars}⭐ игроку ${user}?\nКуплено за них: ${b.n} ${word(b.n)}. Сейчас у игрока осталось купленных: ${paid}.`,
    reply_markup: { inline_keyboard: [[{ text: `Да, вернуть ${b.stars}⭐`, callback_data: `rfy:${user}:${t}` }]] } });
  return api(env, 'sendMessage', { chat_id, text: await doRefund(env, user, b) });
}

async function handle(env, u) {
  if (u.pre_checkout_query) return preCheckout(env, u.pre_checkout_query);
  if (u.callback_query) {
    const q = u.callback_query;
    await api(env, 'answerCallbackQuery', { callback_query_id: q.id });   // убирает «часики» на кнопке
    if (/^rfy?:\d+:\d+$/.test(q.data) && q.message && isAdmin(env, q)) return refundButton(env, q);
    if (q.data === 'pay' && q.message) await api(env, 'sendMessage', { chat_id: q.message.chat.id, text: ASK, reply_markup: { force_reply: true } });
    if (q.data === 'help' && q.message) await sendText(env, q.message.chat.id, HELP, false);
    return;
  }
  const m = u.message;
  if (m && m.refunded_payment) {
    const p = parsePayload(m.refunded_payment.invoice_payload);
    if (p) await player(env, p.user, { do: 'refund', id: m.refunded_payment.telegram_payment_charge_id });
    return;
  }
  if (!m || !m.chat || m.chat.type !== 'private') return;   // в группах молчим
  if (await support(env, m)) return;
  const cmd = (m.text || '').split(/[\s@]/)[0];
  if (cmd === '/start') return welcome(env, m.chat.id);
  if (cmd === '/help') return sendText(env, m.chat.id, HELP, false);
  if (cmd === '/terms') return sendText(env, m.chat.id, TERMS, false);
  if (cmd === '/paysupport' || (cmd === '/refund' && !isAdmin(env, m))) return paySupport(env, m);
  if (cmd === '/refund' && isAdmin(env, m)) return refund(env, m);
  if (m.text) return sendText(env, m.chat.id, UNKNOWN, true);
}

async function setup(env, origin) {
  const me = await api(env, 'getMe');
  if (!me.ok) return ['Telegram не принял токен. Проверь секрет BOT_TOKEN: без пробелов и целиком.', 500];
  const steps = [
    ['вебхук', await api(env, 'setWebhook', {
      url: origin + '/webhook', secret_token: await webhookSecret(env), allowed_updates: ['message', 'callback_query', 'pre_checkout_query'],
    })],
    ['команды', await api(env, 'setMyCommands', {
      commands: [{ command: 'start', description: 'Начать' }, { command: 'help', description: 'Как играть' },
        { command: 'paysupport', description: 'Помощь с оплатой и возврат' }, { command: 'terms', description: 'Условия покупки' }],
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
      if (u.message && u.message.successful_payment) {   // не записали оплату — пусть Telegram пришлёт её ещё раз
        try { await paid(env, u.message); return text('ok'); }
        catch (e) { console.error('paid:', e.message); return text('Ошибка', 500); }
      }
      // отвечаем сразу, иначе Telegram будет присылать то же сообщение повторно
      ctx.waitUntil(handle(env, u).catch(e => console.error('handle:', e.name)));
      return text('ok');
    }
    if (url.pathname === '/hints') {
      const cors = { 'access-control-allow-origin': new URL(env.GAME_URL).origin, 'access-control-allow-headers': 'content-type', 'cache-control': 'no-store' };
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
      if (req.method !== 'POST') return text('Только POST', 405);
      let r; try { r = await hints(env, req); } catch (e) { console.error('hints:', e.message); r = [{ error: 'server' }, 500]; }
      return Response.json(r[0], { status: r[1], headers: cors });
    }
    return text('Бот «Алхимия Вселенной» работает.');
  },
};
