// 期限ダッシュボードの画面。集計は src/dashboard.js（Dashboard）。
(function () {
  'use strict';

  var D = window.Dashboard;
  var store = window.ClientStore;
  var holidays = window.JP_HOLIDAYS;
  var form = document.getElementById('form');
  var errorsEl = document.getElementById('errors');
  var csvButton = document.getElementById('csvButton');
  var lastRows = null;

  var loaded = store.load();
  var clients = loaded.clients;

  var today = new Date();
  form.asOf.value = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' +
    String(today.getDate()).padStart(2, '0');

  var staffs = {};
  clients.forEach(function (c) { if (c.staff) staffs[c.staff] = true; });
  Object.keys(staffs).sort().forEach(function (s) {
    var o = document.createElement('option');
    o.value = o.textContent = s;
    form.staff.appendChild(o);
  });

  function formatDate(iso) {
    var p = iso.split('-');
    var wd = '日月火水木金土'.charAt(new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay());
    return Number(p[1]) + '/' + Number(p[2]) + '（' + wd + '）';
  }

  function label(iso) {
    return Number(iso.slice(0, 4)) + '年' + Number(iso.slice(5, 7)) + '月';
  }

  function daysText(r) {
    if (r.daysLeft === 0) return '今日';
    return r.daysLeft > 0 ? 'あと' + r.daysLeft + '日' : r.daysLeft * -1 + '日前';
  }

  function table(rows) {
    if (!rows.length) {
      var p = document.createElement('p');
      p.className = 'hint';
      p.textContent = '該当する期限はありません。';
      return p;
    }
    var t = document.createElement('table');
    var head = t.createTHead().insertRow();
    ['期限日', '顧問先', '税目', '手続・届出', '対象期間・効力', '根拠条文', '備考'].forEach(function (h) {
      var th = document.createElement('th');
      th.scope = 'col';
      th.textContent = h;
      head.appendChild(th);
    });
    var body = t.createTBody();
    rows.forEach(function (r) {
      var tr = body.insertRow();
      if (r.overdue) tr.className = 'passed';
      else if (r.urgent) tr.className = 'urgent';
      function cell(text, cls) {
        var td = tr.insertCell();
        if (cls) td.className = cls;
        td.textContent = text || '';
        return td;
      }
      var d = cell(formatDate(r.dueDate), 'date nowrap');
      var small = document.createElement('div');
      small.className = 'hint';
      small.textContent = daysText(r);
      d.appendChild(small);
      var n = cell((r.code ? r.code + ' ' : '') + r.name);
      if (r.staff) {
        var s = document.createElement('div');
        s.className = 'hint';
        s.textContent = '担当: ' + r.staff;
        n.appendChild(s);
      }
      cell(r.tax + (r.kind === 'filing' ? '（届出）' : ''), 'tax');
      cell(r.procedure, 'procedure');
      cell(r.period, 'period');
      cell(r.basis, 'basis');
      cell(r.note, 'note');
    });
    return t;
  }

  function put(id, node) {
    var el = document.getElementById(id);
    el.textContent = '';
    el.appendChild(node);
  }

  function run() {
    errorsEl.hidden = true;
    if (!clients.length) {
      document.getElementById('empty').hidden = false;
      document.getElementById('result').hidden = true;
      if (loaded.error) { errorsEl.textContent = loaded.error; errorsEl.hidden = false; }
      return;
    }
    var soonDays = Number(form.soonDays.value) || 14;
    var list = form.staff.value ? clients.filter(function (c) { return c.staff === form.staff.value; }) : clients;
    var d;
    try {
      d = D.buildDashboard(list, {
        holidays: holidays,
        asOf: form.asOf.value,
        soonDays: soonDays,
        includeOptionalFilings: form.includeOptional.checked,
      });
    } catch (e) {
      errorsEl.textContent = e.message;
      errorsEl.hidden = false;
      return;
    }
    var hide = form.hidePassed.checked;
    function vis(rows) { return hide ? rows.filter(function (r) { return !r.overdue; }) : rows; }
    document.getElementById('soonTitle').textContent = '期限が近いもの（' + soonDays + '日以内・' + d.soon.length + '件）';
    put('soonWrap', table(d.soon));
    var thisRows = vis(d.thisMonth);
    var nextRows = vis(d.nextMonth);
    document.getElementById('thisTitle').textContent = '今月（' + label(d.range.from) + '）の期限（' + thisRows.length + '件）';
    put('thisWrap', table(thisRows));
    document.getElementById('nextTitle').textContent = '来月（' + label(d.range.nextFrom) + '）の期限（' + nextRows.length + '件）';
    put('nextWrap', table(nextRows));
    var notes = d.errors.map(function (e) { return '計算できませんでした: ' + e; }).concat(d.warnings);
    var ul = document.getElementById('warnings');
    ul.textContent = '';
    notes.forEach(function (w) { var li = document.createElement('li'); li.textContent = w; ul.appendChild(li); });
    document.getElementById('warnPanel').hidden = notes.length === 0;
    document.getElementById('empty').hidden = true;
    document.getElementById('result').hidden = false;
    lastRows = vis(d.rows);
    csvButton.disabled = false;
  }

  form.addEventListener('submit', function (e) { e.preventDefault(); run(); });
  form.addEventListener('change', run);

  csvButton.addEventListener('click', function () {
    if (!lastRows) return;
    var blob = new Blob(['﻿' + D.toCsv(lastRows)], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    // 顧問先名を含むため .gitignore 済みの名前にする
    a.download = 'dashboard_' + form.asOf.value + '.local.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  });

  run();
})();
