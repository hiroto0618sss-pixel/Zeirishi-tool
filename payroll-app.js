// 源泉徴収・年末調整の画面。計算は src/withholding.js（WithholdingTax）と src/nenmatsu.js（Nenmatsu）。
(function () {
  'use strict';

  var data = window.PAYROLL_DATA;
  var W = window.WithholdingTax;
  var N = window.Nenmatsu;

  function yen(n) {
    return n.toLocaleString('ja-JP') + '円';
  }

  function parseAmount(raw, label, errors, required) {
    var s = String(raw || '').replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); }).replace(/[,，\s円]/g, '');
    if (s === '') {
      if (required) errors.push(label + 'を入力してください。');
      return 0;
    }
    if (!/^\d+$/.test(s)) {
      errors.push(label + 'は数字で入力してください。');
      return 0;
    }
    return Number(s);
  }

  function show(el, text) {
    el.textContent = text || '';
    el.hidden = !text;
  }

  // ---- 月額表 ----
  var mForm = document.getElementById('mForm');
  var years = Object.keys(data.withholding).sort();
  var thisYear = String(new Date().getFullYear());
  years.forEach(function (y) {
    var o = document.createElement('option');
    o.value = y;
    o.textContent = '令和' + (Number(y) - 2018) + '年分（' + y + '年）';
    if (y === thisYear) o.selected = true;
    mForm.year.appendChild(o);
  });
  document.getElementById('sources').textContent = years.map(function (y) {
    return data.withholding[y].source + '（' + data.withholding[y].importedAt + ' 取込）';
  }).join('、');
  function updateTitle() {
    document.getElementById('mTitle').textContent = data.withholding[mForm.year.value].title;
  }
  mForm.year.addEventListener('change', updateTitle);
  updateTitle();

  mForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var errors = [];
    var amount = parseAmount(mForm.amount.value, '給与等の金額', errors, true);
    var column = mForm.querySelector('input[name="column"]:checked').value;
    var deps = Number(mForm.dependents.value) || 0;
    var res = document.getElementById('mResult');
    show(document.getElementById('mErrors'), errors.join('\n'));
    if (errors.length) { res.textContent = ''; return; }
    var r = W.monthlyTax(data.withholding[mForm.year.value], amount, column === 'otsu' ? { column: 'otsu', secondaryDependents: deps } : { column: 'kou', dependents: deps });
    res.textContent = '源泉徴収税額: ' + yen(r.tax) + '（' + (column === 'otsu' ? '乙欄' : '甲欄・扶養親族等' + deps + '人') + '／' + r.how + '）';
  });

  // ---- 年末調整 ----
  var nForm = document.getElementById('nForm');
  var nYear = Object.keys(data.nenmatsu).sort().pop();
  var nData = data.nenmatsu[nYear];
  document.getElementById('nYearLabel').textContent = '令和' + (Number(nYear) - 2018) + '年分';

  function int(name) {
    return Math.max(0, Math.floor(Number(nForm[name].value) || 0));
  }

  nForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var errors = [];
    var input = {
      salary: parseAmount(nForm.salary.value, '給与・賞与の総額', errors, true),
      withheld: parseAmount(nForm.withheld.value, '徴収済みの税額', errors),
      otherIncome: parseAmount(nForm.otherIncome.value, '給与以外の所得', errors),
      incomeAdjustment: nForm.incomeAdjustment.checked,
      socialInsurance: parseAmount(nForm.socialInsurance.value, '社会保険料等', errors),
      smallBusinessMutualAid: parseAmount(nForm.smallBusinessMutualAid.value, '小規模企業共済等掛金', errors),
      lifeInsuranceDeduction: parseAmount(nForm.lifeInsuranceDeduction.value, '生命保険料控除額', errors),
      earthquakeInsuranceDeduction: parseAmount(nForm.earthquakeInsuranceDeduction.value, '地震保険料控除額', errors),
      spouse: { has: nForm.spouseHas.checked, income: parseAmount(nForm.spouseIncome.value, '配偶者の合計所得金額', errors), elderly: nForm.spouseElderly.checked },
      dependents: { general: int('depGeneral'), specific: int('depSpecific'), elderly: int('depElderly'), elderlyCohabitingParent: int('depParent') },
      specificRelativeIncomes: String(nForm.specificRelatives.value || '').split(/\s+/).filter(Boolean).map(function (v) {
        return parseAmount(v, '特定親族の合計所得金額', errors);
      }),
      disability: { self: nForm.disSelf.value, general: int('disGeneral'), special: int('disSpecial'), cohabitingSpecial: int('disCohab') },
      widow: nForm.widow.checked,
      singleParent: nForm.singleParent.checked,
      workingStudent: nForm.workingStudent.checked,
      housingLoanCredit: parseAmount(nForm.housingLoanCredit.value, '住宅借入金等特別控除額', errors),
    };
    var resultEl = document.getElementById('nResult');
    if (!errors.length) {
      try {
        var r = N.calculate(input, nData.params, nData.table);
      } catch (err) {
        errors.push(err.message);
      }
    }
    show(document.getElementById('nErrors'), errors.join('\n'));
    if (errors.length) { resultEl.hidden = true; return; }
    document.getElementById('nSummary').textContent =
      '年調年税額 ' + yen(r.annualTax) + '／徴収済み ' + yen(r.withheld) + ' → ' +
      (r.refund ? '超過額（還付） ' + yen(r.refund) : r.shortage ? '不足額（徴収） ' + yen(r.shortage) : '過不足なし');
    var tbody = document.getElementById('nRows');
    tbody.textContent = '';
    function row(label, amount, basis, cls) {
      var tr = tbody.insertRow();
      if (cls) tr.className = cls;
      [label, yen(amount), basis].forEach(function (t, i) {
        var td = tr.insertCell();
        td.textContent = t;
        if (i === 1) td.className = 'num-cell';
        if (i === 2) td.className = 'basis';
      });
    }
    r.steps.forEach(function (s) {
      if (s.items) s.items.forEach(function (d) { row('　' + d.label, d.amount, d.basis, 'sub'); });
      row(s.label, s.amount, s.basis);
    });
    var ul = document.getElementById('nWarnings');
    ul.textContent = '';
    r.warnings.forEach(function (w) { var li = document.createElement('li'); li.textContent = w; ul.appendChild(li); });
    resultEl.hidden = false;
  });
})();
