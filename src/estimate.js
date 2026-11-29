/*
 * 報酬見積もり（計算ロジック）
 *
 * 料金表（設定ファイル。data/fee-schedule.sample.json と同じ形式）と、顧問先の区分・規模・業務の内容から、
 * 見積書の明細・合計・消費税・源泉徴収税額の目安を計算します。料金の金額はロジックに持たず、すべて料金表から読みます。
 *
 * ブラウザではグローバル変数 FeeEstimate、Node.js では require('./src/estimate.js')。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FeeEstimate = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var FORMAT = 'zeirishi-tool/fee-schedule';

  function roundTo(n, unit) {
    return unit ? Math.round(n / unit) * unit : Math.round(n);
  }

  // 料金表の形式チェック。エラーメッセージの配列を返す
  function validateSchedule(s) {
    var errors = [];
    if (!s || typeof s !== 'object') return ['料金表がありません。'];
    if (s.format !== FORMAT) errors.push('料金表の format が ' + FORMAT + ' ではありません。');
    if (!(s.taxPercent >= 0)) errors.push('taxPercent（消費税率）を指定してください。');
    ['corporation', 'individual'].forEach(function (t) {
      var tiers = s.monthly && s.monthly[t];
      if (!Array.isArray(tiers) || !tiers.length) errors.push('monthly.' + t + ' に月額の段階を指定してください。');
      else if (tiers[tiers.length - 1].revenueUpTo !== null) errors.push('monthly.' + t + ' の最後の段階は revenueUpTo: null にしてください。');
      if (!s.annual || !s.annual[t]) errors.push('annual.' + t + ' を指定してください。');
    });
    if (!s.monthly || !Array.isArray(s.monthly.visit) || !s.monthly.visit.length) errors.push('monthly.visit を指定してください。');
    (s.options || []).forEach(function (o) {
      if (!o.key || !o.label || ['month', 'year', 'once'].indexOf(o.per) < 0) errors.push('options の各項目には key・label・per（month/year/once）が必要です。');
    });
    return errors;
  }

  // 税理士等の報酬の源泉徴収税額（所得税及び復興特別所得税）: 100万円以下は10.21%、超える部分は20.42%（所法204①二・205一、復興財確法28）
  function withholdingOnFee(amount) {
    if (amount <= 1000000) return Math.floor((amount * 1021) / 10000);
    return 102100 + Math.floor(((amount - 1000000) * 2042) / 10000);
  }

  /**
   * @param {object} schedule 料金表
   * @param {object} input
   *   entityType   'corporation' | 'individual'
   *   revenue      年間売上高（円）
   *   visit        monthly.visit の key
   *   options      { option の key: 数量 }（消費税申告は { consumptionTax: 1, simplified: true } のように簡易課税を指定できる）
   *   withholding  顧問先が報酬から源泉徴収をする（法人・給与を支払う個人事業者）なら true
   *   discountPercent 値引き（％。任意）
   * @returns {{ lines, monthlyTotal, yearlyTotal, onceTotal, firstYearTotal, tax, invoices, notes }}
   */
  function estimate(schedule, input) {
    var errors = validateSchedule(schedule);
    if (input.entityType !== 'corporation' && input.entityType !== 'individual') errors.push('区分を指定してください。');
    if (!(input.revenue >= 0)) errors.push('年間売上高を0以上の数値で指定してください。');
    var visit = (schedule.monthly && schedule.monthly.visit || []).filter(function (v) { return v.key === input.visit; })[0];
    if (!visit) errors.push('面談の頻度を選んでください。');
    if (errors.length) {
      var err = new Error(errors.join('\n'));
      err.validationErrors = errors;
      throw err;
    }
    var unit = schedule.roundTo || 1;
    var disc = Math.max(0, Math.min(100, input.discountPercent || 0));
    var lines = [];
    function add(per, label, qty, unitLabel, price, note) {
      var amount = roundTo(price * qty * (100 - disc) / 100, unit);
      lines.push({ per: per, label: label, quantity: qty, unitLabel: unitLabel, unitPrice: price, amount: amount, note: note || '' });
      return amount;
    }

    var tiers = schedule.monthly[input.entityType];
    var base = tiers.filter(function (t) { return t.revenueUpTo === null || input.revenue <= t.revenueUpTo; })[0].amount;
    var monthly = roundTo((base * visit.percent) / 100, unit);
    add('month', schedule.monthly.label + '（' + visit.label + '）', 1, '月', monthly);
    var an = schedule.annual[input.entityType];
    add('year', schedule.annual.label, 1, '式', Math.max(an.minimum || 0, monthly * an.monthsOfMonthly), '月額の' + an.monthsOfMonthly + 'か月分（最低 ' + (an.minimum || 0).toLocaleString('ja-JP') + '円）');

    var opts = input.options || {};
    (schedule.options || []).forEach(function (o) {
      var q = Number(opts[o.key]) || 0;
      if (q <= 0) return;
      var price = o.price;
      var label = o.label;
      if (o.key === 'consumptionTax' && opts.simplified && o.simplifiedPrice != null) {
        price = o.simplifiedPrice;
        label += '（簡易課税）';
      }
      if (o.base != null) {
        // 基本料金＋単価×数量
        add(o.per, label, 1, '式', o.base + price * q, '基本 ' + o.base.toLocaleString('ja-JP') + '円＋' + price.toLocaleString('ja-JP') + '円×' + q + o.unitLabel);
      } else {
        add(o.per, label, q, o.unitLabel, price);
      }
    });

    function sum(per) {
      return lines.filter(function (l) { return l.per === per; }).reduce(function (s, l) { return s + l.amount; }, 0);
    }
    var monthlyTotal = sum('month');
    var yearlyOnly = sum('year');
    var onceTotal = sum('once');
    var yearlyTotal = monthlyTotal * 12 + yearlyOnly;
    var taxPct = schedule.taxPercent;
    function invoice(label, amount) {
      var tax = Math.floor((amount * taxPct) / 100);
      var wh = input.withholding ? withholdingOnFee(amount) : 0;
      return { label: label, amount: amount, tax: tax, total: amount + tax, withholding: wh, received: amount + tax - wh };
    }
    var invoices = [invoice('毎月の請求', monthlyTotal), invoice('決算時など年1回の請求', yearlyOnly)];
    if (onceTotal) invoices.push(invoice('初回のみの請求', onceTotal));
    var notes = [];
    if (input.withholding) {
      notes.push(
        '顧問先（法人・給与を支払う個人事業者）は税理士報酬から源泉徴収をします（所法204①二・205一、復興財確法28）。1回の支払が100万円以下は10.21%、超える部分は20.42%。報酬と消費税等を請求書で区分しているため、報酬額だけに掛けています（国税庁タックスアンサーNo.2795）。',
      );
    }
    if (disc) notes.push('値引き ' + disc + '% を各明細に反映しています。');
    if (schedule.note) notes.push(schedule.note);
    return {
      lines: lines,
      monthlyTotal: monthlyTotal,
      yearlyTotal: yearlyTotal,
      onceTotal: onceTotal,
      firstYearTotal: yearlyTotal + onceTotal,
      yearlyTax: Math.floor((yearlyTotal * taxPct) / 100),
      invoices: invoices,
      notes: notes,
    };
  }

  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  var PER = { month: '毎月', year: '年1回', once: '初回のみ' };

  function toCsv(result) {
    var lines = ['区分,品目,数量,単位,単価,金額（税抜）,備考'];
    result.lines.forEach(function (l) {
      lines.push([PER[l.per], l.label, l.quantity, l.unitLabel, l.unitPrice, l.amount, l.note].map(csvCell).join(','));
    });
    lines.push(['', '年額（税抜）', '', '', '', result.yearlyTotal, '毎月×12＋年1回'].map(csvCell).join(','));
    if (result.onceTotal) lines.push(['', '初年度合計（税抜）', '', '', '', result.firstYearTotal, ''].map(csvCell).join(','));
    return lines.join('\r\n') + '\r\n';
  }

  return { FORMAT: FORMAT, estimate: estimate, validateSchedule: validateSchedule, withholdingOnFee: withholdingOnFee, toCsv: toCsv, PER: PER };
});
