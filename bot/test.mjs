// Проверка бота без настоящего Telegram: node bot/test.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const src = readFileSync(new URL('./worker.js', import.meta.url));
const { default: worker, Player } = await import('data:text/javascript;base64,' + src.toString('base64'));

let calls = [], fail = {};
globalThis.fetch = async (url, o) => {
  const method = url.split('/').pop(); calls.push([method, JSON.parse(o.body)]);
  return Response.json(fail[method] ? { ok: false, description: 'ошибка' } : { ok: true, result: { username: 'testbot' } });
};
// хранилище игроков в памяти вместо Durable Objects
const players = new Map();
const PLAYERS = { idFromName: (n) => n, get(id) {
  if (!players.has(id)) { const m = new Map(); players.set(id, new Player({ storage: { get: async k => structuredClone(m.get(k)), put: async (k, v) => void m.set(k, structuredClone(v)) } })); }
  return { fetch: (u, o) => players.get(id).fetch(new Request(u, o)) };
} };
const env = { PLAYERS, BOT_TOKEN: '1:TEST', GAME_URL: 'https://game.example/', SUPPORT_URL: '', CHAT_URL: '' };
async function run(path, { body, secret, e = env } = {}) {
  calls = []; const wait = [];
  const res = await worker.fetch(new Request('https://bot.example' + path, body === undefined ? {} :
    { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body), headers: secret ? { 'x-telegram-bot-api-secret-token': secret } : {} }),
    e, { waitUntil: p => wait.push(p) });
  await Promise.all(wait);
  return { status: res.status, text: await res.text() };
}
const msg = (text, type = 'private') => ({ message: { text, chat: { id: 7, type } } });
const methods = () => calls.map(c => c[0]).join();
const buttons = () => calls.at(-1)[1].reply_markup.inline_keyboard.flat().map(b => b.text).join();

let r = await run('/setup', { e: { ...env, BOT_TOKEN: '' } });
assert.equal(r.status, 500); assert.equal(calls.length, 0);
r = await run('/setup');
assert.match(r.text, /Готово.*@testbot/); assert.equal(methods(), 'getMe,setWebhook,setMyCommands');
assert.equal(calls[1][1].url, 'https://bot.example/webhook');
const secret = calls[1][1].secret_token; assert.match(secret, /^[\w-]{1,256}$/);
fail = { getMe: 1 }; r = await run('/setup'); assert.equal(r.status, 500); assert.equal(methods(), 'getMe'); fail = {};

assert.equal((await run('/webhook', { body: msg('/start') })).status, 403); assert.equal(calls.length, 0);
assert.equal((await run('/webhook', { body: msg('/start'), secret: 'x' })).status, 403);
assert.equal((await run('/webhook', { body: '{', secret })).status, 400);

for (const t of ['/start', '/start ref1', '/start@testbot']) {
  assert.equal((await run('/webhook', { body: msg(t), secret })).status, 200);
  assert.equal(methods(), 'sendPhoto'); assert.equal(buttons(), '▶️ Играть,Как играть');
}
assert.ok(calls[0][1].caption.length <= 1024);
await run('/webhook', { body: msg('/start'), secret, e: { ...env, SUPPORT_URL: 'https://t.me/a', CHAT_URL: 'https://t.me/b' } });
assert.equal(buttons(), '▶️ Играть,Как играть,Поддержка,Чат игроков');
fail = { sendPhoto: 1 }; await run('/webhook', { body: msg('/start'), secret }); assert.equal(methods(), 'sendPhoto,sendMessage'); fail = {};
await run('/webhook', { body: { callback_query: { id: 'q', data: 'help', message: { chat: { id: 7 } } } }, secret });
assert.equal(methods(), 'answerCallbackQuery,sendMessage'); assert.equal(buttons(), '▶️ Играть');
await run('/webhook', { body: msg('/help'), secret }); assert.equal(methods(), 'sendMessage');
await run('/webhook', { body: msg('привет'), secret }); assert.equal(methods(), 'sendMessage');
await run('/webhook', { body: msg('/start', 'group'), secret }); assert.equal(calls.length, 0);
await run('/webhook', { body: { edited_message: {} }, secret }); assert.equal(calls.length, 0);

