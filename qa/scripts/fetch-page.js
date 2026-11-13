'use strict';
/*
 * 国税庁（通達・タックスアンサー・質疑応答事例・文書回答）・国税不服審判所（公表裁決事例）のページを取り、
 * 本文を qa/sources/ に保存して台帳に登録する。
 *
 *   node qa/scripts/fetch-page.js --url https://www.nta.go.jp/law/tsutatsu/kihon/tsusoku/01/03/10.htm --id TSUSOKU-TSUTATSU-10
 *   node qa/scripts/fetch-page.js --url https://www.kfs.go.jp/service/JP/43/01/index.html --id KFS-43-01 --kind 裁決
 *
 * --kind は 通達／タックスアンサー／質疑応答事例／文書回答／裁決 など（台帳と出典の表示に使う）。
 * 通達・タックスアンサーは法令ではない。メモでは法令の根拠と分けて書く（README）。
 */
const fs = require('node:fs');
const path = require('node:path');
const page = require('../lib/page');
const reg = require('../lib/registry');

async function main() {
  const a = reg.parseArgs(process.argv.slice(2));
  if (!a.url || !a.id) {
    console.error('使い方: --url URL --id 出典ID [--kind 通達|タックスアンサー|質疑応答事例|文書回答|裁決]');
    process.exit(2);
  }
  reg.checkId(a.id);
  const got = await page.fetchPage(a.url);
  const retrieved = reg.nowJst();
  const sha = reg.sha256(got.raw);
  const kind = a.kind && a.kind !== true ? a.kind : '公式サイトの資料';
  const md = [
    `# ${got.title}`,
    '',
    `- 種類：${kind}（${got.publisher}）`,
    `- 取得元：${a.url}`,
    `- 取得日時：${retrieved}`,
    `- 取得したページ（HTML）の SHA-256：${sha}`,
    `- 作成方法：ページの本文の範囲だけを機械で取り出し、タグを除いた（文字は変えていない。表は「｜」で区切った）`,
    '- 注意：ウェブのページは予告なく改訂される。メモでは取得日時を示し、結論を出す前に最新の内容を確かめる',
    '',
    '---',
    '',
    got.text,
    '',
  ].join('\n');
  const file = `${a.id}.md`;
  fs.writeFileSync(path.join(reg.SOURCES_DIR, file), md);
  reg.upsert({ id: a.id, kind, file, title: got.title, publisher: got.publisher, url: a.url, retrieved_at: retrieved, sha256: sha });
  console.log(`→ qa/sources/${file}（${got.title}、本文 ${got.text.length}字）`);
}

main().catch((e) => { console.error(e.message); process.exit(1); });
