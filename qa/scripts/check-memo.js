'use strict';
/*
 * 質疑メモの点検。
 *
 *   node qa/scripts/check-memo.js qa/private/20261113_交際費の範囲.md [ほかのメモ…]
 *
 * エラー（終了コード1）：
 *   - 必要な見出し（1〜6）・基準日がない
 *   - 〔出典ID〕が台帳にない、資料のファイルがない
 *   - 直接引用が資料の原文に見当たらない
 * 警告（人が確かめる）：
 *   - 条文の資料の基準日がメモの基準日と違う（別の版を引いている可能性）
 *   - 顧問先を特定できそうな記載（番号・連絡先・住所・社名・人名らしいもの）
 */
const fs = require('node:fs');
const reg = require('../lib/registry');
const { extractQuotes, findInSource, QUOTE_RE } = require('../lib/quotes');
const { scan } = require('../lib/anonymity');

const HEADINGS = ['## 1 質問', '## 2 論点', '## 3 根拠', '## 4 当てはめ', '## 5 結論と留保', '## 6 確認の記録'];

function checkMemo(text) {
  const errors = [];
  const warnings = [];
  for (const h of HEADINGS) if (!text.includes(h)) errors.push(`見出し「${h.slice(3)}」がない`);
  const asofM = /^- 基準日：(\d{4}-\d{2}-\d{2})/m.exec(text);
  if (!asofM) errors.push('基準日（YYYY-MM-DD）がない');
  const asof = asofM ? asofM[1] : null;

  const cache = new Map();
  const sourceOf = (id) => {
    if (!cache.has(id)) {
      const e = reg.get(id);
      let body = null;
      if (e) { try { body = reg.readSourceText(e); } catch { body = null; } }
      cache.set(id, { e, body });
    }
    return cache.get(id);
  };

  const quotes = extractQuotes(text);
  let ok = 0;
  for (const q of quotes) {
    const { e, body } = sourceOf(q.sourceId);
    if (!e) { errors.push(`〔${q.sourceId}〕が台帳にない：「${q.quote.slice(0, 30)}…」`); continue; }
    if (body == null) { errors.push(`〔${q.sourceId}〕の資料ファイル（qa/sources/${e.file}）がない`); continue; }
    const r = findInSource(q.quote, body.split('\n---\n').slice(1).join('\n---\n') || body);
    if (!r.ok) errors.push(`〔${q.sourceId}〕の原文に見当たらない：「${r.missing.slice(0, 40)}」`);
    else ok++;
    if (e.kind === 'law' && asof && e.asof !== asof) {
      warnings.push(`〔${q.sourceId}〕は ${e.asof} 時点の版（メモの基準日は ${asof}）。その間に改正がないか確かめる`);
    }
  }
  // 引用を伴わない〔出典ID〕も台帳にあるか
  const quoted = new Set(quotes.map((q) => q.sourceId));
  for (const m of text.replace(QUOTE_RE, '').matchAll(/〔([A-Za-z0-9_.-]+)〕/g)) {
    if (!quoted.has(m[1]) && !sourceOf(m[1]).e) errors.push(`〔${m[1]}〕が台帳にない`);
  }
  // 匿名化の点検（引用した原文は除いて見る）
  for (const f of scan(text.replace(QUOTE_RE, '「（引用）」'))) {
    warnings.push(`${f.line}行目：${f.rule}らしい記載「${f.match}」。顧問先を特定できないか確かめる`);
  }
  return { errors, warnings, quotes: quotes.length, ok, asof };
}

function main() {
  const files = process.argv.slice(2);
  if (!files.length) { console.error('使い方: node qa/scripts/check-memo.js メモ.md [...]'); process.exit(2); }
  let failed = false;
  for (const f of files) {
    const r = checkMemo(fs.readFileSync(f, 'utf8'));
    console.log(`== ${f}（基準日 ${r.asof || '—'}）：直接引用 ${r.quotes}件、原文と一致 ${r.ok}件`);
    for (const e of r.errors) console.log(`  ✗ ${e}`);
    for (const w of r.warnings) console.log(`  △ ${w}`);
    if (!r.errors.length && !r.warnings.length) console.log('  問題なし');
    if (r.errors.length) failed = true;
  }
  process.exit(failed ? 1 : 0);
}

if (require.main === module) main();
module.exports = { checkMemo, HEADINGS };
