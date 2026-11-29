// 所得税法 別表第五「年末調整等のための給与所得控除後の給与等の金額の表」を e-Gov 法令API の XML から取り込み、
// data/nenmatsu/kyuyo-table-<施行日>.json を作るスクリプト。
//
// 使い方:
//   curl -s "https://laws.e-gov.go.jp/api/2/law_data/340AC0000000033_20261201_508AC0000000012?law_full_text_format=xml" -o shotoku.json
//   node scripts/import-kyuyo-table.mjs shotoku.json
//
// 表の行が連続していること（前の行の「未満」＝次の行の「以上」）と、控除後の金額が増えていくことを確かめてから書き出します。

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const file = process.argv[2];
if (!file) {
  console.error('使い方: node scripts/import-kyuyo-table.mjs <e-Gov 法令API v2 law_data の JSON>');
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const api = JSON.parse(await readFile(file, 'utf8'));
const xml = Buffer.from(api.law_full_text, 'base64').toString('utf8');
const rev = api.revision_info;

const z2h = (s) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/，/g, ',');
const text = (s) => z2h(s.replace(/<[^>]+>/g, '')).replace(/\s+/g, '');

const tables = [...xml.matchAll(/<AppdxTable\b[\s\S]*?<\/AppdxTable>/g)].map((m) => m[0]);
const t5 = tables.find((t) => /<AppdxTableTitle[^>]*>[^<]*別表第五/.test(t));
if (!t5) throw new Error('別表第五が見つかりません');

// 各行の空でないセルを左から順に読み、「以上・未満・控除後の金額（数値か計算式）」の3つ組にする。
// 結合セルのため行ごとにセルの数が違うので、位置ではなく順番で読む。
const amount = (c) => Number(c.replace(/[,円]/g, ''));
function formula(c) {
  let m = c.match(/^給与等の金額から([\d,]+)円を控除した金額$/);
  if (m) return { sub: amount(m[1]) };
  m = c.match(/^給与等の金額に(\d+)％を乗じて算出した金額から([\d,]+)円を控除した金額$/);
  if (m) return { mulPercent: Number(m[1]), sub: amount(m[2]) };
  return null;
}
const triples = [];
const exact = [];
let firstBelow = null;
for (const row of t5.matchAll(/<TableRow>([\s\S]*?)<\/TableRow>/g)) {
  const cells = [...row[1].matchAll(/<TableColumn\b[^>]*>([\s\S]*?)<\/TableColumn>/g)].map((c) => text(c[1])).filter((c) => c !== '');
  for (let i = 0; i < cells.length; ) {
    const c = cells[i];
    let m;
    if ((m = c.match(/^([\d,]+)円未満$/))) {
      firstBelow = { below: amount(m[1]), value: amount(cells[i + 1]) };
      i += 2;
    } else if (/^[\d,]+円$/.test(c) && /^[\d,]+円$/.test(cells[i + 1] || '')) {
      exact.push([amount(c), amount(cells[i + 1])]); // 「20,000,000円」ちょうどの行
      i += 2;
    } else if (/^[\d,]+$/.test(c) && /^[\d,]+$/.test(cells[i + 1] || '') && cells[i + 2] != null) {
      const v = /^[\d,]+$/.test(cells[i + 2]) ? amount(cells[i + 2]) : formula(cells[i + 2]);
      if (v == null) throw new Error('読めない計算式: ' + cells[i + 2]);
      triples.push([amount(c), amount(cells[i + 1]), v]);
      i += 3;
    } else {
      i += 1; // 見出し（「給与等の金額」「以上」「円」など）
    }
  }
}
triples.sort((a, b) => a[0] - b[0]);
const errors = [];
if (!firstBelow) errors.push('「〜円未満」の行が見つかりません');
if (triples[0][0] !== firstBelow.below) errors.push('最初の行の「以上」が「未満」の行と合いません: ' + triples[0][0]);
for (let i = 1; i < triples.length; i++) {
  if (triples[i][0] !== triples[i - 1][1]) errors.push('行が連続していません: ' + triples[i - 1][1] + ' → ' + triples[i][0]);
  if (typeof triples[i][2] === 'number' && typeof triples[i - 1][2] === 'number' && triples[i][2] < triples[i - 1][2]) {
    errors.push('控除後の金額が減っています: ' + triples[i][0]);
  }
}
if (errors.length) {
  console.error(errors.slice(0, 20).join('\n'));
  process.exit(1);
}
const data = {
  title: '所得税法 別表第五 年末調整等のための給与所得控除後の給与等の金額の表',
  lawRevisionId: rev.law_revision_id,
  enforcementDate: rev.amendment_enforcement_date,
  amendmentLaw: rev.amendment_law_title + '（' + rev.amendment_law_num + '）',
  source: 'https://laws.e-gov.go.jp/api/2/law_data/' + rev.law_revision_id,
  importedAt: new Date().toISOString().slice(0, 10),
  below: firstBelow,
  rows: triples,
  exact: exact,
};
const out = path.join(root, 'data', 'nenmatsu', 'kyuyo-table-' + rev.amendment_enforcement_date + '.json');
await writeFile(out, JSON.stringify(data) + '\n');
console.log('書き出しました: ' + out + '（' + triples.length + '行、' + triples[0][0] + '〜' + triples[triples.length - 1][1] + '円）');
