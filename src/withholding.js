/*
 * 給与の源泉徴収税額（月額表）
 *
 * 国税庁「給与所得の源泉徴収税額表（月額表）」（財務省告示の表。所得税及び復興特別所得税の合計額）を
 * data/withholding/monthly-YYYY.json から引きます。表は scripts/import-withholding-table.mjs で PDF から取り込みます。
 *
 * ブラウザではグローバル変数 WithholdingTax、Node.js では require('./src/withholding.js')。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WithholdingTax = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // 率（％・小数3桁まで）を掛けて1円未満を切り捨てる。浮動小数点の誤差を避けるため整数で計算する
  function percentOf(amount, percent) {
    var milli = Math.round(percent * 1000); // 例: 20.42% → 20420
    return Math.floor((amount * milli) / 100000);
  }

  /**
   * 月額表で源泉徴収税額を求める。
   * @param {object} table   data/withholding/monthly-YYYY.json の内容
   * @param {number} amount  その月の社会保険料等控除後の給与等の金額（円）
   * @param {object} opts    { column: 'kou'（甲欄）| 'otsu'（乙欄）, dependents: 扶養親族等の数（甲欄）, secondaryDependents: 従たる給与の扶養親族等の数（乙欄） }
   * @returns {{ tax: number, how: string }}
   */
  function monthlyTax(table, amount, opts) {
    if (!(amount >= 0) || Math.floor(amount) !== amount) throw new Error('給与等の金額は0以上の整数（円）で指定してください。');
    var column = (opts && opts.column) || 'kou';
    var deps = (opts && opts.dependents) || 0;
    var perExtra = table.perExtraDependent;
    var tax;
    var how;
    if (column === 'otsu') {
      if (amount < table.minAmount) {
        tax = percentOf(amount, table.otsuLowRate);
        how = table.minAmount.toLocaleString('ja-JP') + '円未満: 金額の' + table.otsuLowRate + '％';
      } else if (amount < table.otsuTiers[0].at) {
        tax = findRow(table, amount)[10];
        how = '表の該当行';
      } else {
        var t = null;
        for (var i = 0; i < table.otsuTiers.length; i++) if (amount >= table.otsuTiers[i].at) t = i;
        var tier = table.otsuTiers[t];
        // 「X円の場合」はその額ちょうどの税額。X円を超える部分には、その基準額の率（tier.rate）を掛けて加算する
        if (amount === tier.at) {
          tax = tier.otsu;
          how = tier.at.toLocaleString('ja-JP') + '円の場合の税額';
        } else {
          tax = tier.otsu + percentOf(amount - tier.at, tier.rate);
          how = tier.at.toLocaleString('ja-JP') + '円の場合の税額＋超える部分の' + tier.rate + '％';
        }
      }
      var sec = (opts && opts.secondaryDependents) || 0;
      tax = Math.max(0, tax - sec * perExtra);
      return { tax: tax, how: how + (sec ? '（従たる給与の扶養親族等' + sec + '人分を控除）' : '') };
    }
    var k = Math.min(deps, 7);
    if (amount < table.minAmount) {
      tax = 0;
      how = table.minAmount.toLocaleString('ja-JP') + '円未満';
    } else if (amount < table.kouTiers[0].at) {
      tax = findRow(table, amount)[2 + k];
      how = '表の該当行';
    } else {
      var j = 0;
      for (var x = 0; x < table.kouTiers.length; x++) if (amount >= table.kouTiers[x].at) j = x;
      var kt = table.kouTiers[j];
      tax = kt.kou[k] + percentOf(amount - kt.at, kt.rate);
      how = kt.at.toLocaleString('ja-JP') + '円の場合の税額' + (amount > kt.at ? '＋超える部分の' + kt.rate + '％' : '');
    }
    if (deps > 7) {
      tax = Math.max(0, tax - (deps - 7) * perExtra);
      how += '（7人を超える' + (deps - 7) + '人分を控除）';
    }
    return { tax: tax, how: how };
  }

  function findRow(table, amount) {
    var lo = 0;
    var hi = table.rows.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      var r = table.rows[mid];
      if (amount < r[0]) hi = mid - 1;
      else if (amount >= r[1]) lo = mid + 1;
      else return r;
    }
    throw new Error('表に該当する行がありません: ' + amount);
  }

  return { monthlyTax: monthlyTax, percentOf: percentOf };
});
