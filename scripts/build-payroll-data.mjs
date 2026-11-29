// data/withholding/*.json と data/nenmatsu/*.json をまとめて data/payroll-data.js を作る。
// （index.html などを file:// で開いたときに fetch を使わずに読み込むため。内容は JSON と同じ）
//   node scripts/build-payroll-data.mjs
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = async (p) => JSON.parse(await readFile(path.join(root, p), 'utf8'));
const data = { withholding: {}, nenmatsu: {} };
for (const f of (await readdir(path.join(root, 'data', 'withholding'))).filter((f) => /^monthly-\d{4}\.json$/.test(f)).sort()) {
  data.withholding[f.match(/\d{4}/)[0]] = await read('data/withholding/' + f);
}
for (const f of (await readdir(path.join(root, 'data', 'nenmatsu'))).filter((f) => /^r\d+\.json$/.test(f)).sort()) {
  const params = await read('data/nenmatsu/' + f);
  data.nenmatsu[params.year] = { params, table: await read('data/nenmatsu/' + params.kyuyoTable) };
}
await writeFile(
  path.join(root, 'data', 'payroll-data.js'),
  '// このファイルは scripts/build-payroll-data.mjs が自動生成します。直接編集しないでください。\n' +
    '// 内容は data/withholding/*.json と data/nenmatsu/*.json と同じです。\n' +
    'globalThis.PAYROLL_DATA = ' + JSON.stringify(data) + ';\n',
);
console.log('書き出しました: data/payroll-data.js（源泉: ' + Object.keys(data.withholding) + '年分、年調: ' + Object.keys(data.nenmatsu) + '年分）');
