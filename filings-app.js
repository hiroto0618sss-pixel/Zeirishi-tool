// 届出期限チェッカーの画面。計算はすべて src/filings.js（FilingEngine）に任せる。
(function () {
  'use strict';

  var engine = window.FilingEngine;
  var holidays = window.JP_HOLIDAYS;
  var form = document.getElementById('form');
  var csvButton = document.getElementById('csvButton');
  var errorsEl = document.getElementById('errors');
  var resultEl = document.getElementById('result');
  var last = null;

  var select = document.getElementById('fiscalEndMonth');
  for (var m = 1; m <= 12; m++) {
    var opt = document.createElement('option');
    opt.value = String(m);
    opt.textContent = m + '月';
    if (m === 3) opt.selected = true;
    select.appendChild(opt);
  }
  var today = new Date();
  form.asOf.value = today.getFullYear() + '-' + String(today.getMonth() + 1).padStart(2, '0') + '-' +
    String(today.getDate()).padStart(2, '0');

  function entityType() {
    return form.querySelector('input[name="entityType"]:checked').value;
  }

  function updateVisibility() {
    document.getElementById('corpFields').hidden = entityType() !== 'corporation';
    document.getElementById('indFields').hidden = entityType() !== 'individual';
    form.corpTaxExtensionMonths.disabled = !form.corpTaxExtension.checked;
  }

  function readInput() {
    var input = { entityType: entityType() };
    if (form.payrollStartDate.value) input.payrollStartDate = form.payrollStartDate.value;
    if (input.entityType === 'corporation') {
      input.fiscalEndMonth = Number(form.fiscalEndMonth.value);
      if (form.establishedDate.value) input.establishedDate = form.establishedDate.value;
      input.corpTaxExtension = form.corpTaxExtension.checked;
      if (input.corpTaxExtension) input.corpTaxExtensionMonths = Number(form.corpTaxExtensionMonths.value);
      if (form.shareholdersMeetingDate.value) input.shareholdersMeetingDate = form.shareholdersMeetingDate.value;
    } else if (form.businessStartDate.value) {
      input.businessStartDate = form.businessStartDate.value;
    }
    return input;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    var p = iso.split('-');
    var wd = '日月火水木金土'.charAt(new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay());
    return p[0] + '/' + Number(p[1]) + '/' + Number(p[2]) + '（' + wd + '）';
  }

  function table(items) {
    var t = document.createElement('table');
    var head = ['提出期限', '届出', '期限の定め', '効力', '根拠条文', '休日', '備考'];
    var thead = t.createTHead().insertRow();
    head.forEach(function (h) {
      var th = document.createElement('th');
      th.scope = 'col';
      th.textContent = h;
      thead.appendChild(th);
    });
    var tbody = t.createTBody();
    items.forEach(function (f) {
      var tr = tbody.insertRow();
      function cell(text, cls) {
        var td = tr.insertCell();
        if (cls) td.className = cls;
        td.textContent = text;
        return td;
      }
      cell(formatDate(f.dueDate), 'date');
      var nameTd = cell(f.name, 'procedure');
      var small = document.createElement('div');
      small.className = 'hint';
      small.textContent = f.tax + (f.when ? '／' + f.when : '');
      nameTd.appendChild(small);
      cell(f.deadlineText, 'period');
      cell(f.effective, 'period');
      cell(f.basis, 'basis');
      cell(engine.LABELS.holiday[f.holiday], 'basis');
      cell(f.note, 'note');
    });
    return t;
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var input = readInput();
    try {
      last = engine.computeFilings(input, { holidays: holidays, asOf: form.asOf.value });
    } catch (err) {
      errorsEl.textContent = err.message;
      errorsEl.hidden = false;
      resultEl.hidden = true;
      csvButton.disabled = true;
      return;
    }
    errorsEl.hidden = true;
    var sw = document.getElementById('startupWrap');
    sw.textContent = '';
    document.getElementById('startupTitle').hidden = last.startup.length === 0;
    if (last.startup.length) sw.appendChild(table(last.startup));
    document.getElementById('periodicTitle').textContent =
      '事業年度ごとの届出（当期 ' + last.current.label + '／翌期 ' + last.next.label + '）';
    var pw = document.getElementById('periodicWrap');
    pw.textContent = '';
    pw.appendChild(table(last.periodic));
    resultEl.hidden = false;
    csvButton.disabled = false;
  });

  form.addEventListener('change', function () {
    updateVisibility();
    csvButton.disabled = true;
  });

  csvButton.addEventListener('click', function () {
    if (!last) return;
    var blob = new Blob(['﻿' + engine.toCsv(last.startup.concat(last.periodic))], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'filings_' + form.asOf.value + '.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
  });

  updateVisibility();
})();
