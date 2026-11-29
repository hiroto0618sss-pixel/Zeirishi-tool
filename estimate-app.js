// 報酬見積もりの画面。計算は src/estimate.js（FeeEstimate）。
(function () {
  'use strict';

  var E = window.FeeEstimate;
  var KEY = 'zeirishi-tool.fee-schedule.v1';
  var form = document.getElementById('form');
  var errorsEl = document.getElementById('errors');
  var schedule = null;
  var last = null;

  function show(el, text) {
    el.textContent = text || '';
    el.hidden = !text;
  }

  function loadSchedule() {
    try {
      var saved = localStorage.getItem(KEY);
      if (saved) {
        var s = JSON.parse(saved);
        if (!E.validateSchedule(s).length) return s;
      }
    } catch (e) { /* 保存できない環境ではサンプルを使う */ }
    return JSON.parse(JSON.stringify(window.SAMPLE_FEE_SCHEDULE));
  }

  function applySchedule(s) {
    schedule = s;
    document.getElementById('scheduleName').textContent = s.name || '料金表';
    document.getElementById('scheduleNote').textContent = s.note || '';
    var visit = form.visit;
    visit.textContent = '';
    s.monthly.visit.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v.key;
      o.textContent = v.label + '（' + v.percent + '％）';
      visit.appendChild(o);
    });
    var box = document.getElementById('optionRows');
    box.textContent = '';
    (s.options || []).forEach(function (o) {
      var row = document.createElement('div');
      row.className = 'row';
      var label = document.createElement('label');
      label.className = 'label';
      label.htmlFor = 'opt-' + o.key;
      label.textContent = o.label;
      var input = document.createElement('input');
      input.type = 'number';
      input.min = '0';
      input.value = '0';
      input.id = 'opt-' + o.key;
      input.dataset.key = o.key;
      input.className = 'num-short';
      var unit = document.createElement('span');
      unit.className = 'unit';
      unit.textContent = o.unitLabel + '（' + E.PER[o.per] + '・' + (o.base != null ? '基本' + o.base.toLocaleString('ja-JP') + '円＋' : '') + o.price.toLocaleString('ja-JP') + '円）';
      row.appendChild(label);
      row.appendChild(input);
      row.appendChild(unit);
      if (o.key === 'consumptionTax') {
        var c = document.createElement('label');
        c.className = 'choice';
        c.innerHTML = '<input type="checkbox" id="simplified"> 簡易課税';
        row.appendChild(c);
      }
      box.appendChild(row);
    });
  }

  function yen(n) {
    return n.toLocaleString('ja-JP') + '円';
  }

  function today() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function addDays(iso, n) {
    var p = iso.split('-');
    var d = new Date(+p[0], +p[1] - 1, +p[2] + n);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var options = {};
    Array.prototype.forEach.call(document.querySelectorAll('#optionRows input[data-key]'), function (el) {
      options[el.dataset.key] = Math.max(0, Math.floor(Number(el.value) || 0));
    });
    var simp = document.getElementById('simplified');
    if (simp && simp.checked) options.simplified = true;
    var revenue = Number(String(form.revenue.value).replace(/[,，\s円]/g, '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); }));
    try {
      last = E.estimate(schedule, {
        entityType: form.querySelector('input[name="entityType"]:checked').value,
        revenue: form.revenue.value === '' ? NaN : revenue,
        visit: form.visit.value,
        options: options,
        withholding: form.withholding.checked,
        discountPercent: Number(form.discount.value) || 0,
      });
    } catch (err) {
      show(errorsEl, err.message);
      document.getElementById('quote').hidden = true;
      return;
    }
    show(errorsEl, '');
    render();
  });

  function render() {
    document.getElementById('qClient').textContent = form.clientName.value || '（宛名）';
    var d = today();
    document.getElementById('qDate').textContent = '作成日: ' + d;
    document.getElementById('qValid').textContent = '有効期限: ' + addDays(d, schedule.validDays || 30);
    var iss = schedule.issuer || {};
    document.getElementById('qIssuer').textContent = (iss.name || '') + (iss.registrationNumber ? '（登録番号 ' + iss.registrationNumber + '）' : '');
    var rows = document.getElementById('qRows');
    rows.textContent = '';
    last.lines.forEach(function (l) {
      var tr = rows.insertRow();
      [E.PER[l.per], l.label, l.quantity + ' ' + l.unitLabel, yen(l.unitPrice), yen(l.amount), l.note].forEach(function (t, i) {
        var td = tr.insertCell();
        td.textContent = t;
        if (i === 3 || i === 4) td.className = 'num-cell';
        if (i === 5) td.className = 'note';
      });
    });
    var inv = document.getElementById('qInvoices');
    inv.textContent = '';
    last.invoices.forEach(function (v) {
      if (!v.amount) return;
      var tr = inv.insertRow();
      [v.label, yen(v.amount), yen(v.tax), yen(v.total), form.withholding.checked ? yen(v.withholding) : '—', yen(v.received)].forEach(function (t, i) {
        var td = tr.insertCell();
        td.textContent = t;
        if (i > 0) td.className = 'num-cell';
      });
    });
    document.getElementById('qTotals').textContent =
      '年額（税抜） ' + yen(last.yearlyTotal) + '（税込 ' + yen(last.yearlyTotal + last.yearlyTax) + '）' +
      (last.onceTotal ? '／初年度合計（税抜） ' + yen(last.firstYearTotal) : '');
    var notes = document.getElementById('qNotes');
    notes.textContent = '';
    last.notes.forEach(function (n) { var li = document.createElement('li'); li.textContent = n; notes.appendChild(li); });
    document.getElementById('quote').hidden = false;
    document.getElementById('printButton').disabled = false;
    document.getElementById('csvButton').disabled = false;
  }

  function download(text, name, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type }));
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  }

  document.getElementById('printButton').addEventListener('click', function () { window.print(); });
  document.getElementById('csvButton').addEventListener('click', function () {
    if (last) download('﻿' + E.toCsv(last), 'estimate_' + today() + '.local.csv', 'text/csv;charset=utf-8');
  });
  document.getElementById('downloadSchedule').addEventListener('click', function () {
    download(JSON.stringify(schedule, null, 2) + '\n', 'fee-schedule.local.json', 'application/json');
  });
  document.getElementById('resetSchedule').addEventListener('click', function () {
    try { localStorage.removeItem(KEY); } catch (e) { /* 何もしない */ }
    applySchedule(JSON.parse(JSON.stringify(window.SAMPLE_FEE_SCHEDULE)));
  });
  document.getElementById('scheduleFile').addEventListener('change', function (e) {
    var file = e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      var s;
      try { s = JSON.parse(String(reader.result)); } catch (err) { return show(errorsEl, '料金表を JSON として読み込めません: ' + err.message); }
      var errs = E.validateSchedule(s);
      if (errs.length) return show(errorsEl, errs.join('\n'));
      try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (err) { /* 保存できなくても今回は使う */ }
      applySchedule(s);
      show(errorsEl, '');
      e.target.value = '';
    };
    reader.readAsText(file, 'utf-8');
  });

  applySchedule(loadSchedule());
})();
