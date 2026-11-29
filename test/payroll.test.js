'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const W = require('../src/withholding.js');
const N = require('../src/nenmatsu.js');
const t2026 = require('../data/withholding/monthly-2026.json');
const t2027 = require('../data/withholding/monthly-2027.json');
const r8 = require('../data/nenmatsu/r8.json');
const kyuyo = require('../data/nenmatsu/kyuyo-table-2026-12-01.json');

// ---------------------------------------------------------------------------
// 月額表（国税庁 令和8年分・令和9年分の月額表の該当行と照合）
// ---------------------------------------------------------------------------

test('月額表 令和8年分: 表の行（甲欄・乙欄）', () => {
  assert.equal(W.monthlyTax(t2026, 104999, {}).tax, 0);
  assert.equal(W.monthlyTax(t2026, 105000, {}).tax, 170); // 105,000〜107,000 甲0人
  assert.equal(W.monthlyTax(t2026, 300000, { dependents: 2 }).tax, 4700); // 299,000〜302,000 甲2人
  assert.equal(W.monthlyTax(t2026, 300000, { column: 'otsu' }).tax, 53600);
  assert.equal(W.monthlyTax(t2026, 739999, { dependents: 7 }).tax, 26110);
});

test('月額表 令和8年分: 740,000円以上は「X円の場合の税額＋超える部分×率」', () => {
  assert.equal(W.monthlyTax(t2026, 740000, {}).tax, 71680);
  assert.equal(W.monthlyTax(t2026, 800000, { dependents: 1 }).tax, 75420 + Math.floor(10000 * 0.23483)); // 77,768
  assert.equal(W.monthlyTax(t2026, 1000000, {}).tax, 121820 + Math.floor(40000 * 0.33693));
  assert.equal(W.monthlyTax(t2026, 4000000, {}).tax, 1125270 + Math.floor(500000 * 0.45945));
  // 乙欄
  assert.equal(W.monthlyTax(t2026, 104000, { column: 'otsu' }).tax, Math.floor(104000 * 0.03063));
  assert.equal(W.monthlyTax(t2026, 1000000, { column: 'otsu' }).tax, 259200 + Math.floor(260000 * 0.4084));
  assert.equal(W.monthlyTax(t2026, 1710000, { column: 'otsu' }).tax, 655400);
  assert.equal(W.monthlyTax(t2026, 2000000, { column: 'otsu' }).tax, 655400 + Math.floor(290000 * 0.45945));
});

test('月額表: 扶養親族等が7人を超えると1人ごとに1,610円を控除、乙欄は従たる給与の扶養親族等で控除', () => {
  assert.equal(W.monthlyTax(t2026, 500000, { dependents: 9 }).tax, W.monthlyTax(t2026, 500000, { dependents: 7 }).tax - 2 * 1610);
  assert.equal(W.monthlyTax(t2026, 500000, { column: 'otsu', secondaryDependents: 1 }).tax, W.monthlyTax(t2026, 500000, { column: 'otsu' }).tax - 1610);
});

test('月額表 令和9年分: 111,000円未満は0円、1,720,000円の基準額', () => {
  assert.equal(t2027.minAmount, 111000);
  assert.equal(W.monthlyTax(t2027, 110999, {}).tax, 0);
  assert.equal(W.monthlyTax(t2027, 111000, {}).tax, 140);
  assert.equal(W.monthlyTax(t2027, 1720000, {}).tax, 377200);
  assert.ok(t2027.title.includes('令和9年分'));
});

