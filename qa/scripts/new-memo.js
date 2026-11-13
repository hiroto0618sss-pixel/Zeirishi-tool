'use strict';
/*
 * 質疑メモをひな形から作る。
 *
 *   node qa/scripts/new-memo.js --title 交際費の範囲 --asof 2026-03-31
 *
 * 置き場所は qa/private/（.gitignore で除外。リポジトリに入らない）。顧問先の質疑は必ずここに置く。
 * 例として公開してよいもの（架空の事実だけのもの）は --example を付けると qa/examples/ に作る。
 */
const fs = require('node:fs');
const path = require('node:path');
const reg = require('../lib/registry');

const a = reg.parseArgs(process.argv.slice(2));
if (!a.title || a.title === true) {
  console.error('使い方: --title 件名 [--asof YYYY-MM-DD] [--example]');
  process.exit(2);
}
const today = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const asof = typeof a.asof === 'string' ? a.asof : 'YYYY-MM-DD';
const dir = path.join(reg.QA_DIR, a.example ? 'examples' : 'private');
fs.mkdirSync(dir, { recursive: true });
const safe = a.title.replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 40);
const file = path.join(dir, `${today.replace(/-/g, '')}_${safe}.md`);
if (fs.existsSync(file)) {
  console.error(`すでにあります: ${path.relative(process.cwd(), file)}`);
  process.exit(1);
}
const tpl = fs.readFileSync(path.join(reg.QA_DIR, 'templates', 'memo.md'), 'utf8');
fs.writeFileSync(file, tpl.replace(/{{件名}}/g, a.title).replace(/{{基準日}}/g, asof).replace(/{{作成日}}/g, today));
console.log(`→ ${path.relative(process.cwd(), file)}`);
