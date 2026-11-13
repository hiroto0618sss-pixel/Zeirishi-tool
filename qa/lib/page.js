'use strict';
/*
 * 国税庁（通達・タックスアンサー・質疑応答事例・文書回答）と国税不服審判所（公表裁決事例）の
 * ページから本文だけを取り出す。
 *
 * 取りに行ってよいのは ALLOWED_HOSTS の公式サイトだけ。本文の範囲は、サイトごとに決まっている
 * 要素の id で切り出す（国税庁 = bodyArea、国税不服審判所 = main）。どちらも Shift_JIS のページが
 * あるので、meta の charset で文字コードを判定する。
 */

const ALLOWED_HOSTS = {
  'www.nta.go.jp': { bodyId: 'bodyArea', publisher: '国税庁' },
  'www.kfs.go.jp': { bodyId: 'main', publisher: '国税不服審判所' },
};

function detectCharset(bytes, contentType = '') {
  const fromHeader = /charset=([\w-]+)/i.exec(contentType);
  if (fromHeader) return normalizeCharset(fromHeader[1]);
  const head = Buffer.from(bytes.slice(0, 2048)).toString('latin1');
  const m = /charset=["']?([\w-]+)/i.exec(head);
  return normalizeCharset(m ? m[1] : 'utf-8');
}

function normalizeCharset(c) {
  const s = c.toLowerCase();
  return /shift[_-]?jis|sjis|x-sjis/.test(s) ? 'shift_jis' : s;
}

function decode(bytes, contentType) {
  return new TextDecoder(detectCharset(bytes, contentType)).decode(bytes);
}

/** id="…" の要素の中身（入れ子の同名タグを数えて閉じ位置を決める） */
function sliceById(html, id) {
  const open = new RegExp(`<(\\w+)[^>]*\\bid=["']${id}["'][^>]*>`, 'i').exec(html);
  if (!open) return null;
  const tag = open[1].toLowerCase();
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = open.index + open[0].length;
  let depth = 1;
  let m;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(open.index + open[0].length, m.index);
  }
  return html.slice(open.index + open[0].length);
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|dt|dd|table|ul|ol)>/gi, '\n')
    .replace(/<(h[1-6])[^>]*>/gi, '\n## ')
    .replace(/<(td|th)[^>]*>/gi, '｜')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#\d+|#x[0-9a-f]+|\w+);/gi, (all, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENTITIES[e.toLowerCase()] ?? all;
    })
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter((l, i, a) => l || (a[i - 1] && a[i - 1].trim()))
    .join('\n')
    .trim();
}

function extractMain(html, host) {
  const conf = ALLOWED_HOSTS[host];
  if (!conf) throw new Error(`取得してよいサイトではありません: ${host}`);
  const body = sliceById(html, conf.bodyId);
  if (body == null) throw new Error(`本文の範囲（id="${conf.bodyId}"）が見つかりません。ページの作りが変わった可能性があります`);
  const title = (/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1];
  return { title: title ? htmlToText(title) : '', text: htmlToText(body), publisher: conf.publisher };
}

async function fetchPage(url) {
  const u = new URL(url);
  if (u.protocol !== 'https:' || !ALLOWED_HOSTS[u.host]) throw new Error(`取得してよいサイトではありません: ${u.host}（${Object.keys(ALLOWED_HOSTS).join('・')} のみ）`);
  const res = await fetch(u);
  if (!res.ok) throw new Error(`取得に失敗しました: ${res.status} ${url}`);
  const raw = Buffer.from(await res.arrayBuffer());
  const html = decode(raw, res.headers.get('content-type') || '');
  return { raw, ...extractMain(html, u.host) };
}

module.exports = { ALLOWED_HOSTS, detectCharset, decode, sliceById, htmlToText, extractMain, fetchPage };
