'use strict';
/*
 * e-Gov 法令API（v2）から、指定した日（基準日）に効力のある版の条文を取り出す。
 *
 *   https://laws.e-gov.go.jp/api/2/laws?law_title=…            法令の検索（law_id を得る）
 *   https://laws.e-gov.go.jp/api/2/law_data/{law_id}?asof=…    基準日の版の全文（JSON）
 *
 * ネットワークに触れるのは searchLaw と fetchLawAsOf だけ。条文の切り出し（extractArticle）は
 * 取得済みの JSON を受け取る純粋関数なので、テストではダミーの JSON で確かめる。
 */

const API = 'https://laws.e-gov.go.jp/api/2';

const KANJI_DIGITS = { '〇': 0, '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

/** 「75の2」「七十五条の二」「75_2」→ e-Gov の Num 属性の形 "75_2" */
function toArticleNum(input) {
  let s = String(input).trim().replace(/^第/, '').replace(/条/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  s = s.replace(/[一二三四五六七八九〇十百千]+/g, (k) => String(kanjiToNumber(k)));
  return s.split(/の|_/).map((p) => p.trim()).filter(Boolean).join('_');
}

function kanjiToNumber(k) {
  let total = 0;
  let current = 0;
  for (const ch of k) {
    if (ch in KANJI_DIGITS) current = KANJI_DIGITS[ch];
    else {
      const unit = { '十': 10, '百': 100, '千': 1000 }[ch];
      total += (current || 1) * unit;
      current = 0;
    }
  }
  return total + current;
}

function textOf(node) {
  if (typeof node === 'string') return node;
  if (!node || !Array.isArray(node.children)) return '';
  return node.children.map(textOf).join('');
}

function findAll(node, pred, out = [], stopAt = null) {
  if (!node || typeof node !== 'object') return out;
  if (stopAt && stopAt(node)) return out;
  if (pred(node)) out.push(node);
  for (const c of node.children || []) findAll(c, pred, out, stopAt);
  return out;
}

/**
 * 本則（MainProvision）から条を探し、項・号の構造を保ったテキストの行にする。
 * 附則（SupplProvision）は対象にしない（同じ条番号が附則にもあるため）。
 * @returns {{caption:string,title:string,lines:string[]}|null}
 */
function extractArticle(lawFullText, articleInput, { paragraph = null } = {}) {
  const num = toArticleNum(articleInput);
  const main = findAll(lawFullText, (n) => n.tag === 'MainProvision')[0];
  if (!main) throw new Error('本則（MainProvision）が見つかりません');
  const art = findAll(main, (n) => n.tag === 'Article' && n.attr && n.attr.Num === num)[0];
  if (!art) return null;
  const caption = textOf((art.children || []).find((c) => c.tag === 'ArticleCaption'));
  const title = textOf((art.children || []).find((c) => c.tag === 'ArticleTitle'));
  const lines = [];
  for (const p of (art.children || []).filter((c) => c.tag === 'Paragraph')) {
    const pn = p.attr && p.attr.Num;
    if (paragraph && String(paragraph) !== String(pn)) continue;
    const sentence = textOf((p.children || []).find((c) => c.tag === 'ParagraphSentence'));
    lines.push(`${pn === '1' && !paragraph ? '' : `${pn}　`}${sentence}`.trim());
    for (const item of (p.children || []).filter((c) => c.tag === 'Item')) {
      const it = textOf((item.children || []).find((c) => c.tag === 'ItemTitle'));
      const sentence = (item.children || []).find((c) => c.tag === 'ItemSentence');
      const columns = (sentence && sentence.children || []).filter((c) => c.tag === 'Column');
      const body = columns.length ? columns.map(textOf).join('　') : textOf(sentence);
      lines.push(`　${it}　${body}`);
      for (const sub of (item.children || []).filter((c) => /^Subitem1$/.test(c.tag))) {
        lines.push(`　　${textOf((sub.children || []).find((c) => c.tag === 'Subitem1Title'))}　${textOf((sub.children || []).find((c) => c.tag === 'Subitem1Sentence'))}`);
      }
    }
  }
  return { caption, title, lines };
}

async function searchLaw(title) {
  const u = new URL(`${API}/laws`);
  u.searchParams.set('law_title', title);
  u.searchParams.set('limit', '10');
  const res = await fetch(u);
  if (!res.ok) throw new Error(`法令の検索に失敗しました: ${res.status}`);
  const d = await res.json();
  return (d.laws || []).map((l) => ({ lawId: l.law_info.law_id, lawNum: l.law_info.law_num, title: l.revision_info.law_title }));
}

/** 基準日（YYYY-MM-DD）に効力のある版の全文を取る */
async function fetchLawAsOf(lawId, asof) {
  const u = new URL(`${API}/law_data/${encodeURIComponent(lawId)}`);
  u.searchParams.set('asof', asof);
  u.searchParams.set('response_format', 'json');
  u.searchParams.set('law_full_text_format', 'json');
  const res = await fetch(u);
  if (!res.ok) throw new Error(`法令の取得に失敗しました: ${res.status} ${u}`);
  const raw = Buffer.from(await res.arrayBuffer());
  return { url: u.toString(), raw, data: JSON.parse(raw.toString('utf8')) };
}

module.exports = { toArticleNum, kanjiToNumber, extractArticle, searchLaw, fetchLawAsOf, textOf };
