// 顧問先台帳の画面。データ処理は src/clients.js（ClientLedger）、保存は src/storage.js（ClientStore）。
(function () {
  'use strict';

  var L = window.ClientLedger;
  var store = window.ClientStore;
  var clients = [];
  var editingId = null;

  var form = document.getElementById('form');
  var rowsEl = document.getElementById('rows');
  var messageEl = document.getElementById('message');
  var errorsEl = document.getElementById('errors');
  var formErrorsEl = document.getElementById('formErrors');
  var filterEl = document.getElementById('filter');
  var showInactiveEl = document.getElementById('showInactive');

  var monthSel = form.fiscalEndMonth;
  for (var m = 1; m <= 12; m++) {
    var o = document.createElement('option');
    o.value = String(m);
    o.textContent = m + '月';
    monthSel.appendChild(o);
  }

  function show(el, text) {
    el.textContent = text || '';
    el.hidden = !text;
  }

  function persist() {
    var err = store.save(clients);
    show(errorsEl, err);
  }

  function yen(v) {
    return v == null ? '—' : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function statusText(c) {
    var parts = [];
    if (c.blueReturn) parts.push('青色');
    parts.push(L.STATUS[c.consumptionStatus] || '');
    if (c.simplifiedTax) parts.push('簡易課税');
    if (c.invoiceRegistered) parts.push('インボイス登録');
    if (c.withholdingSpecial) parts.push('納期の特例');
    return parts.filter(Boolean).join('・');
  }

  function extText(c) {
    if (c.entityType !== 'corporation') return '—';
    var p = [];
    if (c.corpTaxExtension) p.push('法人税+' + (c.corpTaxExtensionMonths || 1));
    if (c.consumptionTaxExtension) p.push('消費税+1');
    if (c.enterpriseTaxExtension) p.push('事業税');
    return p.join('・') || 'なし';
  }

  function render() {
    var q = filterEl.value.trim();
    var list = clients.filter(function (c) {
      if (!showInactiveEl.checked && !c.active) return false;
      if (!q) return true;
      return [c.code, c.name, c.staff, c.memo].join(' ').indexOf(q) >= 0;
    });
    rowsEl.textContent = '';
    list.forEach(function (c) {
      var tr = rowsEl.insertRow();
      tr.className = 'clickable' + (c.active ? '' : ' inactive');
      tr.tabIndex = 0;
      [
        c.code,
        c.name,
        L.ENTITY[c.entityType],
        c.entityType === 'corporation' ? c.fiscalEndMonth + '月' : '12月（暦年）',
        extText(c),
        statusText(c),
        c.staff,
        yen(c.monthlyFee) + '／' + yen(c.annualFee),
        c.memo,
      ].forEach(function (t, i) {
        var td = tr.insertCell();
        td.textContent = t || '';
        if (i === 8) td.className = 'note';
        else if (i === 0 || i === 2 || i === 3 || i === 7) td.className = 'nowrap';
      });
      tr.addEventListener('click', function () { openForm(c); });
      tr.addEventListener('keydown', function (e) { if (e.key === 'Enter') openForm(c); });
    });
    var active = clients.filter(function (c) { return c.active; });
    var monthly = active.reduce(function (s, c) { return s + (c.monthlyFee || 0); }, 0);
    var annual = active.reduce(function (s, c) { return s + (c.annualFee || 0); }, 0);
    document.getElementById('summary').textContent =
      '登録 ' + clients.length + '件（契約中 ' + active.length + '件）／契約中の報酬合計: 月額 ' + yen(monthly) +
      '円（年換算 ' + yen(monthly * 12) + '円）＋決算・申告 ' + yen(annual) + '円';
  }

  function updateFormVisibility() {
    var corp = form.querySelector('input[name="entityType"]:checked').value === 'corporation';
    Array.prototype.forEach.call(document.querySelectorAll('.corp-only'), function (el) { el.hidden = !corp; });
    Array.prototype.forEach.call(document.querySelectorAll('.ind-only'), function (el) { el.hidden = corp; });
    form.corpTaxExtensionMonths.disabled = !form.corpTaxExtension.checked;
  }

  function openForm(c) {
    var data = c ? c : L.blank();
    editingId = c ? c.id : null;
    document.getElementById('formTitle').textContent = c ? '顧問先の編集: ' + c.name : '顧問先の新規登録';
    document.getElementById('deleteButton').hidden = !c;
    L.FIELDS.forEach(function (f) {
      var el = form.elements[f[0]];
      if (!el) return;
      var v = data[f[0]];
      if (f[0] === 'entityType') {
        form.querySelector('input[name="entityType"][value="' + v + '"]').checked = true;
      } else if (f[2] === 'bool') {
        el.checked = !!v;
      } else {
        el.value = v == null ? (f[0] === 'corpTaxExtensionMonths' ? '1' : '') : String(v);
      }
    });
    show(formErrorsEl, '');
    form.hidden = false;
    updateFormVisibility();
    form.name.focus();
  }

  function readForm() {
    var obj = { id: editingId || '' };
    var errors = [];
    var existing = clients.find(function (c) { return c.id === editingId; });
    if (existing) obj.filings = existing.filings;
    L.FIELDS.forEach(function (f) {
      var key = f[0];
      if (key === 'id' || key === 'updatedAt') return;
      var el = form.elements[key];
      if (!el) return;
      var raw;
      if (key === 'entityType') raw = form.querySelector('input[name="entityType"]:checked').value;
      else if (f[2] === 'bool') raw = el.checked ? 'あり' : 'なし';
      else raw = el.value;
      var p = L.parseValue(f[2], raw);
      if (p.error) errors.push(f[1] + ': ' + p.error);
      else obj[key] = p.value;
    });
    if (!obj.corpTaxExtension) obj.corpTaxExtensionMonths = null;
    if (obj.entityType === 'individual') {
      obj.establishedDate = null;
      obj.corpTaxExtension = obj.consumptionTaxExtension = obj.enterpriseTaxExtension = false;
      obj.corpTaxExtensionMonths = null;
    } else {
      obj.businessStartDate = null;
    }
    return { obj: obj, errors: errors };
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var r = readForm();
    if (r.errors.length) return show(formErrorsEl, r.errors.join('\n'));
    try {
      clients = L.upsert(clients, r.obj);
    } catch (err) {
      return show(formErrorsEl, err.message);
    }
    persist();
    form.hidden = true;
    show(messageEl, '保存しました: ' + r.obj.name);
    render();
  });

  form.addEventListener('change', updateFormVisibility);
  document.getElementById('cancelButton').addEventListener('click', function () { form.hidden = true; });
  document.getElementById('deleteButton').addEventListener('click', function () {
    var c = clients.find(function (x) { return x.id === editingId; });
    if (!c || !window.confirm('「' + c.name + '」を削除しますか？（元に戻せません）')) return;
    clients = L.remove(clients, editingId);
    persist();
    form.hidden = true;
    show(messageEl, '削除しました: ' + c.name);
    render();
  });
  document.getElementById('newButton').addEventListener('click', function () { openForm(null); });
  filterEl.addEventListener('input', render);
  showInactiveEl.addEventListener('change', render);

  function today() {
    var d = new Date();
    return d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
  }

  function download(text, name, type) {
    var blob = new Blob([text], { type: type });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  }

  // ファイル名は .gitignore 済みのパターン（*.local.json / *.local.csv）
  document.getElementById('exportJson').addEventListener('click', function () {
    download(L.toJson(clients), 'clients_' + today() + '.local.json', 'application/json');
  });
  document.getElementById('exportCsv').addEventListener('click', function () {
    download('﻿' + L.toCsv(clients), 'clients_' + today() + '.local.csv', 'text/csv;charset=utf-8');
  });

  function applyImport(r, label) {
    var merged = L.merge(clients, r.clients);
    clients = merged.clients;
    persist();
    render();
    show(messageEl, label + ': 追加 ' + merged.added + '件・更新 ' + merged.updated + '件');
    show(errorsEl, r.errors.length ? '読み込めなかった行があります:\n' + r.errors.join('\n') : '');
  }

  document.getElementById('importFile').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var text = String(reader.result);
      var isCsv = /\.csv$/i.test(file.name) || /^﻿?[^{[]/.test(text.trim());
      applyImport(isCsv ? L.fromCsv(text) : L.fromJson(text), file.name + ' を読み込みました');
      e.target.value = '';
    };
    reader.readAsText(file, 'utf-8');
  });

  document.getElementById('loadSample').addEventListener('click', function () {
    applyImport(L.fromJson(JSON.stringify(window.SAMPLE_CLIENTS)), '架空のサンプルを読み込みました');
  });

  document.getElementById('clearAll').addEventListener('click', function () {
    if (!clients.length || !window.confirm('台帳のデータをすべて削除しますか？（先にJSONで書き出しておくことをおすすめします）')) return;
    clients = [];
    store.clear();
    render();
    show(messageEl, 'すべて削除しました。');
  });

  var loaded = store.load();
  clients = loaded.clients;
  show(errorsEl, loaded.error);
  render();
})();
