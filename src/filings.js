/*
 * 届出期限チェッカー（計算ロジック）
 *
 * 設立・開業時の届出と、事業年度（課税期間）ごとの届出について、
 * 「いつまでに出せば、いつから効くか」を根拠条文つきで返します。
 *
 * 画面から独立した純粋な計算モジュールです。期間計算・休日判定は src/deadlines.js（DeadlineEngine）を使います。
 * ブラウザでは DeadlineEngine を先に読み込むと、グローバル変数 FilingEngine として使えます。
 *
 * 休日の扱い（holiday）:
 *   'shift'       期限が休日なら翌日以後の最初の平日（国税庁の資料で延長されることを確認済み）
 *   'noShift'     休日でも延長されない（国税庁タックスアンサーNo.6629（注2）。「課税期間の初日の前日まで」等の届出）
 *   'unconfirmed' 延長されるか一次資料で確認できていないもの。安全のため延長しない日付を表示する
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./deadlines.js'));
  } else {
    root.FilingEngine = factory(root.DeadlineEngine);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (engine) {
  'use strict';

  var periodEnd = engine.periodEnd;
  var monthsAfter = engine.monthsAfter;

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function ymd(y, m, d) {
    return y + '-' + pad2(m) + '-' + pad2(d);
  }

  function addDays(iso, n) {
    var p = iso.split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function minIso(a, b) {
    return a < b ? a : b;
  }

  function isValidIso(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    return addDays(v, 0) === v;
  }

  var HOLIDAY_NOTES = {
    shift: '',
    noShift: '期限が土日祝日でも延長されません（郵送なら通信日付印の日に提出したものとみなされます）。',
    unconfirmed: '休日の場合に延長されるか確認できていないため、延長しない日付を表示しています。',
  };

  function makeFiling(f, holidays) {
    var item = {
      key: f.key,
      scope: f.scope,
      tax: f.tax,
      name: f.name,
      when: f.when || '',
      deadline: f.deadline || null,
      dueDate: null,
      deadlineText: f.deadlineText || '',
      effective: f.effective || '',
      basis: f.basis,
      holiday: f.holiday || 'unconfirmed',
      note: f.note || '',
      status: f.status || '',
    };
    if (item.deadline) {
      item.dueDate = item.holiday === 'shift' ? engine.adjustToBusinessDay(item.deadline, holidays) : item.deadline;
      var reason = engine.nonBusinessReason(item.deadline, holidays);
      if (reason) {
        item.note = (item.note ? item.note + ' ' : '') + '法定の期限 ' + item.deadline + ' は' + reason + '。' + HOLIDAY_NOTES[item.holiday];
      }
    }
    return item;
  }

  // 決算月 fiscalEndMonth の事業年度のうち、date を含むものの末日
  function fiscalYearEndContaining(date, fiscalEndMonth) {
    var y = Number(date.slice(0, 4));
    for (var k = 0; k < 2; k++) {
      var end = periodEnd(ymd(y + k, fiscalEndMonth, 1), 1);
      if (end >= date) return end;
    }
    return null;
  }

  // ---------------------------------------------------------------------------
  // 設立時（法人）
  // ---------------------------------------------------------------------------
  function corporationStartup(input, holidays) {
    var d = input.establishedDate;
    var firstEnd = fiscalYearEndContaining(d, input.fiscalEndMonth);
    var firstLabel = d + '〜' + firstEnd + '（設立事業年度）';
    var ext = input.corpTaxExtension ? input.corpTaxExtensionMonths || 1 : 0;
    var firstReturnDue = monthsAfter(firstEnd, 2 + ext);
    var list = [];
    list.push({
      key: 'corp-establishment',
      tax: '法人税',
      name: '法人設立届出書',
      deadline: periodEnd(d, 2),
      deadlineText: '設立の日以後2か月以内',
      effective: '—',
      basis: '法法148①',
      holiday: 'unconfirmed',
      note: '定款の写し等を添付。地方税（都道府県・市町村）の設立届は条例で期限が決まっているため、各自治体で確認してください。',
    });
    list.push({
      key: 'corp-blue',
      tax: '法人税',
      name: '青色申告の承認申請書',
      deadline: minIso(periodEnd(d, 3), addDays(firstEnd, -1)),
      deadlineText: '設立の日以後3か月を経過した日と設立事業年度終了の日のうち、いずれか早い日の前日まで',
      effective: '設立事業年度（' + d + '〜' + firstEnd + '）から青色申告',
      basis: '法法122①②一',
      holiday: 'unconfirmed',
      note: '承認・却下の通知がないまま事業年度終了の日（中間申告が必要な法人は6か月を経過する日）を迎えると承認があったものとみなされます（法法125①）。',
    });
    list.push({
      key: 'corp-inventory-depreciation',
      tax: '法人税',
      name: '棚卸資産の評価方法の届出書・減価償却資産の償却方法の届出書',
      deadline: firstReturnDue,
      deadlineText: '設立事業年度の確定申告書の提出期限まで（仮決算の中間申告をする場合はその提出期限まで）',
      effective: '設立事業年度から（届け出なければ法定の方法: 最終仕入原価法・定率法等）',
      basis: '法令29②一、51②一',
      holiday: 'shift',
      note: '期限は確定申告書の提出期限（休日なら延長後の日）に合わせています。',
    });
    list.push({
      key: 'corp-advance-bonus',
      tax: '法人税',
      name: '事前確定届出給与に関する届出書（設立時に開始する職務）',
      deadline: periodEnd(d, 2),
      deadlineText: '設立の日以後2か月を経過する日まで',
      effective: '届出どおりに支給した役員給与が損金になる',
      basis: '法法34①二、法令69④',
      holiday: 'unconfirmed',
      note: '役員に賞与を支給する予定がある場合のみ。',
    });
    list.push({
      key: 'corp-extension',
      tax: '法人税',
      name: '申告期限の延長の特例の申請書',
      deadline: firstEnd,
      deadlineText: '適用を受けようとする事業年度終了の日まで',
      effective: 'その事業年度以後の確定申告期限を延長（+1か月。会計監査人設置法人等は指定月数）',
      basis: '法法75の2①③',
      holiday: 'unconfirmed',
      note: '定款等で定時総会が事業年度終了後2か月以内に招集されない法人に限ります。法人事業税の延長は別に都道府県知事への申請が必要です（地方税法72の25③）。',
    });
    list.push({
      key: 'consumption-tax-extension',
      tax: '消費税',
      name: '消費税申告期限延長届出書',
      deadline: firstEnd,
      deadlineText: '適用を受けようとする事業年度終了の日の属する課税期間の末日まで',
      effective: 'その課税期間の確定申告期限を1か月延長',
      basis: '消法45の2①',
      holiday: 'noShift',
      note: '法人税の延長特例を受ける法人に限ります。',
    });
    consumptionStartup(list, firstEnd, firstLabel, '設立');
    payrollStartup(list, input, d);
    return list;
  }

  // ---------------------------------------------------------------------------
  // 開業時（個人）
  // ---------------------------------------------------------------------------
  function individualStartup(input, holidays) {
    var d = input.businessStartDate;
    var y = Number(d.slice(0, 4));
    var yearEnd = ymd(y, 12, 31);
    var list = [];
    list.push({
      key: 'ind-opening',
      tax: '所得税',
      name: '個人事業の開業・廃業等届出書（開業届）',
      deadline: ymd(y + 1, 3, 15),
      deadlineText: '開業した日の属する年分の確定申告期限まで',
      effective: '—',
      basis: '所法229',
      holiday: 'shift',
      note: '国税庁「個人事業の開業届出・廃業届出等手続」で、休日なら翌日に延長されることを確認。',
    });
    var early = d <= ymd(y, 1, 15);
    var blueDeadline = early ? ymd(y, 3, 15) : monthsAfter(d, 2);
    list.push({
      key: 'ind-blue',
      tax: '所得税',
      name: '所得税の青色申告承認申請書',
      deadline: blueDeadline,
      deadlineText: early ? 'その年3月15日まで' : '業務を開始した日から2か月以内（1月16日以後の開業）',
      effective: y + '年分から青色申告（65万円・55万円・10万円控除などの要件は別途）',
      basis: '所法144',
      holiday: 'unconfirmed',
      note:
        'その年12月31日（11月1日以後の開業は翌年2月15日）までに承認・却下の通知がなければ承認されたものとみなされます（所法147）。',
    });
    list.push({
      key: 'ind-family-salary',
      tax: '所得税',
      name: '青色事業専従者給与に関する届出書',
      deadline: blueDeadline,
      deadlineText: early ? 'その年3月15日まで' : '事業を開始した日から2か月以内（1月16日以後の開業）',
      effective: y + '年分から専従者給与を必要経費に算入',
      basis: '所法57②',
      holiday: 'unconfirmed',
      note: '生計を一にする親族に給与を支払う場合のみ。',
    });
    consumptionStartup(list, yearEnd, y + '年分（開業年）', '開業');
    payrollStartup(list, input, d);
    return list;
  }

  // 消費税（事業を開始した日の属する課税期間からの選択・登録）
  function consumptionStartup(list, periodEndIso, label, word) {
    list.push({
      key: 'consumption-taxable-election',
      tax: '消費税',
      name: '消費税課税事業者選択届出書',
      deadline: periodEndIso,
      deadlineText: word + 'した日の属する課税期間の末日まで',
      effective: label + 'から課税事業者（原則2年間はやめられない）',
      basis: '消法9④、消令20一',
      holiday: 'noShift',
      note: '免税事業者が還付を受けたいときなどに提出。インボイス登録を受ける免税事業者は、登録の経過措置で登録日から課税事業者になるため不要な場合があります。',
    });
    list.push({
      key: 'consumption-simplified',
      tax: '消費税',
      name: '消費税簡易課税制度選択届出書',
      deadline: periodEndIso,
      deadlineText: word + 'した日の属する課税期間の末日まで',
      effective: label + 'から簡易課税（原則2年間はやめられない）',
      basis: '消法37①、消令56①一',
      holiday: 'noShift',
      note: '基準期間の課税売上高が5,000万円以下の課税期間に限り適用。',
    });
    list.push({
      key: 'invoice-registration',
      tax: '消費税',
      name: '適格請求書発行事業者の登録申請書',
      deadline: periodEndIso,
      deadlineText: word + 'した日の属する課税期間の末日まで（初日から登録を受ける旨を記載）',
      effective: label + 'の初日に遡って登録を受けたものとみなす（登録された場合）',
      basis: '消法57の2②、消令70の4',
      holiday: 'noShift',
      note: '免税事業者は令和11年9月30日の属する課税期間までは、登録希望日（提出日から15日以後）を書けば登録日から課税事業者になる経過措置があります（平28改正法附則44④）。',
    });
  }

  // 源泉所得税（給与の支払）
  function payrollStartup(list, input, startDate) {
    var payStart = input.payrollStartDate || null;
    list.push({
      key: 'payroll-office',
      tax: '源泉所得税',
      name: '給与支払事務所等の開設届出書',
      deadline: payStart ? monthsAfter(payStart, 1) : null,
      deadlineText: '給与等の支払事務を取り扱う事務所を設けた日から1か月以内',
      effective: '—',
      basis: '所法230',
      holiday: 'unconfirmed',
      note: payStart
        ? ''
        : '給与支払の開始日（事務所の開設日）を入力すると期限を計算します。法人は法人設立届出書と併せて提出することが多いです。',
    });
    list.push({
      key: 'withholding-special',
      tax: '源泉所得税',
      name: '源泉所得税の納期の特例の承認に関する申請書',
      deadline: null,
      deadlineText: '期限なし（随時）',
      effective:
        '申請した月の翌月末日までに承認・却下がなければ承認されたものとみなされ（所法217⑤）、承認を受けた日の属する月の支払分から半年ごと（7/10・1/20）の納付になります（所法216）。',
      basis: '所法216、217①⑤',
      holiday: 'shift',
      note: '給与の支給人員が常時10人未満の事務所に限ります。',
    });
  }

  // ---------------------------------------------------------------------------
  // 事業年度（課税期間）ごと
  // ---------------------------------------------------------------------------

  // asOf を含む事業年度（課税期間）と、その次の期間
  function currentAndNext(input, asOf) {
    if (input.entityType === 'individual') {
      var y = Number(asOf.slice(0, 4));
      return {
        cur: { start: ymd(y, 1, 1), end: ymd(y, 12, 31), label: y + '年分' },
        next: { start: ymd(y + 1, 1, 1), end: ymd(y + 1, 12, 31), label: y + 1 + '年分' },
      };
    }
    var end = fiscalYearEndContaining(asOf, input.fiscalEndMonth);
    // 前の事業年度の末日（1年前の同じ月の末日）の翌日が開始日
    var prevEnd = periodEnd(ymd(Number(end.slice(0, 4)) - 1, input.fiscalEndMonth, 1), 1);
    var start = addDays(prevEnd, 1);
    if (input.establishedDate && input.establishedDate > start) start = input.establishedDate;
    var nextEnd = fiscalYearEndContaining(addDays(end, 1), input.fiscalEndMonth);
    function label(s, e) {
      return s + '〜' + e + '期';
    }
    return {
      cur: { start: start, end: end, label: label(start, end) },
      next: { start: addDays(end, 1), end: nextEnd, label: label(addDays(end, 1), nextEnd) },
    };
  }

  function periodicFilings(input, asOf) {
    var p = currentAndNext(input, asOf);
    var cur = p.cur;
    var next = p.next;
    var list = [];
    var corp = input.entityType === 'corporation';
    var dayBefore = addDays(next.start, -1);

    list.push({
      key: 'consumption-taxable-election',
      tax: '消費税',
      name: '消費税課税事業者選択届出書',
      deadline: dayBefore,
      deadlineText: '適用を受けようとする課税期間の初日の前日まで',
      effective: next.label + 'から課税事業者',
      basis: '消法9④',
      holiday: 'noShift',
      when: '免税事業者が翌期から課税事業者を選ぶとき',
    });
    list.push({
      key: 'consumption-taxable-election-stop',
      tax: '消費税',
      name: '消費税課税事業者選択不適用届出書',
      deadline: dayBefore,
      deadlineText: '適用をやめようとする課税期間の初日の前日まで',
      effective: next.label + 'から選択をやめる（基準期間の課税売上高1,000万円以下なら免税）',
      basis: '消法9⑤⑧',
      holiday: 'noShift',
      when: '課税事業者を選択している事業者が翌期からやめるとき',
      note: '選択した課税期間の初日から2年を経過する日の属する課税期間の初日以後でなければ提出できません（消法9⑥）。',
    });
    list.push({
      key: 'consumption-simplified',
      tax: '消費税',
      name: '消費税簡易課税制度選択届出書',
      deadline: dayBefore,
      deadlineText: '適用を受けようとする課税期間の初日の前日まで',
      effective: next.label + 'から簡易課税',
      basis: '消法37①',
      holiday: 'noShift',
      when: '翌期から簡易課税を選ぶとき',
      note: '2割特例を受けた課税期間の翌課税期間から簡易課税にする場合などは提出時期の特例があります（国税庁No.6629（注8））。',
    });
    list.push({
      key: 'consumption-simplified-stop',
      tax: '消費税',
      name: '消費税簡易課税制度選択不適用届出書',
      deadline: dayBefore,
      deadlineText: '適用をやめようとする課税期間の初日の前日まで',
      effective: next.label + 'から原則課税',
      basis: '消法37⑤⑥',
      holiday: 'noShift',
      when: '簡易課税をやめて翌期から原則課税にするとき',
      note: '簡易課税を選択した課税期間の初日から2年を経過する日の属する課税期間の初日以後でなければ提出できません（消法37⑥）。',
    });
    list.push({
      key: 'invoice-registration',
      tax: '消費税',
      name: '適格請求書発行事業者の登録申請書（免税事業者が翌期の初日から登録）',
      deadline: addDays(next.start, -15),
      deadlineText: '登録を受けようとする課税期間の初日から起算して15日前の日まで',
      effective: next.label + 'の初日から登録・課税事業者',
      basis: '消法57の2②、消令70の2',
      holiday: 'shift',
      when: '免税事業者が翌期の初日から登録を受けるとき',
      note:
        '国税庁No.6629では休日なら翌日まで延びるとされています。「15日前の日」は初日の15日前の日として計算しています。経過措置（令和11年9月30日の属する課税期間まで）を使えば、期中の登録希望日（提出日から15日以後）から登録を受けることもできます。',
    });

    if (corp) {
      list.push({
        key: 'corp-blue',
        tax: '法人税',
        name: '青色申告の承認申請書',
        deadline: dayBefore,
        deadlineText: '適用を受けようとする事業年度開始の日の前日まで',
        effective: next.label + 'から青色申告',
        basis: '法法122①',
        holiday: 'unconfirmed',
        when: 'まだ青色申告の承認を受けていない（取り消された）法人',
      });
      list.push({
        key: 'corp-extension',
        tax: '法人税',
        name: '申告期限の延長の特例の申請書',
        deadline: cur.end,
        deadlineText: '適用を受けようとする事業年度終了の日まで',
        effective: cur.label + 'の確定申告から延長',
        basis: '法法75の2①③',
        holiday: 'unconfirmed',
        when: '延長特例を受けていない法人が当期から受けるとき',
      });
      list.push({
        key: 'consumption-tax-extension',
        tax: '消費税',
        name: '消費税申告期限延長届出書',
        deadline: cur.end,
        deadlineText: '適用を受けようとする事業年度終了の日の属する課税期間の末日まで',
        effective: cur.label + 'の確定申告から1か月延長',
        basis: '消法45の2①',
        holiday: 'noShift',
        when: '法人税の延長特例を受けている法人が消費税も延長するとき',
      });
      var ext = input.corpTaxExtension ? input.corpTaxExtensionMonths || 1 : 0;
      var designated = ext > 1;
      var bonusMonths = designated ? ext + 3 : 4;
      var bonusDeadline = periodEnd(cur.start, bonusMonths);
      var bonusText = '会計期間開始の日から' + bonusMonths + 'か月を経過する日';
      if (input.shareholdersMeetingDate && isValidIso(input.shareholdersMeetingDate)) {
        var byMeeting = monthsAfter(input.shareholdersMeetingDate, 1);
        bonusDeadline = minIso(bonusDeadline, byMeeting);
        bonusText = '株主総会等の決議の日（職務執行開始日後なら開始日）から1か月を経過する日と、' + bonusText + 'のいずれか早い日';
      } else {
        bonusText = '株主総会等の決議の日から1か月を経過する日と、' + bonusText + 'のいずれか早い日（決議日が未入力のため後者を表示）';
      }
      list.push({
        key: 'corp-advance-bonus',
        tax: '法人税',
        name: '事前確定届出給与に関する届出書',
        deadline: bonusDeadline,
        deadlineText: bonusText,
        effective: cur.label + 'の職務についての役員賞与が損金になる',
        basis: '法法34①二、法令69④',
        holiday: 'unconfirmed',
        when: '当期に役員賞与（事前確定届出給与）を支給するとき',
        note: designated ? '延長特例の指定月数' + ext + 'か月に3を加えた月数で計算しています。' : '',
      });
    } else {
      var ny = Number(next.start.slice(0, 4));
      var cy = ny - 1;
      // 個人の青色申告: 適用を受けようとする年の3/15まで。asOf が3/15以前なら当年分にも間に合う
      var target = asOf <= ymd(cy, 3, 15) ? cy : ny;
      list.push({
        key: 'ind-blue',
        tax: '所得税',
        name: '所得税の青色申告承認申請書',
        deadline: ymd(target, 3, 15),
        deadlineText: '適用を受けようとする年の3月15日まで',
        effective: target + '年分から青色申告',
        basis: '所法144',
        holiday: 'unconfirmed',
        when: 'まだ青色申告の承認を受けていない個人',
      });
    }
    return { list: list, current: cur, next: next };
  }

  // ---------------------------------------------------------------------------
  // 入力チェックとメイン
  // ---------------------------------------------------------------------------
  function validate(input) {
    var errors = [];
    if (!input || typeof input !== 'object') return ['入力がありません。'];
    if (input.entityType !== 'corporation' && input.entityType !== 'individual') {
      errors.push('区分は corporation（法人）または individual（個人）を指定してください。');
    }
    if (input.entityType === 'corporation') {
      if (!Number.isInteger(input.fiscalEndMonth) || input.fiscalEndMonth < 1 || input.fiscalEndMonth > 12) {
        errors.push('決算月は1〜12の整数で指定してください。');
      }
      if (input.establishedDate != null && !isValidIso(input.establishedDate)) errors.push('設立日は YYYY-MM-DD 形式で指定してください。');
    }
    if (input.entityType === 'individual' && input.businessStartDate != null && !isValidIso(input.businessStartDate)) {
      errors.push('開業日は YYYY-MM-DD 形式で指定してください。');
    }
    if (input.payrollStartDate != null && !isValidIso(input.payrollStartDate)) errors.push('給与支払の開始日は YYYY-MM-DD 形式で指定してください。');
    if (input.shareholdersMeetingDate != null && !isValidIso(input.shareholdersMeetingDate)) {
      errors.push('株主総会等の決議日は YYYY-MM-DD 形式で指定してください。');
    }
    return errors;
  }

  /**
   * 届出の一覧を返す。
   * @param {object} input
   *   entityType               'corporation' | 'individual'
   *   fiscalEndMonth           決算月（法人）
   *   establishedDate          設立日（法人。入力すると設立時の届出を出す）
   *   businessStartDate        開業日（個人。入力すると開業時の届出を出す）
   *   payrollStartDate         給与支払事務所の開設日（任意）
   *   corpTaxExtension, corpTaxExtensionMonths  法人税の延長特例（事前確定届出給与の期限の計算に使用）
   *   shareholdersMeetingDate  役員給与を決議する株主総会等の日（任意）
   *   filed                    { 届出のkey: 'filed' | 'na' }  台帳で管理している提出状況（任意）
   * @param {object} options
   *   holidays  祝日データ
   *   asOf      基準日（'YYYY-MM-DD'）。この日を含む事業年度（個人は暦年）と翌期の届出を出す
   * @returns {{ startup: object[], periodic: object[], current: object, next: object }}
   */
  function computeFilings(input, options) {
    var errors = validate(input);
    var asOf = options && options.asOf;
    if (!isValidIso(asOf)) errors.push('基準日（asOf）を YYYY-MM-DD 形式で指定してください。');
    if (errors.length) {
      var err = new Error(errors.join('\n'));
      err.validationErrors = errors;
      throw err;
    }
    var holidays = (options && options.holidays) || null;
    var filed = input.filed || {};
    function finalize(list, scope) {
      return list.map(function (f) {
        f.scope = scope;
        f.status = filed[f.key] || '';
        return makeFiling(f, holidays);
      });
    }
    var startup = [];
    if (input.entityType === 'corporation' && input.establishedDate) startup = corporationStartup(input, holidays);
    if (input.entityType === 'individual' && input.businessStartDate) startup = individualStartup(input, holidays);
    var periodic = periodicFilings(input, asOf);
    return {
      startup: finalize(startup, 'startup'),
      periodic: finalize(periodic.list, 'periodic'),
      current: periodic.current,
      next: periodic.next,
    };
  }

  var CSV_COLUMNS = [
    ['区分', 'scope'],
    ['税目', 'tax'],
    ['届出', 'name'],
    ['提出が必要な場合', 'when'],
    ['提出期限', 'dueDate'],
    ['期限の定め', 'deadlineText'],
    ['効力', 'effective'],
    ['根拠条文', 'basis'],
    ['休日の扱い', 'holiday'],
    ['状況', 'status'],
    ['備考', 'note'],
  ];

  var LABELS = {
    scope: { startup: '設立・開業時', periodic: '事業年度ごと' },
    holiday: { shift: '休日なら翌平日', noShift: '延長なし', unconfirmed: '延長なしで表示（未確認）' },
    status: { filed: '提出済', na: '対象外', '': '' },
  };

  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(items) {
    var lines = [CSV_COLUMNS.map(function (c) { return c[0]; }).join(',')];
    items.forEach(function (it) {
      lines.push(
        CSV_COLUMNS.map(function (c) {
          var v = it[c[1]];
          if (LABELS[c[1]]) v = LABELS[c[1]][v] != null ? LABELS[c[1]][v] : v;
          return csvCell(v);
        }).join(','),
      );
    });
    return lines.join('\r\n') + '\r\n';
  }

  return {
    computeFilings: computeFilings,
    validate: validate,
    toCsv: toCsv,
    LABELS: LABELS,
  };
});
