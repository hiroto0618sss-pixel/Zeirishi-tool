'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { computeFilings, toCsv } = require('../src/filings.js');
const holidays = require('../data/holidays.json');

// ダミーの顧問先（実在のデータではありません）
function run(input, asOf) {
  return computeFilings(input, { holidays, asOf });
}
function pick(list, key) {
  return list.find((f) => f.key === key);
}

test('設立時（法人）: 2026/7/15設立・3月決算', () => {
  const r = run({ entityType: 'corporation', fiscalEndMonth: 3, establishedDate: '2026-07-15', payrollStartDate: '2026-08-01' }, '2026-07-20');
  const s = r.startup;
  // 法人設立届出書: 設立の日以後2か月以内 → 9/14
  assert.equal(pick(s, 'corp-establishment').deadline, '2026-09-14');
  assert.equal(pick(s, 'corp-establishment').basis, '法法148①');
  // 青色申告: 3か月を経過した日(10/15)と事業年度終了日(2027/3/31)の早い方の前日 → 10/14
  const blue = pick(s, 'corp-blue');
  assert.equal(blue.deadline, '2026-10-14');
  assert.equal(blue.dueDate, '2026-10-14');
  assert.match(blue.effective, /設立事業年度/);
  // 棚卸・償却方法: 設立事業年度の確定申告期限 2027/5/31(月)
  assert.equal(pick(s, 'corp-inventory-depreciation').dueDate, '2027-05-31');
  // 消費税の選択・インボイス登録: 設立事業年度の末日まで、休日でも延長なし
  for (const k of ['consumption-taxable-election', 'consumption-simplified', 'invoice-registration']) {
    assert.equal(pick(s, k).deadline, '2027-03-31');
    assert.equal(pick(s, k).holiday, 'noShift');
  }
  assert.equal(pick(s, 'invoice-registration').basis, '消法57の2②、消令70の4');
  // 給与支払事務所等の開設届: 開設日から1か月以内 → 9/1
  assert.equal(pick(s, 'payroll-office').deadline, '2026-09-01');
  assert.equal(pick(s, 'corp-advance-bonus').deadline, '2026-09-14');
});

test('設立時（法人）: 決算月直前の設立では青色申告の期限は事業年度終了日の前日', () => {
  const r = run({ entityType: 'corporation', fiscalEndMonth: 3, establishedDate: '2027-02-10' }, '2027-02-10');
  assert.equal(pick(r.startup, 'corp-blue').deadline, '2027-03-30');
});

test('開業時（個人）: 1/16以後の開業は2か月以内、1/15以前なら3/15', () => {
  const r = run({ entityType: 'individual', businessStartDate: '2026-04-10' }, '2026-04-10');
  assert.equal(pick(r.startup, 'ind-blue').deadline, '2026-06-10');
  assert.equal(pick(r.startup, 'ind-blue').basis, '所法144');
  assert.equal(pick(r.startup, 'ind-family-salary').deadline, '2026-06-10');
  // 開業届: 確定申告期限まで（2027/3/15(月)）。休日なら翌日へ延長
  const open = pick(r.startup, 'ind-opening');
  assert.equal(open.dueDate, '2027-03-15');
  assert.equal(open.holiday, 'shift');
  assert.equal(pick(r.startup, 'consumption-simplified').deadline, '2026-12-31');
  const early = run({ entityType: 'individual', businessStartDate: '2026-01-10' }, '2026-01-10');
  assert.equal(pick(early.startup, 'ind-blue').deadline, '2026-03-15');
  // 2026/3/15 は日曜。延長されるか未確認なので延長しない日付のまま
  assert.equal(pick(early.startup, 'ind-blue').dueDate, '2026-03-15');
  assert.match(pick(early.startup, 'ind-blue').note, /日曜日/);
  // 開業届: 2025年開業 → 2026/3/15(日) → 3/16
  const y2025 = run({ entityType: 'individual', businessStartDate: '2025-06-01' }, '2025-06-01');
  assert.equal(pick(y2025.startup, 'ind-opening').dueDate, '2026-03-16');
});

