// Сжатая запись прогресса одного режима для облака Telegram (лимит 4096 символов на ключ).
// Вид строки: '1' (версия) + открытые элементы + '.' + найденные рецепты.
//   элементы — по биту на элемент (номер в ELEMENTS), 6 бит на символ;
//   рецепты  — по 3 символа на пару: номер пары b*(b+1)/2+a, где a <= b — номера элементов.
// Номера не меняются, пока ELEMENTS только дополняется в конец.
const SaveCodec = (() => {
  const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const LIMIT = 4096;
  const MAX_ELEMENTS = 723;   // при большем числе номер пары не влезает в 3 символа
  function encode(ids, pairs, elements) {
    const index = {}; elements.forEach((e, i) => index[e[0]] = i);
    const bits = [];
    for (const id of ids) if (id in index) bits[index[id] / 6 | 0] |= 1 << index[id] % 6;
    let out = '1';
    for (let i = 0; i < bits.length; i++) out += ABC[bits[i] | 0];
    out += '.';
    for (const k of pairs) {
      const [a, b] = k.split('+').map(x => index[x]).sort((x, y) => x - y);
      if (a === undefined || b === undefined) continue;
      const n = b * (b + 1) / 2 + a;
      out += ABC[n >> 12] + ABC[n >> 6 & 63] + ABC[n & 63];
    }
    return out;
  }
  // -> { ids: [...], pairs: [[id, id], ...] } или null, если строка не наша
  function decode(str, elements) {
    const m = /^1([\w-]*)\.([\w-]*)$/.exec(str || '');
    if (!m) return null;
    const ids = [], pairs = [];
    [...m[1]].forEach((c, i) => {
      for (let j = 0; j < 6; j++) if (ABC.indexOf(c) >> j & 1 && elements[i * 6 + j]) ids.push(elements[i * 6 + j][0]);
    });
    for (const c of m[2].match(/.{3}/g) || []) {
      const n = ABC.indexOf(c[0]) << 12 | ABC.indexOf(c[1]) << 6 | ABC.indexOf(c[2]);
      const b = Math.floor((Math.sqrt(8 * n + 1) - 1) / 2), a = n - b * (b + 1) / 2;
      if (elements[a] && elements[b]) pairs.push([elements[a][0], elements[b][0]]);
    }
    return { ids, pairs };
  }
  return { encode, decode, LIMIT, MAX_ELEMENTS };
})();
if (typeof module !== 'undefined') module.exports = SaveCodec;