test('月額表: 取り込んだ表の行が連続していて、出典が記録されている', () => {
  for (const t of [t2026, t2027]) {
    for (let i = 1; i < t.rows.length; i++) assert.equal(t.rows[i][0], t.rows[i - 1][1]);
    assert.match(t.source, /^https:\/\/www\.nta\.go\.jp\//);
    assert.equal(t.rows[t.rows.length - 1][1], t.kouTiers[0].at);
  }
});

// ---------------------------------------------------------------------------
// 年末調整（令和8年分）
// ---------------------------------------------------------------------------

test('給与所得控除後の給与等の金額（令和8年分）', () => {
  const g = (s) => N.salaryIncome(s, r8, kyuyo).amount;
  assert.equal(g(690999), 0);
  assert.equal(g(740999), 0); // 措法29の4②一
  assert.equal(g(741000), 1000); // 措法29の4②二: 収入−74万円
  assert.equal(g(2190999), 1450999);
  assert.equal(g(2191000), 1451000); // 措法29の4②三
  assert.equal(g(2199999), 1456000);
  assert.equal(g(2200000), 1460000); // 別表第五 2,200,000〜2,204,000
  assert.equal(g(6599999), 4836800);
  assert.equal(g(7000000), 7000000 * 0.9 - 1100000); // 660万〜850万: ×90% − 110万
  assert.equal(g(7000003), Math.floor(7000003 * 0.9) - 1100000); // 1円未満切捨て
  assert.equal(g(8970000), 7020000); // 国税庁の設例
  assert.equal(g(20000000), 18050000);
  assert.throws(() => g(20000001), /対象/);
});

test('基礎控除（令和8年分）: 489万以下104万、655万以下67万、2,350万以下62万', () => {
  assert.equal(N.basicDeduction(4890000, r8), 1040000);
  assert.equal(N.basicDeduction(4890001, r8), 670000);
  assert.equal(N.basicDeduction(6550001, r8), 620000);
  assert.equal(N.basicDeduction(23500001, r8), 480000);
  assert.equal(N.basicDeduction(25000001, r8), 0);
});

test('配偶者控除・配偶者特別控除', () => {
  const sp = (earner, income, elderly) => N.spouseDeduction(earner, { has: true, income, elderly }, r8).amount;
  assert.equal(sp(5000000, 620000), 380000);
  assert.equal(sp(5000000, 620000, true), 480000);
  assert.equal(sp(9200000, 500000), 260000);
  assert.equal(sp(5000000, 620001), 380000); // 配偶者特別控除（95万以下）
  assert.equal(sp(5000000, 950001), 360000);
  assert.equal(sp(5000000, 1000000), 360000);
  assert.equal(sp(5000000, 1000001), 310000);
  assert.equal(sp(5000000, 1300000), 60000);
  assert.equal(sp(5000000, 1300001), 30000);
  assert.equal(sp(5000000, 1330001), 0);
  assert.equal(sp(9200000, 1000001), 210000); // 31万×2/3 = 206,667 → 1万円未満切上げ
  assert.equal(sp(10000001, 500000), 0);
});

test('特定親族特別控除', () => {
  const s = (inc) => N.specificRelativeDeduction([inc], r8);
  assert.equal(s(620000), 0); // 扶養控除の対象
  assert.equal(s(850000), 630000);
  assert.equal(s(850001), 610000);
  assert.equal(s(1000000), 410000); // 国税庁の設例（95万超100万以下 → 41万）
  assert.equal(s(1150000), 110000); // 110万超115万以下 → 11万円
  assert.equal(s(1150001), 60000);
  assert.equal(s(1200001), 30000);
  assert.equal(s(1230001), 0);
});

test('税額表（所法89）', () => {
  assert.equal(N.taxOn(1950000, r8), 97500);
  assert.equal(N.taxOn(2146000, r8), 117100); // 2,146,000×10% − 97,500
  assert.equal(N.taxOn(10000000, r8), 1764000); // ×33% − 1,536,000
});

test('国税庁「令和8年分 年末調整のしかた」の設例と一致する', () => {
  const r = N.calculate(
    {
      salary: 8970000,
      withheld: 156670,
      socialInsurance: 1386102,
      lifeInsuranceDeduction: 120000,
      earthquakeInsuranceDeduction: 50000,
      spouse: { has: true, income: 500000 },
      dependents: { general: 1, specific: 1, elderlyCohabitingParent: 1 },
      specificRelativeIncomes: [1000000],
      disability: { general: 1 },
      incomeAdjustment: true,
      housingLoanCredit: 76500,
    },
    r8,
    kyuyo,
  );
  const step = (label) => r.steps.find((s) => s.label === label).amount;
  assert.equal(step('給与所得控除後の給与等の金額'), 7020000);
  assert.equal(step('所得金額調整控除額'), 47000);
  assert.equal(step('給与所得の金額（調整控除後）'), 6973000);
  assert.equal(step('所得控除の合計'), 4826102);
  assert.equal(r.taxable, 2146000);
  assert.equal(r.computedTax, 117100);
  assert.equal(step('年調所得税額'), 40600);
  assert.equal(r.annualTax, 41400);
  assert.equal(r.refund, 115270);
  assert.equal(r.shortage, 0);
});

test('年末調整: 不足額・住宅ローン控除が算出税額を超える場合・入力エラー', () => {
  const r = N.calculate({ salary: 5000000, withheld: 50000, socialInsurance: 700000 }, r8, kyuyo);
  // 給与所得控除後 3,560,000（別表第五）、基礎控除 104万（合計所得489万以下）、課税 1,820,000、税額 91,000、×102.1% → 92,900
  assert.equal(r.salaryIncome, 3560000);
  assert.equal(r.taxable, 1820000);
  assert.equal(r.annualTax, 92900);
  assert.equal(r.shortage, 42900);
  const h = N.calculate({ salary: 3000000, withheld: 10000, housingLoanCredit: 300000 }, r8, kyuyo);
  assert.equal(h.annualTax, 0);
  assert.equal(h.refund, 10000);
  assert.throws(() => N.calculate({ salary: 0 }, r8, kyuyo), /給与等の金額/);
  assert.throws(() => N.calculate({ salary: 3000000, lifeInsuranceDeduction: 130000 }, r8, kyuyo), /12万円/);
  assert.throws(() => N.calculate({ salary: 3000000, widow: true, singleParent: true }, r8, kyuyo), /重ねて/);
});

test('別表第五: 取り込んだ表が連続し、施行日と出典が記録されている', () => {
  assert.equal(kyuyo.enforcementDate, '2026-12-01');
  assert.match(kyuyo.source, /laws\.e-gov\.go\.jp/);
  for (let i = 1; i < kyuyo.rows.length; i++) assert.equal(kyuyo.rows[i][0], kyuyo.rows[i - 1][1]);
});

test('payroll-data.js が JSON と同じ内容', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'data', 'payroll-data.js'), 'utf8');
  const sandbox = {};
  new Function('globalThis', src)(sandbox);
  assert.deepEqual(sandbox.PAYROLL_DATA.withholding['2026'], t2026);
  assert.deepEqual(sandbox.PAYROLL_DATA.withholding['2027'], t2027);
  assert.deepEqual(sandbox.PAYROLL_DATA.nenmatsu['2026'], { params: r8, table: kyuyo });
});
