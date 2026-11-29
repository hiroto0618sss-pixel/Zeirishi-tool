// 国税庁「給与所得の源泉徴収税額表（月額表）」の PDF から data/withholding/monthly-YYYY.json を作るスクリプト。
//
// 使い方（pdftotext は poppler-utils に含まれます）:
//   pdftotext -layout 01-07.pdf monthly.txt
//   node scripts/import-withholding-table.mjs 2027 monthly.txt https://www.nta.go.jp/publication/pamph/gensen/zeigakuhyo2027/data/01-07.pdf
//
// 取り込んだ表は、行の連続性（前の行の「未満」＝次の行の「以上」）と、税額が金額とともに増えることを確かめてから書き出します。
// 出典: 国税庁「源泉徴収税額表」 https://www.nta.go.jp/publication/pamph/gensen/zeigakuhyo2027/01.htm など

import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const [year, txtPath, sourceUrl] = process.argv.slice(2);
if (!year || !txtPath) {
  console.error('使い方: node scripts/import-withholding-table.mjs <年分> <pdftotextの出力> [出典URL]');
  process.exit(1);
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const text = await readFile(txtPath, 'utf8');
const lines = text.split(/\r?\n/);
const num = (s) => Number(s.replace(/[,\s]/g, ''));

const title = (lines.find((l) => /月\s*額\s*表（/.test(l)) || '').replace(/\s+/g, ' ').trim();
const heading = (lines.find((l) => /源泉徴収税額表（令和/.test(l)) || '').replace(/\s+/g, '').trim();

// 1. 表の本体: 「以上 未満 甲0人〜7人 乙」の11個の数字が並ぶ行
const rows = [];
for (const l of lines) {
  const m = l.match(/^\s*([\d,]+)\s+([\d,]+)((?:\s+[\d,]+){9})\s*$/);
  if (!m) continue;
  const vals = m[3].trim().split(/\s+/).map(num);
  rows.push({ from: num(m[1]), to: num(m[2]), kou: vals.slice(0, 8), otsu: vals[8] });
}
// 2. 最初の行（「X円未満」は甲0円、乙は率）
const first = lines.map((l) => l.match(/^\s*([\d,]+)\s*円未満\s+0(\s+0){7}/)).find(Boolean);
if (!first) throw new Error('「〜円未満」の行が見つかりません');
const minAmount = num(first[1]);
const otsuLowRate = Number((text.match(/の\s*([\d.]+)\s*％に/) || [])[1]);

// 3. 一定額以上の「X円の場合の税額」の行（甲8つ。乙もある行は9つ）
const anchors = [];
for (const l of lines) {
  const m = l.match(/^\s*([\d,]+)円\s+((?:[\d,]+\s*){8,9})(?:その月|$)/);
  if (!m) continue;
  const vals = m[2].trim().split(/\s+/).map(num);
  anchors.push({ at: num(m[1]), kou: vals.slice(0, 8), otsu: vals.length === 9 ? vals[8] : null });
}
// 4. 甲欄の率: 「X円を超える金額のR％に相当する金額を加算」（X円の場合の税額に…）
const kouRates = [];
for (const l of lines) {
  const m = l.match(/([\d,]+)円を超える金額の([\d.]+)％に相当する金額を加算した金額/);
  if (m) kouRates.push({ over: num(m[1]), rate: Number(m[2]) });
}
// 5. 乙欄の率: 「R ％ に 相 当」（乙欄の説明の中。出てくる順に、乙の基準額の行に対応）
// 乙欄の説明はページをまたいで繰り返し印刷されるため、続けて同じ率が出たものは1つにまとめる
const otsuRates = [...text.matchAll(/([\d.]+)\s+％\s+に\s+相\s+当/g)]
  .map((m) => Number(m[1]))
  .filter((r, i, a) => i === 0 || a[i - 1] !== r);
// 6. 7人を超える1人ごとの控除額
const flat = text.replace(/\s+/g, '');
const perExtra = num((flat.match(/人を超える１人ごとに([\d,]+)円/) || [])[1] || '0');

// 検証
const errors = [];
if (rows.length < 100) errors.push('表の行が少なすぎます: ' + rows.length);
if (rows[0].from !== minAmount) errors.push('最初の行の「以上」が「未満」の行と合いません');
for (let i = 1; i < rows.length; i++) {
  if (rows[i].from !== rows[i - 1].to) errors.push('行が連続していません: ' + rows[i - 1].to + ' → ' + rows[i].from);
  for (let k = 0; k < 8; k++) if (rows[i].kou[k] < rows[i - 1].kou[k]) errors.push('甲欄の税額が減っています: ' + rows[i].from);
}
const tableEnd = rows[rows.length - 1].to;
if (!anchors.length || anchors[0].at !== tableEnd) errors.push('表の最後（' + tableEnd + '円）と最初の基準額の行が合いません');
const kouTiers = anchors.map((a) => {
  const r = kouRates.find((x) => x.over === a.at);
  if (!r) errors.push(a.at + '円を超える部分の率が見つかりません');
  return { at: a.at, kou: a.kou, rate: r ? r.rate : null };
});
const otsuAnchors = anchors.filter((a) => a.otsu != null);
if (otsuAnchors.length !== otsuRates.length) errors.push('乙欄の基準額と率の数が合いません: ' + otsuAnchors.length + ' / ' + otsuRates.length);
if (!(otsuLowRate > 0)) errors.push('乙欄の「〜円未満」の率が見つかりません');
if (!perExtra) errors.push('7人を超える1人ごとの控除額が見つかりません');
if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}

const data = {
  title: heading + ' ' + title,
  year: Number(year),
  source: sourceUrl || '',
  importedAt: new Date().toISOString().slice(0, 10),
  note: '国税庁の月額表（所得税及び復興特別所得税の合計額）。scripts/import-withholding-table.mjs で PDF から取り込み。',
  minAmount,
  otsuLowRate,
  rows: rows.map((r) => [r.from, r.to, ...r.kou, r.otsu]),
  kouTiers,
  otsuTiers: otsuAnchors.map((a, i) => ({ at: a.at, otsu: a.otsu, rate: otsuRates[i] })), // rate: その基準額を超える部分の率
  perExtraDependent: perExtra,
};
const out = path.join(root, 'data', 'withholding', 'monthly-' + year + '.json');
await writeFile(out, JSON.stringify(data) + '\n');
console.log('書き出しました: ' + out + '（' + rows.length + '行）');
