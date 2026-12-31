// Проверка бота без настоящего Telegram: node bot/test.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const src = readFileSync(new URL('./worker.js', import.meta.url));
const { default: worker } = await import('data:text/javascript;base64,' + src.toString('base64'));

let calls = [], fail = {};
globalThis.fetch = async (url, o) => {
  const method = url.split('/').pop(); calls.push([method, JSON.parse(o.body)]);
  return Response.json(fail[method] ? { ok: false, description: 'ошибка' } : { ok: true, result: { username: 'testbot' } });
};
const env = { BOT_TOKEN: '1:TEST', GAME_URL: 'https://game.example/', SUPPORT_URL: '', CHAT_URL: '' };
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
console.log('OK');