// ---------- подсказки ----------
import { createHmac } from 'node:crypto';
const sign = (id, age = 0, token = env.BOT_TOKEN) => {
  const p = { auth_date: String(Math.floor(Date.now() / 1000) - age), query_id: 'q', user: JSON.stringify({ id, first_name: 'Имя & Ко' }) };
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = createHmac('sha256', key).update(Object.keys(p).sort().map(k => `${k}=${p[k]}`).join('\n')).digest('hex');
  return new URLSearchParams({ ...p, hash }).toString();
};
const shop = { ...env, SUPPORT_URL: 'https://t.me/a', ADMIN_ID: '99' };
const hints = async (id, q, e = shop, initData = sign(id)) => { const r = await run('/hints', { body: { ...q, initData }, e }); return { status: r.status, ...JSON.parse(r.text) }; };
const realNow = Date.now; let shift = 0; Date.now = () => realNow() + shift;

assert.equal((await hints(5, {}, shop, 'user=1&hash=00')).status, 401);
assert.equal((await hints(5, {}, shop, sign(5, 0, '2:OTHER'))).status, 401);
assert.equal((await hints(5, {}, shop, sign(5, 25 * 3600))).status, 401);
assert.equal((await hints(5, {}, shop, sign(5).replace('%22id%22%3A5', '%22id%22%3A6'))).status, 401);
let h = await hints(5, { do: 'get' }); assert.deepEqual([h.free, h.wait, h.paid, h.packs.length], [5, 0, 0, 3]);
assert.equal((await hints(5, { do: 'get' }, { ...shop, ADMIN_ID: undefined })).packs.length, 0);
assert.equal((await hints(5, { do: 'get' }, env)).packs.length, 0);                    // без поддержки не продаём
assert.equal((await hints(5, { do: 'buy', n: 10 }, env)).status, 400);
h = await hints(5, { do: 'use', kind: 'free', rid: 'a' }); assert.equal(h.free, 4);
h = await hints(5, { do: 'use', kind: 'free', rid: 'a' }); assert.equal(h.free, 4);     // повтор запроса не списывает
for (const rid of 'bcde') h = await hints(5, { do: 'use', kind: 'free', rid });
assert.equal(h.free, 0); assert.ok(h.ok && h.wait > 359e3 && h.wait <= 360e3);
assert.equal((await hints(5, { do: 'use', kind: 'free', rid: 'f' })).ok, false);
assert.equal((await hints(5, { do: 'use', kind: 'paid', rid: 'g' })).ok, false);
shift = 361e3; assert.equal((await hints(5, { do: 'use', kind: 'free', rid: 'h' })).ok, true);
assert.equal((await hints(5, { do: 'use', kind: 'free', rid: 'i' })).ok, false);
assert.equal((await hints(5, { do: 'credit', n: 100, id: 'x' })).paid, 0);              // начислить себе из игры нельзя

assert.equal((await hints(5, { do: 'buy', n: 7 })).status, 400);
await hints(5, { do: 'buy', n: 10 }); let inv = calls.at(-1)[1];
assert.deepEqual([inv.currency, inv.prices[0].amount, inv.payload], ['XTR', 15, 'h:10:15:5']);
const pre = async (q) => { await run('/webhook', { body: { pre_checkout_query: { id: 'p', from: { id: 5 }, currency: 'XTR', total_amount: 15, invoice_payload: 'h:10:15:5', ...q } }, secret, e: shop }); return calls[0][1].ok; };
assert.equal(await pre({}), true); assert.equal(await pre({ from: { id: 6 } }), false);
assert.equal(await pre({ total_amount: 1 }), false); assert.equal(await pre({ invoice_payload: 'h:30:15:5' }), false);
const pay = { message: { chat: { id: 5, type: 'private' }, from: { id: 5 }, successful_payment: { currency: 'XTR', total_amount: 15, invoice_payload: 'h:10:15:5', telegram_payment_charge_id: 'ch1' } } };
assert.equal((await run('/webhook', { body: pay, secret, e: shop })).status, 200); assert.match(calls[0][1].text, /Начислено: 10 подсказок/);
await run('/webhook', { body: pay, secret, e: shop }); assert.equal(calls.length, 0);
assert.equal((await hints(5, { do: 'get' })).paid, 10);                                // повтор уведомления не удваивает
assert.equal((await run('/webhook', { body: pay, secret, e: { ...shop, PLAYERS: { idFromName: () => 1, get: () => ({ fetch: async () => { throw new Error('сбой'); } }) } } })).status, 500);
assert.equal((await hints(5, { do: 'use', kind: 'paid', rid: 'j' })).paid, 9);
const from = (id, text) => ({ message: { text, from: { id }, chat: { id, type: 'private' } } });
await run('/webhook', { body: from(5, '/paysupport'), secret, e: shop }); assert.match(calls[0][1].text, /ch1/);
await run('/webhook', { body: from(5, '/terms'), secret, e: shop }); assert.match(calls[0][1].text, /Условия/);
await run('/webhook', { body: from(5, '/refund 5 ch1'), secret, e: shop }); assert.ok(!methods().includes('refund'));
await run('/webhook', { body: from(99, '/refund 5 нет'), secret, e: shop }); assert.ok(!methods().includes('refund'));
await run('/webhook', { body: from(99, '/refund 5 ch1'), secret, e: shop }); assert.equal(methods(), 'refundStarPayment,sendMessage,sendMessage');
assert.equal((await hints(5, { do: 'get' })).paid, 0);
await run('/webhook', { body: { message: { chat: { id: 5, type: 'private' }, refunded_payment: { invoice_payload: 'h:10:15:5', telegram_payment_charge_id: 'ch1' } } }, secret, e: shop });
assert.equal((await hints(5, { do: 'get' })).paid, 0);

