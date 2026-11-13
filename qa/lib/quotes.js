'use strict';
/*
 * 質疑メモの直接引用を、引用元の資料（qa/sources/ に保存した原文）と照合する。
 *
 * メモでは、直接引用を 「原文」〔出典ID〕 と書く（〔 〕の中は qa/sources/index.json の id）。
 * 照合は、Unicode を NFC にそろえ、空白・改行を除いて、原文の部分文字列かどうかで見る。
 * 「……」で省略した引用は、省略の前後の断片が原文にこの順で現れるかを見る。
 */

const QUOTE_RE = /「((?:[^「」]|「[^「」]*」)+)」〔([A-Za-z0-9_.-]+)〕/g;

function normalize(s) {
  return String(s).normalize('NFC').replace(/[\s　]+/g, '');
}

function extractQuotes(text) {
  const out = [];
  for (const m of text.matchAll(QUOTE_RE)) out.push({ quote: m[1], sourceId: m[2], index: m.index });
  return out;
}

/** 断片が原文に順に現れるか。現れなければ、見つからなかった最初の断片を返す */
function findInSource(quote, sourceText) {
  const src = normalize(sourceText);
  const parts = quote.split(/……|…/).map(normalize).filter(Boolean);
  let from = 0;
  for (const p of parts) {
    const at = src.indexOf(p, from);
    if (at < 0) return { ok: false, missing: p };
    from = at + p.length;
  }
  return { ok: true };
}

module.exports = { QUOTE_RE, normalize, extractQuotes, findInSource };
