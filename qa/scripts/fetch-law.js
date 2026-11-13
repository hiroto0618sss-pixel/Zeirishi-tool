'use strict';
/*
 * e-Gov 法令API から、基準日に効力のある版の条文を取って qa/sources/ に保存し、台帳に登録する。
 *
 *   node qa/scripts/fetch-law.js --law 法人税法 --article 74 --asof 2026-05-31 --id HOJIN-74
 *   node qa/scripts/fetch-law.js --law 法人税法 --article 75の2 --paragraph 1 --asof 2026-05-31 --id HOJIN-75-2-1
 *
 * --asof は「その取引・申告の時点」。その日に施行されている版を取る（改正前後で結論が変わるため）。
 */
const fs = require('node:fs');
const path = require('node:path');
const egov = require('../lib/egov');
const reg = require('../lib/registry');

async function main() {
  const a = reg.parseArgs(process.argv.slice(2));
  if (!a.law || !a.article || !a.asof || !a.id) {
    console.error('使い方: --law 法令名 --article 条番号（例 75の2） --asof YYYY-MM-DD --id 出典ID [--paragraph 項]');
    process.exit(2);
  }
  reg.checkId(a.id);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(a.asof)) throw new Error('--asof は YYYY-MM-DD で指定してください');

  const hits = await egov.searchLaw(a.law);
  const exact = hits.filter((h) => h.title === a.law);
  if (exact.length !== 1) {
    console.error(`法令名が一つに決まりません（完全一致 ${exact.length}件）。候補:`);
    for (const h of hits) console.error(`  ${h.title}（${h.lawNum}、${h.lawId}）`);
    process.exit(1);
  }
  const law = exact[0];
  const { url, raw, data } = await egov.fetchLawAsOf(law.lawId, a.asof);
  const rev = data.revision_info || {};
  const art = egov.extractArticle(data.law_full_text, a.article, { paragraph: a.paragraph || null });
  if (!art) throw new Error(`${law.title}に第${a.article}条が見つかりません（本則のみ探します）`);
  if (!art.lines.length) throw new Error(`第${a.article}条に第${a.paragraph}項が見つかりません`);

  const label = `${law.title}${art.title}${a.paragraph ? `第${a.paragraph}項` : ''}`;
  const retrieved = reg.nowJst();
  const sha = reg.sha256(raw);
  const md = [
    `# ${label}${art.caption}`,
    '',
    `- 種類：法令（e-Gov 法令API v2）`,
    `- 法令：${law.title}（${law.lawNum}、法令ID ${law.lawId}）`,
    `- 基準日：${a.asof}（この日に効力のある版を取得）`,
    `- 版：改正履歴ID ${rev.law_revision_id || '不明'}／この版の施行日 ${rev.amendment_enforcement_date || '不明'}／改正法令 ${rev.amendment_law_title || '—'}`,
    `- 取得元：${url}`,
    `- 取得日時：${retrieved}`,
    `- 取得した全文（JSON）の SHA-256：${sha}`,
    `- 作成方法：本則から当該の条${a.paragraph ? '・項' : ''}を機械で取り出した（項・号の区切りだけを付け、文字は変えていない）`,
    '',
    '---',
    '',
    ...art.lines,
    '',
  ].join('\n');
  const file = `${a.id}.md`;
  fs.writeFileSync(path.join(reg.SOURCES_DIR, file), md);
  reg.upsert({
    id: a.id, kind: 'law', file, title: label + art.caption, law_id: law.lawId, law_title: law.title,
    article: egov.toArticleNum(a.article), paragraph: a.paragraph || null, asof: a.asof,
    law_revision_id: rev.law_revision_id || null, enforcement_date: rev.amendment_enforcement_date || null,
    url, retrieved_at: retrieved, sha256: sha,
  });
  console.log(`→ qa/sources/${file}（${label}${art.caption}、${a.asof} 時点の版：施行日 ${rev.amendment_enforcement_date}）`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
