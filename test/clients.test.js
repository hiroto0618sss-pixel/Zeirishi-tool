'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const L = require('../src/clients.js');
const deadlines = require('../src/deadlines.js');
const filings = require('../src/filings.js');
const holidays = require('../data/holidays.json');

const sampleText = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample-clients.json'), 'utf8');

// すべて架空のデータです
test('サンプル台帳はすべて読み込めて、名称に「サンプル」が入っている', () => {
  const { clients, errors } = L.fromJson(sampleText);
  assert.deepEqual(errors, []);
  assert.equal(clients.length, 3);
  assert.ok(clients.every((c) => c.name.includes('サンプル')));
});

test('追加・更新・削除', () => {
  let list = [];
  list = L.upsert(list, { name: '架空A社', entityType: 'corporation', fiscalEndMonth: 6, code: 'X2' }, '2026-11-29T00:00:00Z');
  list = L.upsert(list, { name: '架空B', entityType: 'individual', code: 'X1' }, '2026-11-29T00:00:00Z');
  assert.deepEqual(list.map((c) => c.code), ['X1', 'X2']); // コード順
  assert.equal(list[0].fiscalEndMonth, 12); // 個人は12月
  const a = list[1];
  list = L.upsert(list, { ...a, memo: '更新' }, '2026-11-30T00:00:00Z');
  assert.equal(list.length, 2);
  assert.equal(list.find((c) => c.id === a.id).memo, '更新');
  list = L.remove(list, a.id);
  assert.equal(list.length, 1);
});

test('入力チェック', () => {
  assert.throws(() => L.upsert([], { name: '' }), /名称/);
  assert.throws(() => L.upsert([], { name: 'x', fiscalEndMonth: 13 }), /決算月/);
  assert.throws(() => L.upsert([], { name: 'x', consumptionTaxExtension: true }), /消法45の2①/);
  assert.throws(() => L.upsert([], { name: 'x', invoiceNumber: 'T123' }), /登録番号/);
  assert.throws(() => L.upsert([], { name: 'x', monthlyFee: -1 }), /monthlyFee/);
  assert.doesNotThrow(() => L.upsert([], { name: 'x', invoiceNumber: 'T1234567890123' }));
});

test('JSON: 書き出して読み込むと同じ内容', () => {
  const { clients } = L.fromJson(sampleText);
  const json = L.toJson(clients, '2026-11-29T00:00:00Z');
  const back = L.fromJson(json);
  assert.deepEqual(back.errors, []);
  assert.deepEqual(back.clients, clients);
  assert.match(L.fromJson('{').errors[0], /JSON/);
  assert.match(L.fromJson('{"format":"other","clients":[]}').errors[0], /format/);
});

test('CSV: 書き出して読み込むと同じ内容（カンマ・改行・引用符を含むメモ）', () => {
  const { clients } = L.fromJson(sampleText);
  clients[0].memo = '1行目,カンマ\n2行目 "引用"';
  const csv = L.toCsv(clients);
  assert.ok(csv.startsWith('ID,顧問先コード,名称,区分,'));
  const back = L.fromCsv('﻿' + csv);
  assert.deepEqual(back.errors, []);
  const strip = (cs) => cs.map((c) => ({ ...c, filings: {} }));
  assert.deepEqual(strip(back.clients), strip(clients));
});

test('CSV: 手入力の表記ゆれ（全角数字・2026/5/1・○・円）と、エラー行の報告', () => {
  const csv = [
    '名称,区分,決算月,設立日,青色申告,月額顧問報酬,消費税の区分',
    '架空C社,法人,３月,2026/5/1,○,"30,000円",免税事業者',
    '架空D,個人,,,あり,abc,',
    ',法人,3,,,,',
  ].join('\n');
  const { clients, errors } = L.fromCsv(csv);
  assert.equal(clients.length, 1);
  assert.deepEqual(
    [clients[0].fiscalEndMonth, clients[0].establishedDate, clients[0].blueReturn, clients[0].monthlyFee, clients[0].consumptionStatus],
    [3, '2026-05-01', true, 30000, 'exempt'],
  );
  assert.equal(errors.length, 2);
  assert.match(errors[0], /^3行目（架空D）: 月額顧問報酬/);
  assert.match(errors[1], /名称/);
  assert.match(L.fromCsv('a,b\n1,2').errors[0], /名称/);
});

test('読み込みの統合: id かコードが同じなら更新、それ以外は追加', () => {
  const { clients } = L.fromJson(sampleText);
  const r = L.merge(clients, [
    { ...clients[0], memo: '上書き' },
    L.normalize({ code: 'S002', name: '架空（コード一致）', entityType: 'corporation', fiscalEndMonth: 9 }),
    L.normalize({ name: '新規の架空顧問先', entityType: 'individual' }),
  ]);
  assert.equal(r.updated, 2);
  assert.equal(r.added, 1);
  assert.equal(r.clients.length, 4);
  assert.equal(r.clients.find((c) => c.id === 'sample-002').name, '架空（コード一致）');
});

test('期限エンジン・届出チェッカーへの入力に変換して計算できる', () => {
  const { clients } = L.fromJson(sampleText);
  for (const c of clients) {
    const di = L.toDeadlineInput(c, 2027);
    assert.deepEqual(deadlines.validate(di), []);
    assert.ok(deadlines.computeDeadlines(di, { holidays }).items.length > 0);
    const fi = L.toFilingInput(c);
    const r = filings.computeFilings(fi, { holidays, asOf: '2026-11-29' });
    assert.ok(r.periodic.length > 0);
  }
  const corp = clients[0];
  const fi = L.toFilingInput(corp);
  assert.equal(fi.filed['corp-blue'], 'filed');
  assert.equal(fi.filed['consumption-tax-extension'], 'filed');
  assert.equal(fi.filed['consumption-taxable-election'], 'na');
  // 免税事業者は前期の消費税額を中間申告の判定に使わない
  assert.equal(L.toDeadlineInput({ ...clients[1], prevConsumptionTax: 9999999 }, 2027).prevConsumptionTax, null);
  // 個人は開業年を渡す
  assert.equal(L.toDeadlineInput(clients[2], 2027).businessStartYear, 2024);
  // 個別の提出状況（filings）は推定より優先
  assert.equal(L.toFilingInput({ ...corp, filings: { 'corp-blue': 'na' } }).filed['corp-blue'], 'na');
});

test('.gitignore に実データのファイル名パターンが入っている', () => {
  const gi = fs.readFileSync(path.join(__dirname, '..', '.gitignore'), 'utf8');
  for (const p of ['*.local.json', '*.local.csv', 'data/private/']) assert.ok(gi.includes(p), p);
});

test('サンプル: sample-clients.js と sample-clients.json が同じ内容', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'data', 'sample-clients.js'), 'utf8');
  const sandbox = {};
  new Function('globalThis', src)(sandbox);
  assert.deepEqual(sandbox.SAMPLE_CLIENTS, JSON.parse(sampleText));
});

test('保存: localStorage の偽物で保存・読み込み・削除', () => {
  const store = require('../src/storage.js');
  const m = new Map();
  const fake = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
  assert.deepEqual(store.load(fake), { clients: [], error: null });
  const { clients } = L.fromJson(sampleText);
  assert.equal(store.save(clients, fake), null);
  assert.deepEqual(store.load(fake).clients, clients);
  store.clear(fake);
  assert.equal(store.load(fake).clients.length, 0);
  const broken = { setItem: () => { throw new Error('QuotaExceededError'); } };
  assert.match(store.save(clients, broken), /容量不足/);
});
