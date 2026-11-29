'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const E = require('../src/estimate.js');
const schedule = require('../data/fee-schedule.sample.json');

test('料金表サンプルは形式チェックを通り、架空の金額である旨が書かれている', () => {
  assert.deepEqual(E.validateSchedule(schedule), []);
  assert.match(schedule.note, /架空/);
});

test('法人・売上5,000万円・毎月訪問: 月額40,000円、決算料は5か月分200,000円', () => {
  const r = E.estimate(schedule, { entityType: 'corporation', revenue: 50000000, visit: 'monthly' });
  assert.equal(r.monthlyTotal, 40000);
  assert.equal(r.lines[1].amount, 200000);
  assert.equal(r.yearlyTotal, 40000 * 12 + 200000);
  assert.equal(r.onceTotal, 0);
});

test('訪問頻度の割合・端数（1,000円単位）・最低額・オプション', () => {
  const r = E.estimate(schedule, {
    entityType: 'individual',
    revenue: 5000000,
    visit: 'quarterly',
    options: { consumptionTax: 1, simplified: true, bookkeeping: 2, yearEndAdjustment: 3, startupFilings: 1 },
  });
  // 15,000 × 75% = 11,250 → 11,000
  assert.equal(r.lines[0].amount, 11000);
  // 決算料: 11,000×4 = 44,000 < 最低60,000
  assert.equal(r.lines[1].amount, 60000);
  const by = (label) => r.lines.find((l) => l.label.startsWith(label));
  assert.equal(by('消費税申告').label, '消費税申告（簡易課税）');
  assert.equal(by('消費税申告').amount, 25000);
  assert.equal(by('記帳代行').amount, 12000);
  assert.equal(by('年末調整').amount, 15000 + 2000 * 3);
  assert.equal(r.monthlyTotal, 11000 + 12000);
  assert.equal(r.onceTotal, 30000);
  assert.equal(r.firstYearTotal, r.yearlyTotal + 30000);
});

test('源泉徴収税額: 100万円以下10.21%、超える部分20.42%（1円未満切捨て）', () => {
  assert.equal(E.withholdingOnFee(30000), 3063);
  assert.equal(E.withholdingOnFee(33333), 3403);
  assert.equal(E.withholdingOnFee(1000000), 102100);
  assert.equal(E.withholdingOnFee(1500000), 204200);
  const r = E.estimate(schedule, { entityType: 'corporation', revenue: 20000000, visit: 'monthly', withholding: true });
  const m = r.invoices[0];
  assert.deepEqual(m, { label: '毎月の請求', amount: 30000, tax: 3000, total: 33000, withholding: 3063, received: 29937 });
  assert.ok(r.notes.some((n) => n.includes('204①二')));
  const n = E.estimate(schedule, { entityType: 'individual', revenue: 1, visit: 'online' });
  assert.equal(n.invoices[0].withholding, 0);
});

test('値引き・入力エラー・料金表エラー・CSV', () => {
  const r = E.estimate(schedule, { entityType: 'corporation', revenue: 0, visit: 'monthly', discountPercent: 10 });
  assert.equal(r.monthlyTotal, 23000); // 25,000×90% = 22,500 → 23,000（四捨五入）
  assert.throws(() => E.estimate(schedule, { entityType: 'x', revenue: 0, visit: 'monthly' }), /区分/);
  assert.throws(() => E.estimate(schedule, { entityType: 'corporation', revenue: 0, visit: 'weekly' }), /頻度/);
  assert.throws(() => E.estimate({ ...schedule, format: 'x' }, { entityType: 'corporation', revenue: 0, visit: 'monthly' }), /format/);
  const csv = E.toCsv(r).split('\r\n');
  assert.equal(csv[0], '区分,品目,数量,単位,単価,金額（税抜）,備考');
  assert.ok(csv.some((l) => l.startsWith(',年額（税抜）')));
});

test('fee-schedule.sample.js が JSON と同じ内容', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'data', 'fee-schedule.sample.js'), 'utf8');
  const sandbox = {};
  new Function('globalThis', src)(sandbox);
  assert.deepEqual(sandbox.SAMPLE_FEE_SCHEDULE, schedule);
});
