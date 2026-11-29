/*
 * 顧問先台帳（データ処理ロジック）
 *
 * 顧問先の基本情報の正規化・入力チェック・JSON/CSV の書き出しと読み込み、
 * 期限エンジン（src/deadlines.js）と届出期限チェッカー（src/filings.js）への入力の変換を行います。
 * 保存（localStorage）やファイルの読み書きは画面側（clients-app.js）で行い、このモジュールは文字列とオブジェクトだけを扱います。
 *
 * ブラウザではグローバル変数 ClientLedger、Node.js では require('./src/clients.js') で使えます。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.ClientLedger = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FORMAT = 'zeirishi-tool/clients';
  var VERSION = 1;

  // 項目の定義: [キー, CSV見出し, 型]
  //   型: text / int / amount（円・整数）/ bool / date / entity / month / status
  var FIELDS = [
    ['id', 'ID', 'text'],
    ['code', '顧問先コード', 'text'],
    ['name', '名称', 'text'],
    ['entityType', '区分', 'entity'],
    ['active', '契約中', 'bool'],
    ['fiscalEndMonth', '決算月', 'month'],
    ['establishedDate', '設立日', 'date'],
    ['businessStartDate', '開業日', 'date'],
    ['corpTaxExtension', '法人税の延長特例', 'bool'],
    ['corpTaxExtensionMonths', '法人税の延長月数', 'int'],
    ['consumptionTaxExtension', '消費税の延長特例', 'bool'],
    ['enterpriseTaxExtension', '事業税の延長（知事承認）', 'bool'],
    ['withholdingSpecial', '源泉の納期の特例', 'bool'],
    ['blueReturn', '青色申告', 'bool'],
    ['consumptionStatus', '消費税の区分', 'status'],
    ['simplifiedTax', '簡易課税', 'bool'],
    ['invoiceRegistered', 'インボイス登録', 'bool'],
    ['invoiceNumber', '登録番号', 'text'],
    ['prevCorpTax', '前期の法人税額', 'amount'],
    ['prevConsumptionTax', '前期の消費税額', 'amount'],
    ['staff', '担当', 'text'],
    ['monthlyFee', '月額顧問報酬', 'amount'],
    ['annualFee', '決算・申告報酬', 'amount'],
    ['memo', 'メモ', 'text'],
    ['updatedAt', '更新日時', 'text'],
  ];

  var ENTITY = { corporation: '法人', individual: '個人' };
  var STATUS = { taxable: '課税事業者', exempt: '免税事業者', unknown: '未確認' };

  function blank() {
    return {
      id: '',
      code: '',
      name: '',
      entityType: 'corporation',
      active: true,
      fiscalEndMonth: 3,
      establishedDate: null,
      businessStartDate: null,
      corpTaxExtension: false,
      corpTaxExtensionMonths: null,
      consumptionTaxExtension: false,
      enterpriseTaxExtension: false,
      withholdingSpecial: false,
      blueReturn: false,
      consumptionStatus: 'unknown',
      simplifiedTax: false,
      invoiceRegistered: false,
      invoiceNumber: '',
      prevCorpTax: null,
      prevConsumptionTax: null,
      staff: '',
      monthlyFee: null,
      annualFee: null,
      memo: '',
      filings: {},
      updatedAt: '',
    };
  }

  // ---------------------------------------------------------------------------
  // 値の変換
  // ---------------------------------------------------------------------------
  function toHalfWidth(s) {
    return String(s).replace(/[０-９]/g, function (c) {
      return String.fromCharCode(c.charCodeAt(0) - 0xfee0);
    });
  }

  function isValidIso(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    var p = v.split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return d.getUTCFullYear() === +p[0] && d.getUTCMonth() + 1 === +p[1] && d.getUTCDate() === +p[2];
  }

  // 文字列（CSV・フォーム）を型に合わせて変換。変換できなければ { error } を返す
  function parseValue(type, raw) {
    var s = raw == null ? '' : String(raw).trim();
    switch (type) {
      case 'text':
        return { value: s };
      case 'bool':
        if (s === '') return { value: false };
        if (/^(1|true|yes|あり|有|○|〇|済|はい)$/i.test(s)) return { value: true };
        if (/^(0|false|no|なし|無|×|いいえ|-)$/i.test(s)) return { value: false };
        return { error: '「あり／なし」で入力してください' };
      case 'int':
      case 'month': {
        if (s === '') return { value: null };
        var n = toHalfWidth(s).replace(/月$/, '');
        if (!/^\d+$/.test(n)) return { error: '整数で入力してください' };
        return { value: Number(n) };
      }
      case 'amount': {
        if (s === '') return { value: null };
        var a = toHalfWidth(s).replace(/[,，\s円]/g, '');
        if (!/^\d+$/.test(a)) return { error: '金額は数字で入力してください' };
        return { value: Number(a) };
      }
      case 'date': {
        if (s === '') return { value: null };
        var d = toHalfWidth(s).replace(/\//g, '-').replace(/^(\d{4})-(\d{1,2})-(\d{1,2})$/, function (_, y, m, dd) {
          return y + '-' + (m.length < 2 ? '0' : '') + m + '-' + (dd.length < 2 ? '0' : '') + dd;
        });
        if (!isValidIso(d)) return { error: '日付は YYYY-MM-DD で入力してください' };
        return { value: d };
      }
      case 'entity':
        if (s === '法人' || s === 'corporation') return { value: 'corporation' };
        if (s === '個人' || s === 'individual') return { value: 'individual' };
        return { error: '「法人」か「個人」で入力してください' };
      case 'status':
        if (s === '') return { value: 'unknown' };
        for (var k in STATUS) if (s === k || s === STATUS[k]) return { value: k };
        return { error: '「課税事業者／免税事業者／未確認」で入力してください' };
      default:
        return { value: s };
    }
  }

  function formatValue(type, v) {
    if (v == null) return '';
    switch (type) {
      case 'bool':
        return v ? 'あり' : '';
      case 'entity':
        return ENTITY[v] || v;
      case 'status':
        return STATUS[v] || v;
      default:
        return String(v);
    }
  }

  // ---------------------------------------------------------------------------
  // 正規化と入力チェック
  // ---------------------------------------------------------------------------
  function normalize(obj) {
    var c = blank();
    if (obj && typeof obj === 'object') {
      Object.keys(c).forEach(function (k) {
        if (obj[k] !== undefined) c[k] = obj[k];
      });
      if (obj.filings && typeof obj.filings === 'object') c.filings = Object.assign({}, obj.filings);
    }
    ['code', 'name', 'staff', 'memo', 'invoiceNumber', 'id'].forEach(function (k) {
      c[k] = c[k] == null ? '' : String(c[k]).trim();
    });
    if (c.entityType === 'individual') {
      c.fiscalEndMonth = 12;
    }
    return c;
  }

  function validate(c) {
    var errors = [];
    if (!c.name) errors.push('名称を入力してください。');
    if (c.entityType !== 'corporation' && c.entityType !== 'individual') errors.push('区分が不正です。');
    if (c.entityType === 'corporation') {
      if (!Number.isInteger(c.fiscalEndMonth) || c.fiscalEndMonth < 1 || c.fiscalEndMonth > 12) {
        errors.push('決算月は1〜12で入力してください。');
      }
      if (c.corpTaxExtensionMonths != null && (!Number.isInteger(c.corpTaxExtensionMonths) || c.corpTaxExtensionMonths < 1 || c.corpTaxExtensionMonths > 4)) {
        errors.push('法人税の延長月数は1〜4で入力してください。');
      }
      if (c.consumptionTaxExtension && !c.corpTaxExtension) {
        errors.push('消費税の延長特例は法人税の延長特例を受けている法人だけが使えます（消法45の2①）。');
      }
    }
    ['establishedDate', 'businessStartDate'].forEach(function (k) {
      if (c[k] != null && !isValidIso(c[k])) errors.push(k + ' は YYYY-MM-DD で入力してください。');
    });
    ['prevCorpTax', 'prevConsumptionTax', 'monthlyFee', 'annualFee'].forEach(function (k) {
      var v = c[k];
      if (v != null && (typeof v !== 'number' || !isFinite(v) || v < 0 || Math.floor(v) !== v)) {
        errors.push(k + ' は0以上の整数（円）で入力してください。');
      }
    });
    if (!STATUS[c.consumptionStatus]) errors.push('消費税の区分が不正です。');
    if (c.invoiceNumber && !/^T\d{13}$/.test(c.invoiceNumber)) {
      errors.push('登録番号は「T + 13桁の数字」で入力してください。');
    }
    return errors;
  }

  function newId(existing) {
    var used = {};
    (existing || []).forEach(function (c) {
      used[c.id] = true;
    });
    var id;
    do {
      id = 'c' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
    } while (used[id]);
    return id;
  }

  // 一覧に追加・更新する（id が同じものを置き換え）。新しい配列を返す
  function upsert(list, client, now) {
    var c = normalize(client);
    var errors = validate(c);
    if (errors.length) {
      var err = new Error(errors.join('\n'));
      err.validationErrors = errors;
      throw err;
    }
    if (!c.id) c.id = newId(list);
    c.updatedAt = now || new Date().toISOString();
    var out = list.filter(function (x) {
      return x.id !== c.id;
    });
    out.push(c);
    return sortClients(out);
  }

  function remove(list, id) {
    return list.filter(function (x) {
      return x.id !== id;
    });
  }

  function sortClients(list) {
    return list.slice().sort(function (a, b) {
      var ka = (a.code || '') + '\u0000' + a.name;
      var kb = (b.code || '') + '\u0000' + b.name;
      return ka < kb ? -1 : ka > kb ? 1 : 0;
    });
  }

  // ---------------------------------------------------------------------------
  // JSON
  // ---------------------------------------------------------------------------
  function toJson(list, now) {
    return JSON.stringify({ format: FORMAT, version: VERSION, exportedAt: now || new Date().toISOString(), clients: list }, null, 2) + '\n';
  }

  // JSON 文字列を読み込む。{ clients, errors } を返す（エラーの行は読み飛ばす）
  function fromJson(text) {
    var data;
    try {
      data = JSON.parse(text);
    } catch (e) {
      return { clients: [], errors: ['JSON として読み込めません: ' + e.message] };
    }
    var arr = Array.isArray(data) ? data : data && Array.isArray(data.clients) ? data.clients : null;
    if (!arr) return { clients: [], errors: ['clients の配列が見つかりません。'] };
    if (data && data.format && data.format !== FORMAT) return { clients: [], errors: ['このツールの書き出したファイルではありません（format: ' + data.format + '）。'] };
    var clients = [];
    var errors = [];
    arr.forEach(function (obj, i) {
      var c = normalize(obj);
      var e = validate(c);
      if (e.length) errors.push((i + 1) + '件目（' + (c.name || '名称なし') + '）: ' + e.join(' '));
      else clients.push(c);
    });
    return { clients: clients, errors: errors };
  }

  // ---------------------------------------------------------------------------
  // CSV
  // ---------------------------------------------------------------------------
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(list) {
    var lines = [FIELDS.map(function (f) { return csvCell(f[1]); }).join(',')];
    list.forEach(function (c) {
      lines.push(FIELDS.map(function (f) { return csvCell(formatValue(f[2], c[f[0]])); }).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  // RFC 4180 形式の CSV を2次元配列にする
  function parseCsv(text) {
    var rows = [];
    var row = [];
    var cell = '';
    var q = false;
    var s = String(text).replace(/^﻿/, '');
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (q) {
        if (ch === '"') {
          if (s[i + 1] === '"') {
            cell += '"';
            i++;
          } else q = false;
        } else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') {
        row.push(cell);
        cell = '';
      } else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && s[i + 1] === '\n') i++;
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else cell += ch;
    }
    if (cell !== '' || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.filter(function (r) {
      return r.some(function (c) { return c.trim() !== ''; });
    });
  }

  // CSV 文字列を読み込む。見出しは FIELDS の見出し（日本語）かキー（英字）。知らない列は無視
  function fromCsv(text) {
    var rows = parseCsv(text);
    if (!rows.length) return { clients: [], errors: ['CSV が空です。'] };
    var header = rows[0].map(function (h) { return h.trim(); });
    var map = header.map(function (h) {
      for (var i = 0; i < FIELDS.length; i++) if (FIELDS[i][1] === h || FIELDS[i][0] === h) return FIELDS[i];
      return null;
    });
    if (map.indexOf(null) === header.length || !map.some(function (f) { return f && f[0] === 'name'; })) {
      return { clients: [], errors: ['見出し行に「名称」がありません。'] };
    }
    var clients = [];
    var errors = [];
    rows.slice(1).forEach(function (r, i) {
      var obj = {};
      var rowErrors = [];
      map.forEach(function (f, j) {
        if (!f) return;
        var p = parseValue(f[2], r[j]);
        if (p.error) rowErrors.push(f[1] + ': ' + p.error);
        else obj[f[0]] = p.value;
      });
      var c = normalize(obj);
      rowErrors = rowErrors.concat(validate(c));
      if (rowErrors.length) errors.push((i + 2) + '行目（' + (c.name || '名称なし') + '）: ' + rowErrors.join(' '));
      else clients.push(c);
    });
    return { clients: clients, errors: errors };
  }

  // 読み込んだ顧問先を既存の一覧に合わせる。id（なければ顧問先コード）が同じものは置き換え、それ以外は追加
  function merge(list, imported, now) {
    var out = list.slice();
    var added = 0;
    var updated = 0;
    imported.forEach(function (c) {
      var idx = -1;
      for (var i = 0; i < out.length; i++) {
        if ((c.id && out[i].id === c.id) || (!c.id && c.code && out[i].code === c.code)) {
          idx = i;
          break;
        }
      }
      var copy = normalize(c);
      if (idx >= 0) {
        copy.id = out[idx].id;
        out[idx] = copy;
        updated++;
      } else {
        if (!copy.id) copy.id = newId(out);
        out.push(copy);
        added++;
      }
      if (!copy.updatedAt) copy.updatedAt = now || new Date().toISOString();
    });
    return { clients: sortClients(out), added: added, updated: updated };
  }

  // ---------------------------------------------------------------------------
  // 他のツールへの入力
  // ---------------------------------------------------------------------------

  // 期限エンジン（DeadlineEngine.computeDeadlines）の入力
  function toDeadlineInput(c, year) {
    var input = {
      entityType: c.entityType,
      year: year,
      withholdingSpecial: !!c.withholdingSpecial,
      prevConsumptionTax: c.consumptionStatus === 'exempt' ? null : c.prevConsumptionTax,
    };
    if (c.entityType === 'corporation') {
      input.fiscalEndMonth = c.fiscalEndMonth;
      input.corpTaxExtension = !!c.corpTaxExtension;
      if (c.corpTaxExtension && c.corpTaxExtensionMonths) input.corpTaxExtensionMonths = c.corpTaxExtensionMonths;
      input.consumptionTaxExtension = !!c.consumptionTaxExtension;
      input.enterpriseTaxExtension = !!c.enterpriseTaxExtension;
      input.prevCorpTax = c.prevCorpTax;
      if (c.establishedDate) input.establishedDate = c.establishedDate;
    } else if (c.businessStartDate) {
      input.businessStartYear = Number(c.businessStartDate.slice(0, 4));
    }
    return input;
  }

  // 届出期限チェッカー（FilingEngine.computeFilings）の入力。台帳の状況から「提出済」を推定する
  function toFilingInput(c) {
    var filed = {};
    if (c.blueReturn) {
      filed['corp-blue'] = 'filed';
      filed['ind-blue'] = 'filed';
    }
    if (c.simplifiedTax) filed['consumption-simplified'] = 'filed';
    if (c.invoiceRegistered) filed['invoice-registration'] = 'filed';
    if (c.withholdingSpecial) filed['withholding-special'] = 'filed';
    if (c.corpTaxExtension) filed['corp-extension'] = 'filed';
    if (c.consumptionTaxExtension) filed['consumption-tax-extension'] = 'filed';
    if (c.consumptionStatus === 'taxable') filed['consumption-taxable-election'] = 'na';
    if (c.consumptionStatus !== 'exempt' || c.invoiceRegistered) filed['consumption-taxable-election-stop'] = 'na';
    if (!c.simplifiedTax) filed['consumption-simplified-stop'] = 'na';
    if (!c.corpTaxExtension) filed['consumption-tax-extension'] = 'na';
    Object.keys(c.filings || {}).forEach(function (k) {
      filed[k] = c.filings[k];
    });
    var input = { entityType: c.entityType, filed: filed };
    if (c.entityType === 'corporation') {
      input.fiscalEndMonth = c.fiscalEndMonth;
      if (c.establishedDate) input.establishedDate = c.establishedDate;
      input.corpTaxExtension = !!c.corpTaxExtension;
      if (c.corpTaxExtension && c.corpTaxExtensionMonths) input.corpTaxExtensionMonths = c.corpTaxExtensionMonths;
    } else if (c.businessStartDate) {
      input.businessStartDate = c.businessStartDate;
    }
    return input;
  }

  return {
    FORMAT: FORMAT,
    VERSION: VERSION,
    FIELDS: FIELDS,
    ENTITY: ENTITY,
    STATUS: STATUS,
    blank: blank,
    normalize: normalize,
    validate: validate,
    parseValue: parseValue,
    upsert: upsert,
    remove: remove,
    toJson: toJson,
    fromJson: fromJson,
    toCsv: toCsv,
    parseCsv: parseCsv,
    fromCsv: fromCsv,
    merge: merge,
    toDeadlineInput: toDeadlineInput,
    toFilingInput: toFilingInput,
  };
});