test('事業年度ごと（法人・3月決算・基準日 2026/11/29）: 翌期から適用する届出は 2027/3/31 まで', () => {
  const r = run({ entityType: 'corporation', fiscalEndMonth: 3 }, '2026-11-29');
  assert.equal(r.current.start, '2026-04-01');
  assert.equal(r.current.end, '2027-03-31');
  assert.equal(r.next.start, '2027-04-01');
  assert.equal(r.startup.length, 0);
  const p = r.periodic;
  assert.equal(pick(p, 'consumption-simplified').deadline, '2027-03-31');
  assert.equal(pick(p, 'consumption-taxable-election').basis, '消法9④');
  assert.equal(pick(p, 'corp-blue').deadline, '2027-03-31');
  assert.equal(pick(p, 'corp-extension').deadline, '2027-03-31');
  // インボイス登録（翌期の初日から）: 初日の15日前 → 2027/3/17(水)
  assert.equal(pick(p, 'invoice-registration').deadline, '2027-03-17');
  // 事前確定届出給与: 会計期間開始から4か月を経過する日 → 7/31
  assert.equal(pick(p, 'corp-advance-bonus').deadline, '2026-07-31');
});

test('事業年度ごと: 休日でも延長されない届出は期限日のまま', () => {
  const r = run({ entityType: 'corporation', fiscalEndMonth: 9 }, '2026-01-15');
  // 2025/10〜2026/9期。翌期から簡易課税 → 2026/9/30(水)
  assert.equal(pick(r.periodic, 'consumption-simplified').deadline, '2026-09-30');
  const r2 = run({ entityType: 'corporation', fiscalEndMonth: 5 }, '2026-01-15');
  // 2026/5/31 は日曜。延長されない
  const s = pick(r2.periodic, 'consumption-simplified');
  assert.equal(s.deadline, '2026-05-31');
  assert.equal(s.dueDate, '2026-05-31');
  assert.match(s.note, /延長されません/);
});

test('事前確定届出給与: 決議日があれば早い方、延長特例の指定月数があれば+3か月', () => {
  const a = run({ entityType: 'corporation', fiscalEndMonth: 3, shareholdersMeetingDate: '2026-06-25' }, '2026-07-01');
  assert.equal(pick(a.periodic, 'corp-advance-bonus').deadline, '2026-07-25');
  const b = run({ entityType: 'corporation', fiscalEndMonth: 3, corpTaxExtension: true, corpTaxExtensionMonths: 3 }, '2026-07-01');
  // 4/1 から 6か月を経過する日 → 9/30
  assert.equal(pick(b.periodic, 'corp-advance-bonus').deadline, '2026-09-30');
});

test('事業年度ごと（個人）: 3/15までなら当年分から青色、以後は翌年分', () => {
  const a = run({ entityType: 'individual' }, '2026-02-01');
  assert.equal(pick(a.periodic, 'ind-blue').deadline, '2026-03-15');
  const b = run({ entityType: 'individual' }, '2026-11-29');
  assert.equal(pick(b.periodic, 'ind-blue').deadline, '2027-03-15');
  assert.equal(pick(b.periodic, 'consumption-simplified').deadline, '2026-12-31');
  assert.equal(pick(b.periodic, 'invoice-registration').deadline, '2026-12-17');
  assert.equal(b.periodic.some((f) => f.tax === '法人税'), false);
});

test('設立事業年度中は事業年度の開始日が設立日になる', () => {
  const r = run({ entityType: 'corporation', fiscalEndMonth: 3, establishedDate: '2026-07-15' }, '2026-08-01');
  assert.equal(r.current.start, '2026-07-15');
  assert.equal(pick(r.periodic, 'corp-advance-bonus').deadline, '2026-11-14');
});

test('提出状況（台帳の filed）が反映される・CSV', () => {
  const r = run({ entityType: 'corporation', fiscalEndMonth: 3, filed: { 'corp-blue': 'filed' } }, '2026-11-29');
  assert.equal(pick(r.periodic, 'corp-blue').status, 'filed');
  const csv = toCsv(r.periodic);
  const lines = csv.split('\r\n');
  assert.equal(lines[0], '区分,税目,届出,提出が必要な場合,提出期限,期限の定め,効力,根拠条文,休日の扱い,状況,備考');
  assert.ok(lines.some((l) => l.includes('青色申告の承認申請書') && l.includes('提出済')));
});

test('入力エラー', () => {
  assert.throws(() => run({ entityType: 'corporation', fiscalEndMonth: 0 }, '2026-01-01'), /決算月/);
  assert.throws(() => run({ entityType: 'corporation', fiscalEndMonth: 3 }, '2026/01/01'), /基準日/);
  assert.throws(() => run({ entityType: 'individual', businessStartDate: '2026-13-01' }, '2026-01-01'), /開業日/);
});
