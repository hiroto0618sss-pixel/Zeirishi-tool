/*
 * 年末調整の計算（年調年税額と過不足額）
 *
 * 計算に使う金額・しきい値は data/nenmatsu/rN.json（年分ごと）に、条文番号つきで置いています。
 * 「年末調整等のための給与所得控除後の給与等の金額の表」（所得税法 別表第五）は data/nenmatsu/kyuyo-table-*.json。
 * このモジュールは計算の手順だけを持ち、年分ごとの数値は持ちません。
 *
 * ブラウザではグローバル変数 Nenmatsu、Node.js では require('./src/nenmatsu.js')。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Nenmatsu = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function floorTo(n, unit) {
    return Math.floor(n / unit) * unit;
  }

  function ceilTo(n, unit) {
    return Math.ceil(n / unit) * unit;
  }

  // ---------------------------------------------------------------------------
  // 給与所得控除後の給与等の金額
  // ---------------------------------------------------------------------------
  function salaryIncome(salary, params, table) {
    var sp = params.salaryDeductionSpecial;
    if (sp && salary >= sp.from && salary < sp.to) {
      for (var i = 0; i < sp.rules.length; i++) {
        var r = sp.rules[i];
        if (salary >= r.from && salary < r.to) {
          return {
            amount: r.income != null ? r.income : salary - r.sub,
            basis: sp.basis,
          };
        }
      }
    }
    if (salary < table.below.below) return { amount: table.below.value, basis: '所法28④・190二、別表第五' };
    for (var e = 0; e < table.exact.length; e++) {
      if (salary === table.exact[e][0]) return { amount: table.exact[e][1], basis: '所法190二、別表第五' };
    }
    var lo = 0;
    var hi = table.rows.length - 1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      var row = table.rows[mid];
      if (salary < row[0]) hi = mid - 1;
      else if (salary >= row[1]) lo = mid + 1;
      else {
        var v = row[2];
        var amount;
        if (typeof v === 'number') amount = v;
        else if (v.mulPercent != null) amount = Math.floor((salary * v.mulPercent) / 100) - v.sub;
        else amount = salary - v.sub;
        return { amount: amount, basis: '所法28④・190二、別表第五' };
      }
    }
    throw new Error('給与等の金額が年末調整の対象（' + params.nenchoMaxSalary.amount.toLocaleString('ja-JP') + '円以下）を超えています。');
  }

  // ---------------------------------------------------------------------------
  // 各控除
  // ---------------------------------------------------------------------------
  function byTier(tiers, income) {
    for (var i = 0; i < tiers.length; i++) if (income <= tiers[i].upTo) return tiers[i].amount;
    return 0;
  }

  function basicDeduction(totalIncome, p) {
    return byTier(p.basicDeduction.tiers, totalIncome);
  }

  // 「X を超える部分の金額」を、step の整数倍から offset を引いた金額の刻みに丸める（所法83の2①一ロ、84の2①二）
  function stepped(x, step, offset) {
    if (x <= 0) return 0;
    if ((x + offset) % step === 0) return x;
    var k = Math.ceil((x + offset) / step) - 1; // step*k - offset < x を満たす最大の k
    return Math.max(0, step * k - offset);
  }

  function spouseDeduction(earnerIncome, spouse, p) {
    if (!spouse || !spouse.has) return { amount: 0, kind: '' };
    var s = p.spouse;
    if (earnerIncome > s.earnerMaxIncome) return { amount: 0, kind: '（本人の合計所得金額が1,000万円超のため対象外）' };
    var inc = spouse.income || 0;
    if (inc <= s.sameLivelihoodMaxIncome) {
      for (var i = 0; i < s.deduction.length; i++) {
        if (earnerIncome <= s.deduction[i].earnerUpTo) {
          return { amount: spouse.elderly ? s.deduction[i].elderly : s.deduction[i].general, kind: spouse.elderly ? '配偶者控除（老人）' : '配偶者控除' };
        }
      }
    }
    var sp = s.special;
    if (inc > sp.lastUpTo) return { amount: 0, kind: '（配偶者の合計所得金額が' + sp.lastUpTo.toLocaleString('ja-JP') + '円超のため対象外）' };
    var full;
    if (inc <= sp.fullUpTo) full = sp.fullAmount;
    else if (inc <= sp.stepUpTo) full = sp.fullAmount - stepped(inc - sp.stepBase, sp.step, sp.stepOffset);
    else full = sp.lastAmount;
    for (var j = 0; j < sp.ratioByEarner.length; j++) {
      var r = sp.ratioByEarner[j];
      if (earnerIncome <= r.earnerUpTo) {
        var amt = r.num === r.den ? full : ceilTo((full * r.num) / r.den, sp.roundUpTo);
        return { amount: amt, kind: '配偶者特別控除' };
      }
    }
    return { amount: 0, kind: '' };
  }

  function specificRelativeDeduction(incomes, p) {
    var s = p.specificRelative;
    return (incomes || []).reduce(function (sum, inc) {
      if (inc <= s.minIncomeExclusive) return sum; // 扶養控除の対象（特定扶養親族）
      if (inc <= s.fullUpTo) return sum + s.fullAmount;
      if (inc <= s.stepUpTo) return sum + s.fullAmount - stepped((inc - s.stepBase) * s.multiplier, s.step, s.stepOffset);
      return sum + byTier(s.tiers, inc);
    }, 0);
  }

  function taxOn(taxable, p) {
    var tax = 0;
    var lower = 0;
    var b = p.taxRates.brackets;
    for (var i = 0; i < b.length; i++) {
      var upper = b[i].upTo == null ? Infinity : b[i].upTo;
      if (taxable > lower) tax += ((Math.min(taxable, upper) - lower) * b[i].percent) / 100;
      lower = upper;
    }
    return Math.floor(tax);
  }

  // ---------------------------------------------------------------------------
  // 入力チェック
  // ---------------------------------------------------------------------------
  var AMOUNT_KEYS = [
    'salary',
    'withheld',
    'socialInsurance',
    'smallBusinessMutualAid',
    'lifeInsuranceDeduction',
    'earthquakeInsuranceDeduction',
    'housingLoanCredit',
    'otherIncome',
  ];

  function validate(input, p) {
    var errors = [];
    AMOUNT_KEYS.forEach(function (k) {
      var v = input[k];
      if (v != null && (typeof v !== 'number' || !isFinite(v) || v < 0 || Math.floor(v) !== v)) {
        errors.push(k + ' は0以上の整数（円）で指定してください。');
      }
    });
    if (!(input.salary > 0)) errors.push('給与等の金額を入力してください。');
    if (input.salary > p.nenchoMaxSalary.amount) {
      errors.push('給与等の金額が' + p.nenchoMaxSalary.amount.toLocaleString('ja-JP') + '円を超えるため、年末調整の対象外です（' + p.nenchoMaxSalary.basis + '）。');
    }
    if (input.lifeInsuranceDeduction > 120000) errors.push('生命保険料控除額の上限は12万円です（所法76）。');
    if (input.earthquakeInsuranceDeduction > 50000) errors.push('地震保険料控除額の上限は5万円です（所法77）。');
    var d = input.dependents || {};
    ['general', 'specific', 'elderly', 'elderlyCohabitingParent', 'under16'].forEach(function (k) {
      if (d[k] != null && (!Number.isInteger(d[k]) || d[k] < 0)) errors.push('扶養親族の人数は0以上の整数で指定してください。');
    });
    if (input.widow && input.singleParent) errors.push('寡婦控除とひとり親控除は重ねて受けられません。');
    return errors;
  }

  /**
   * 年末調整の計算。
   * @param {object} input
   *   salary                       給与等の金額（年間の支給総額。円）
   *   withheld                     源泉徴収済みの税額（所得税及び復興特別所得税）
   *   socialInsurance              社会保険料等控除額（給与から控除分＋申告分）
   *   smallBusinessMutualAid       小規模企業共済等掛金控除額
   *   lifeInsuranceDeduction       生命保険料控除額（保険料控除申告書で計算した後の額、上限12万円）
   *   earthquakeInsuranceDeduction 地震保険料控除額（上限5万円）
   *   housingLoanCredit            （特定増改築等）住宅借入金等特別控除額（年調で控除できる額）
   *   otherIncome                  給与所得以外の所得の見積額（合計所得金額の判定にだけ使う）
   *   spouse                       { has, income（配偶者の合計所得金額の見積額）, elderly（70歳以上） }
   *   dependents                   { general（一般の控除対象扶養親族）, specific（特定扶養親族 19〜22歳）, elderly（老人扶養親族・同居老親等以外）,
   *                                  elderlyCohabitingParent（同居老親等）, under16（16歳未満。所得金額調整控除の判定に使う） }
   *   specificRelativeIncomes      特定親族（19〜22歳で合計所得金額が扶養親族の要件を超える人）の合計所得金額の配列
   *   disability                   { self: 'none'|'general'|'special', general, special, cohabitingSpecial }（同一生計配偶者・扶養親族の人数）
   *   widow, singleParent, workingStudent  本人が該当すれば true
   *   incomeAdjustment             所得金額調整控除（子ども・特別障害者等）の要件に当たれば true
   * @param {object} params        data/nenmatsu/rN.json
   * @param {object} table         data/nenmatsu/kyuyo-table-*.json
   */
  function calculate(input, params, table) {
    var p = params;
    var errors = validate(input, p);
    if (errors.length) {
      var err = new Error(errors.join('\n'));
      err.validationErrors = errors;
      throw err;
    }
    var steps = [];
    function step(label, amount, basis) {
      steps.push({ label: label, amount: amount, basis: basis || '' });
      return amount;
    }
    var salary = input.salary;
    var si = salaryIncome(salary, p, table);
    var g = step('給与所得控除後の給与等の金額', si.amount, si.basis);
    var adj = 0;
    if (input.incomeAdjustment && salary > p.incomeAdjustment.over) {
      adj = Math.ceil(((Math.min(salary, p.incomeAdjustment.cap) - p.incomeAdjustment.over) * p.incomeAdjustment.ratePercent) / 100);
      step('所得金額調整控除額', adj, p.incomeAdjustment.basis + '（1円未満切上げ）');
    }
    var salaryIncomeAfter = step('給与所得の金額（調整控除後）', Math.max(0, g - adj));
    var totalIncome = salaryIncomeAfter + (input.otherIncome || 0);
    if (input.otherIncome) step('合計所得金額の見積額（給与以外を含む）', totalIncome);

    var warnings = [];
    var ded = [];
    function deduction(label, amount, basis) {
      if (amount > 0) ded.push({ label: label, amount: amount, basis: basis });
    }
    deduction('社会保険料控除', input.socialInsurance || 0, '所法74');
    deduction('小規模企業共済等掛金控除', input.smallBusinessMutualAid || 0, '所法75');
    deduction('生命保険料控除', input.lifeInsuranceDeduction || 0, '所法76');
    deduction('地震保険料控除', input.earthquakeInsuranceDeduction || 0, '所法77');
    var sp = spouseDeduction(totalIncome, input.spouse, p);
    if (sp.amount) deduction(sp.kind, sp.amount, p.spouse.basis);
    else if (input.spouse && input.spouse.has && sp.kind) warnings.push('配偶者控除・配偶者特別控除: ' + sp.kind);
    var d = input.dependents || {};
    var dp = p.dependents;
    var dep =
      (d.general || 0) * dp.general +
      (d.specific || 0) * dp.specific +
      (d.elderly || 0) * dp.elderly +
      (d.elderlyCohabitingParent || 0) * (dp.elderly + dp.elderlyCohabitingParentAdd);
    deduction('扶養控除', dep, dp.basis);
    deduction('特定親族特別控除', specificRelativeDeduction(input.specificRelativeIncomes, p), p.specificRelative.basis);
    var ds = input.disability || {};
    var dis = p.disability;
    var disAmount =
      (ds.self === 'special' ? dis.special : ds.self === 'general' ? dis.general : 0) +
      (ds.general || 0) * dis.general +
      (ds.special || 0) * dis.special +
      (ds.cohabitingSpecial || 0) * dis.cohabitingSpecial;
    deduction('障害者控除', disAmount, dis.basis);
    if (input.widow) {
      if (totalIncome <= p.widow.maxIncome) deduction('寡婦控除', p.widow.amount, p.widow.basis);
      else warnings.push('寡婦控除: 合計所得金額が500万円を超えるため対象外です。');
    }
    if (input.singleParent) {
      if (totalIncome <= p.singleParent.maxIncome) deduction('ひとり親控除', p.singleParent.amount, p.singleParent.basis);
      else warnings.push('ひとり親控除: 合計所得金額が500万円を超えるため対象外です。');
    }
    if (input.workingStudent) {
      if (totalIncome <= p.workingStudent.maxIncome) deduction('勤労学生控除', p.workingStudent.amount, p.workingStudent.basis);
      else warnings.push('勤労学生控除: 合計所得金額が' + p.workingStudent.maxIncome.toLocaleString('ja-JP') + '円を超えるため対象外です。');
    }
    deduction('基礎控除', basicDeduction(totalIncome, p), p.basicDeduction.basis);
    var totalDed = ded.reduce(function (s, x) { return s + x.amount; }, 0);
    steps.push({ label: '所得控除の合計', amount: totalDed, basis: '', items: ded });

    var taxable = step('課税給与所得金額', floorTo(Math.max(0, salaryIncomeAfter - totalDed), p.rounding.taxableIncome), '1,000円未満切捨て（' + p.rounding.basis + '）');
    var computed = step('算出所得税額', taxOn(taxable, p), p.taxRates.basis);
    var credit = Math.min(input.housingLoanCredit || 0, computed);
    if (input.housingLoanCredit) step('（特定増改築等）住宅借入金等特別控除額', credit, '措法41の2の2');
    var incomeTax = step('年調所得税額', computed - credit);
    var annual = step(
      '年調年税額（所得税及び復興特別所得税）',
      floorTo(Math.floor((incomeTax * (1000 + p.reconstruction.percent * 10)) / 1000), p.rounding.annualTax),
      '年調所得税額×' + (100 + p.reconstruction.percent) + '%、100円未満切捨て（' + p.reconstruction.basis + '）',
    );
    var withheld = input.withheld || 0;
    var diff = withheld - annual;
    return {
      year: p.year,
      steps: steps,
      deductions: ded,
      salaryIncome: g,
      totalIncome: totalIncome,
      taxable: taxable,
      computedTax: computed,
      annualTax: annual,
      withheld: withheld,
      refund: diff > 0 ? diff : 0,
      shortage: diff < 0 ? -diff : 0,
      warnings: warnings,
    };
  }

  return {
    calculate: calculate,
    salaryIncome: salaryIncome,
    basicDeduction: basicDeduction,
    spouseDeduction: spouseDeduction,
    specificRelativeDeduction: specificRelativeDeduction,
    taxOn: taxOn,
    stepped: stepped,
  };
});