// ---------- переписка об оплате ----------
const bot = { id: 1, is_bot: true };
const reply = (id, quoted, m = { text: 'Не пришли <подсказки>' }, who = bot) => ({ message: { ...m, message_id: 3, from: { id, first_name: 'Аня' }, chat: { id, type: 'private' }, reply_to_message: { from: who, text: quoted } } });
const send = (body, e = shop) => run('/webhook', { body, secret, e });
await send({ callback_query: { id: 'q', data: 'pay', message: { chat: { id: 5 } } } }); const ask = calls[1][1];
assert.equal(ask.reply_markup.force_reply, true);
await send(reply(5, ask.text)); const card = calls[0][1];
assert.equal(card.chat_id, 99); assert.match(card.text, /Игрок: 5\n[^]*ch1[^]*Не пришли <подсказки>/); assert.equal(card.parse_mode, undefined); assert.equal(calls[1][1].chat_id, 5);
await send(reply(5, ask.text, { photo: [], caption: 'вот' })); assert.equal(methods(), 'sendMessage,copyMessage,sendMessage');
await send(reply(99, card.text, { text: 'Сейчас верну' })); const ans = calls[0][1];
assert.equal(ans.chat_id, 5); assert.match(ans.text, /Сейчас верну/); assert.ok(!ans.text.includes('99'));
await send(reply(5, ans.text)); assert.equal(calls[0][1].chat_id, 99);
await send(reply(6, card.text)); assert.ok(calls.every(c => c[1].chat_id === 6));          // чужой не может писать от имени поддержки
await send(reply(5, ask.text, undefined, { id: 5 })); assert.ok(calls.every(c => c[1].chat_id === 5));

// ---------- возврат кнопкой ----------
const press = (id, data) => send({ callback_query: { id: 'q', data, from: { id }, message: { chat: { id } } } });
await send({ message: { ...pay.message, successful_payment: { ...pay.message.successful_payment, telegram_payment_charge_id: 'ch2' } } });
await send(reply(5, ask.text)); const rows = calls[0][1].reply_markup.inline_keyboard;
assert.equal(rows.length, 1); assert.equal(rows[0][0].text, 'Вернуть 15⭐ (10 подсказок)');       // возвращённый ch1 не предлагаем
const rf = rows[0][0].callback_data; assert.ok(rf.length <= 64);
await press(5, rf); assert.equal(methods(), 'answerCallbackQuery');                              // игрок себе вернуть не может
await press(5, rf.replace('rf', 'rfy')); assert.equal(methods(), 'answerCallbackQuery');
await press(99, rf); assert.ok(!methods().includes('refund')); const yes = calls[1][1].reply_markup.inline_keyboard[0][0].callback_data;
fail = { refundStarPayment: 1 }; await press(99, yes); assert.equal((await hints(5, { do: 'get' })).paid, 10); fail = {};
await press(99, yes); assert.equal(methods(), 'answerCallbackQuery,refundStarPayment,sendMessage,sendMessage'); assert.equal(calls[1][1].telegram_payment_charge_id, 'ch2');
assert.equal((await hints(5, { do: 'get' })).paid, 0);
await press(99, yes); assert.ok(!methods().includes('refund'));                                  // второй раз не возвращаем
await send(from(5, '/refund')); assert.match(calls[0][1].text, /Помощь с оплатой/);
console.log('OK');
