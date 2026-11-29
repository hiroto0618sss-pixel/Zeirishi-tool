'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const D = require('../src/dashboard.js');
const L = require('../src/clients.js');
const holidays = require('../data/holidays.json');

const sample = L.fromJson(fs.readFileSync(path.join(__dirname, '..', 'data', 'sample-clients.json'), 'utf8')).clients;

function build(asOf, extra) {
  return D.buildDashboard(sample, { holidays, asOf, ...extra });
}

test('今月・来月の期限が顧問先横断で日付順に並ぶ', () => {
  const d = build('2026-11-29');
  assert.deepEqual(d.range, { from: '2026-11-01', nextFrom: '2026-12-01', to: '2026-12-31', soonTo: '2026-12-13' });
  assert.ok(d.thisMonth.length > 0 && d.nextMonth.length > 0);
  for (let i = 1; i < d.rows.length; i++) assert.ok(d.rows[i - 1].dueDate <= d.rows[i].dueDate);
  // 架空商事（3月決算・前期消費税600万円 → 年3回）: 第2回の中間申告 11/30
  assert.ok(d.thisMonth.some((r) => r.code === 'S001' && r.dueDate === '2026-11-30' && r.procedure.includes('年3回・第2回')));
  // 架空商事: 法人税の中間申告（前期180万円）も 11/30
  assert.ok(d.thisMonth.some((r) => r.code === 'S001' && r.dueDate === '2026-11-30' && r.tax.startsWith('法人税') && r.procedure.startsWith('中間')));
  // 見本太郎（個人・納期の特例）: 予定納税第2期 11/30
  assert.ok(d.thisMonth.some((r) => r.code === 'S003' && r.procedure === '予定納税（第2期）'));
  // 合同会社テスト工房（9月決算・2026/5/20設立）: 設立事業年度の確定申告 2026/11/30
  assert.ok(d.thisMonth.some((r) => r.code === 'S002' && r.tax.startsWith('法人税') && r.procedure.startsWith('確定') && r.dueDate === '2026-11-30'));
  // 来月: 源泉所得税（納期の特例でない S002）12/10
  assert.ok(d.nextMonth.some((r) => r.code === 'S002' && r.dueDate === '2026-12-10' && r.tax.startsWith('源泉')));
});

test('期限が近いもの（14日以内）・過ぎたもの・残り日数', () => {
  const d = build('2026-11-29');
  assert.ok(d.soon.every((r) => r.daysLeft >= 0 && r.daysLeft <= 14));
  const passed = d.thisMonth.filter((r) => r.overdue);
  assert.ok(passed.length > 0); // 11/10 の源泉所得税など
  assert.ok(passed.every((r) => r.daysLeft < 0 && !r.urgent));
});

test('届出: 提出済・対象外は出さず、未提出の届出は出す（設立事業年度の青色申告など）', () => {
  // S002 は 2026/5/20 設立・青色申告なし → 青色申告の承認申請の期限は 8/19（過ぎている）。7月時点なら出る
  const d = build('2026-07-01');
  const blue = d.rows.filter((r) => r.code === 'S002' && r.kind === 'filing' && r.procedure === '青色申告の承認申請書');
  assert.equal(blue.length, 1);
  assert.equal(blue[0].dueDate, '2026-08-19');
  // S001 は青色申告済 → 出ない
  assert.equal(d.rows.filter((r) => r.code === 'S001' && r.procedure === '青色申告の承認申請書').length, 0);
});

test('「該当する場合」の届出は除外できる', () => {
  const all = build('2026-12-01');
  const only = build('2026-12-01', { includeOptionalFilings: false });
  assert.ok(all.rows.some((r) => r.note.startsWith('【該当する場合】')));
  assert.ok(!only.rows.some((r) => r.note.startsWith('【該当する場合】')));
});

test('年をまたぐ（12月基準 → 翌年1月まで）と重複しない', () => {
  const d = build('2026-12-15');
  assert.equal(d.range.to, '2027-01-31');
  assert.ok(d.nextMonth.some((r) => r.dueDate.startsWith('2027-01')));
  const keys = d.rows.map((r) => [r.clientId, r.dueDate, r.tax, r.procedure, r.period].join('|'));
  assert.equal(new Set(keys).size, keys.length);
});

test('契約終了の顧問先は除外、エラーの顧問先は一覧を止めずに報告', () => {
  const list = sample.map((c) => (c.code === 'S003' ? { ...c, active: false } : c));
  list.push({ ...L.normalize({ name: '壊れた架空データ', entityType: 'corporation' }), fiscalEndMonth: 99 });
  const d = D.buildDashboard(list, { holidays, asOf: '2026-11-29' });
  assert.ok(!d.rows.some((r) => r.code === 'S003'));
  assert.equal(d.errors.length, 1);
  assert.match(d.errors[0], /壊れた架空データ/);
});

test('CSV', () => {
  const d = build('2026-11-29');
  const lines = D.toCsv(d.rows).split('\r\n');
  assert.equal(lines[0], '期限日,残り日数,顧問先コード,顧問先,担当,種類,税目,手続・届出,対象期間・効力,根拠条文,備考');
  assert.equal(lines.length, d.rows.length + 2);
});
