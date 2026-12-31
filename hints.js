// Счёт подсказок на сервере бота (папка bot). Пока HINT_API пустой или сервер не отвечает,
// игра работает по-старому: одна бесплатная подсказка раз в HINT_COOLDOWN.
const HINT_API = 'https://alchemy-bot.alchemia-universum.workers.dev/hints';   // адрес Worker + '/hints'
const HintServer = (() => {
  const wa = window.Telegram && window.Telegram.WebApp;
  let state = null, pending = null;   // pending — номер незавершённого списания: повтор не спишет вторую
  async function call(q) {
    const c = new AbortController(), t = setTimeout(() => c.abort(), 8000);
    try {
      const r = await fetch(HINT_API, { method: 'POST', body: JSON.stringify({ ...q, initData: wa.initData }), signal: c.signal });
      if (!r.ok) throw new Error('hints ' + r.status);
      return await r.json();
    } finally { clearTimeout(t); }
  }
  const keep = (r) => { state = { free: r.free, next: Date.now() + r.wait, paid: r.paid, packs: r.packs || [] }; return r; };
  return {
    get state() { return state; },
    enabled: !!(HINT_API && wa && wa.initData),
    async refresh() { try { keep(await call({ do: 'get' })); return true; } catch (e) { state = null; return false; } },
    // true — списано, false — нечего списывать, null — сервер не ответил
    async use(kind) {
      if (!pending || pending.kind !== kind) pending = { kind, rid: Date.now().toString(36) + Math.random().toString(36).slice(2, 10) };
      for (let i = 0; i < 2; i++) try { const r = keep(await call({ do: 'use', kind, rid: pending.rid })); pending = null; return r.ok; } catch (e) {}
      return null;
    },
    async invoice(n) { try { return (await call({ do: 'buy', n })).link || null; } catch (e) { return null; } },
  };
})();
