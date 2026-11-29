/*
 * 税務期限エンジン（計算ロジック）
 *
 * 画面（index.html / app.js）から独立した純粋な計算モジュールです。
 * ブラウザ・Node.js・Google Apps Script・kintone のどれでも同じファイルを読み込めるよう、
 * 外部ライブラリを使わず、グローバル変数 DeadlineEngine または module.exports として公開します。
 *
 * 祝日データは引数で渡します（data/holidays.json の内容）。ファイル読み込みはこのモジュールでは行いません。
 *
 * 日付はすべて 'YYYY-MM-DD' 形式の文字列で扱い、タイムゾーンの影響を受けないよう内部では UTC で計算します。
 *
 * 各ルールの根拠条文は README.md の「根拠資料」に確認先を記載しています。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.DeadlineEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // ---------------------------------------------------------------------------
  // しきい値（すべて円）
  // ---------------------------------------------------------------------------
  var THRESHOLDS = {
    // 法人税法71条1項ただし書：前期法人税額 ÷ 前期月数 × 6 が 10万円以下なら中間申告不要
    corpTaxInterim: 100000,
    // 消費税法42条1項ただし書：前期確定消費税額 ÷ 前期月数 が 400万円以下なら一月中間申告不要（年11回）
    consumptionMonthly: 4000000,
    // 消費税法42条4項ただし書：前期確定消費税額 ÷ 前期月数 × 3 が 100万円以下なら三月中間申告不要（年3回）
    consumptionQuarterly: 1000000,
    // 消費税法42条6項ただし書：前期確定消費税額 ÷ 前期月数 × 6 が 24万円以下なら六月中間申告不要（年1回）
    consumptionHalf: 240000,
  };

  var HOLIDAY_RULE_NATIONAL = '通法10②、通令2②';
  var HOLIDAY_RULE_LOCAL = '地方税法20の5②、地方税法施行令6の18②';

  // ---------------------------------------------------------------------------
  // 日付ユーティリティ
  // ---------------------------------------------------------------------------
  var WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土'];

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function toIso(date) {
    return date.getUTCFullYear() + '-' + pad2(date.getUTCMonth() + 1) + '-' + pad2(date.getUTCDate());
  }

  function fromIso(iso) {
    var p = iso.split('-');
    return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2])));
  }

  function ymd(y, m, d) {
    return toIso(new Date(Date.UTC(y, m - 1, d)));
  }

  function addDays(iso, n) {
    var d = fromIso(iso);
    d.setUTCDate(d.getUTCDate() + n);
    return toIso(d);
  }

  function weekdayOf(iso) {
    return WEEKDAYS[fromIso(iso).getUTCDay()];
  }

  // 「月の通し番号」= 年 × 12 + (月 − 1)。月をまたぐ計算を単純な足し算にするため。
  function monthIndex(y, m) {
    return y * 12 + (m - 1);
  }

  function yearOfIndex(idx) {
    return Math.floor(idx / 12);
  }

  function monthOfIndex(idx) {
    return (idx % 12) + 1;
  }

  // 通し番号 idx の月の末日
  function endOfMonth(idx) {
    return toIso(new Date(Date.UTC(yearOfIndex(idx), monthOfIndex(idx), 0)));
  }

  // 通し番号 idx の月の d 日
  function dayOfMonth(idx, d) {
    return ymd(yearOfIndex(idx), monthOfIndex(idx), d);
  }

  function monthLabel(idx) {
    return yearOfIndex(idx) + '年' + monthOfIndex(idx) + '月';
  }

  // 'YYYY年M月〜YYYY年M月分'（同じ月なら 'YYYY年M月分'）
  function periodLabel(fromIdx, toIdx) {
    if (fromIdx === toIdx) return monthLabel(fromIdx) + '分';
    return monthLabel(fromIdx) + '〜' + monthLabel(toIdx) + '分';
  }

  // ---------------------------------------------------------------------------
  // 休日判定（国税通則法10条2項・同施行令2条2項）
  //   日曜日、国民の祝日に関する法律に規定する休日、一般の休日（1/2・1/3。通則法基本通達10条関係4）、
  //   土曜日、12/29〜12/31 に当たるときは、その翌日を期限とみなす。
  //   → 翌日も休日なら、さらに翌日へ。結果として「翌日以後で最初の平日」になる。
  // ---------------------------------------------------------------------------
  function holidayMap(holidays) {
    if (!holidays) return {};
    // data/holidays.json の形式 { holidays: {...} } でも、{ 'YYYY-MM-DD': '名称' } でも受け付ける
    return holidays.holidays && typeof holidays.holidays === 'object' ? holidays.holidays : holidays;
  }

  // 休日ならその理由（文字列）、平日なら null。
  //   local（地方税）が true のときは 1/2・1/3 を休日として扱わない（保守的な扱い）。
  //   地方税法20の5②・同施行令6の18②が明示するのは日曜・祝日等・土曜・12/29〜12/31 だけで、
  //   1/2・1/3 は民法142条の「その他の休日」や自治体の休日条例（地方自治法4の2④）によるため、一次資料で確定できていない。
  function nonBusinessReason(iso, holidays, local) {
    var map = holidayMap(holidays);
    var md = iso.slice(5);
    if (map[iso]) return '祝日（' + map[iso] + '）';
    if (!local && (md === '01-02' || md === '01-03')) return '年始の休日（' + Number(iso.slice(8)) + '日）';
    if (md === '12-29' || md === '12-30' || md === '12-31') return '年末の休日（12/' + Number(iso.slice(8)) + '）';
    var wd = fromIso(iso).getUTCDay();
    if (wd === 0) return '日曜日';
    if (wd === 6) return '土曜日';
    return null;
  }

  function isBusinessDay(iso, holidays, local) {
    return nonBusinessReason(iso, holidays, local) === null;
  }

  // iso が休日なら翌日以後で最初の平日を返す。平日ならそのまま。
  function adjustToBusinessDay(iso, holidays, local) {
    var d = iso;
    var guard = 0;
    while (!isBusinessDay(d, holidays, local)) {
      d = addDays(d, 1);
      if (++guard > 31) throw new Error('平日が見つかりません: ' + iso);
    }
    return d;
  }

  // ---------------------------------------------------------------------------
  // 期限項目の生成
  // ---------------------------------------------------------------------------
  function makeItem(statutoryDate, fields, holidays) {
    var local = !!fields.local;
    var dueDate = adjustToBusinessDay(statutoryDate, holidays, local);
    var holidayRule = fields.local ? HOLIDAY_RULE_LOCAL : HOLIDAY_RULE_NATIONAL;
    var item = {
      dueDate: dueDate,
      weekday: weekdayOf(dueDate),
      statutoryDate: statutoryDate,
      shifted: dueDate !== statutoryDate,
      shiftReason: dueDate !== statutoryDate ? nonBusinessReason(statutoryDate, holidays, local) : null,
      tax: fields.tax,
      procedure: fields.procedure,
      period: fields.period,
      basis: fields.basis,
      statutoryBasis: fields.basis, // 休日延長の条文を付ける前の根拠条文
      holidayRule: holidayRule,
      note: fields.note || '',
      category: fields.category,
      order: fields.order || 0,
    };
    if (item.shifted) {
      item.basis = item.basis + '（休日による延長: ' + holidayRule + '）';
    }
    var dmd = dueDate.slice(5);
    if (local && (dmd === '01-02' || dmd === '01-03')) {
      item.note = (item.note ? item.note + ' ' : '') +
        '1/2・1/3 を地方税の休日として扱うかを一次資料で確定できていないため、休日としない早い方の日付を表示しています（自治体の休日条例により翌日以後に延びる場合があります。地方自治法4の2④）。';
    }
    return item;
  }

  function formatYen(n) {
    return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '円';
  }

  // ---- 期間計算（民法143条：暦による期間の計算） -------------------------------

  function daysInMonthIdx(idx) {
    return Number(endOfMonth(idx).slice(8));
  }

  // startIso（その日を含む）から months か月の期間の末日。
  //   月の初日から起算するときは、最後の月の末日。
  //   それ以外は、最後の月の起算日に応当する日の前日（応当日がなければその月の末日）。（民法143②）
  function periodEnd(startIso, months) {
    var y = Number(startIso.slice(0, 4));
    var m = Number(startIso.slice(5, 7));
    var d = Number(startIso.slice(8, 10));
    var idx = monthIndex(y, m) + months;
    if (d === 1) return endOfMonth(idx - 1);
    if (d <= daysInMonthIdx(idx)) return addDays(dayOfMonth(idx, d), -1);
    return endOfMonth(idx);
  }

  // 「X の翌日から n か月以内」の末日（期間は翌日の午前0時から始まる）
  function monthsAfter(iso, n) {
    return periodEnd(addDays(iso, 1), n);
  }

  // 期間 start〜end の月数（暦に従い、1か月未満の端数は1か月）
  function monthsOf(start, end) {
    var n = 1;
    while (periodEnd(start, n) < end) n++;
    return n;
  }

  function isMonthStart(iso) {
    return iso.slice(8) === '01';
  }

  function isMonthEnd(iso) {
    return addDays(iso, 1).slice(8) === '01';
  }

  function idxOf(iso) {
    return monthIndex(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)));
  }

  function dateLabel(iso) {
    return Number(iso.slice(0, 4)) + '年' + Number(iso.slice(5, 7)) + '月' + Number(iso.slice(8, 10)) + '日';
  }

  // 期間の表示名。月の初日〜月末なら「2026年4月〜2026年6月分」、それ以外は日付で表示。
  function rangeLabel(start, end, suffix) {
    if (isMonthStart(start) && isMonthEnd(end)) {
      var a = idxOf(start);
      var b = idxOf(end);
      return (a === b ? monthLabel(a) : monthLabel(a) + '〜' + monthLabel(b)) + suffix;
    }
    return dateLabel(start) + '〜' + dateLabel(end) + suffix;
  }

  // ---- 事業年度の組み立て ------------------------------------------------------

  /**
   * 対象年の前後の事業年度を組み立てる。
   *   - 通常: 決算月 fiscalEndMonth の月末で区切った12か月の事業年度
   *   - 決算期変更 fiscalChange: { newEndMonth, firstNewEnd }
   *       firstNewEnd（変更後最初の決算日・月末）より前は旧決算月、後は新決算月で区切る
   *   - 設立日 establishedDate: その日を含む事業年度を「設立後最初の事業年度」とし、開始日を設立日にする
   * 戻り値: [{ start, end, months, isFirst, prevMonths }]（end の昇順）
   */
  function buildFiscalYears(input, fromYear, toYear) {
    var change = input.fiscalChange || null;
    var ends = [];
    for (var idx = monthIndex(fromYear - 1, 1); idx <= monthIndex(toYear, 12); idx++) {
      var e = endOfMonth(idx);
      var mon = monthOfIndex(idx);
      var month = input.fiscalEndMonth;
      if (change) {
        if (e === change.firstNewEnd) {
          ends.push(e);
          continue;
        }
        if (e > change.firstNewEnd) month = change.newEndMonth;
      }
      if (mon === month) ends.push(e);
    }
    var years = [];
    for (var i = 0; i < ends.length; i++) {
      var start = i === 0 ? dayOfMonth(idxOf(ends[0]) - 11, 1) : addDays(ends[i - 1], 1);
      years.push({ start: start, end: ends[i], isFirst: false });
    }
    if (input.establishedDate) {
      years = years.filter(function (fy) {
        return fy.end >= input.establishedDate;
      });
      if (years.length && years[0].start <= input.establishedDate) {
        years[0].start = input.establishedDate;
        years[0].isFirst = true;
      }
    }
    years.forEach(function (fy, j) {
      fy.months = monthsOf(fy.start, fy.end);
      if (input.prevFiscalMonths != null) fy.prevMonths = input.prevFiscalMonths;
      else fy.prevMonths = j > 0 ? years[j - 1].months : 12;
      fy.label = rangeLabel(fy.start, fy.end, '期');
    });
    // 範囲の最初の事業年度は、実際には前の事業年度があるかどうかわからないので、設立年度でない限り直前は12か月とみなす
    return years.filter(function (fy) {
      return fy.end >= ymd(fromYear, 1, 1);
    });
  }

  // ---- 消費税の中間申告（法人・個人共通） ---------------------------------------

  /**
   * 課税期間 { start, end, months } の消費税の中間申告の期限を作る（消法42①④⑥）。
   * opts:
   *   prevTax, prevMonths  直前の課税期間の確定消費税額（国税分）と月数
   *   excluded             中間申告の対象外の課税期間（新設法人の設立初年度・個人の開業年）
   *   isCorporation        法人なら true（3か月以下・6か月以下の課税期間は対象外）
   *   delayFirstTwo        開始後2か月分の期限を「開始日から3か月を経過した日から2か月以内」にする
   *   delayBasis           delayFirstTwo の根拠（消令63の2① / 措令46の2①）
   *   label                表示用の課税期間名
   */
  function consumptionInterimItems(period, opts, holidays) {
    var items = [];
    if (opts.prevTax == null || opts.excluded) return items;
    var count = consumptionInterimCount(opts.prevTax, opts.prevMonths);
    if (count === 0) return items;
    var baseNote =
      '直前の課税期間の確定消費税額（国税分・入力値）' + formatYen(opts.prevTax) +
      (opts.prevMonths !== 12 ? '（' + opts.prevMonths + 'か月）' : '') + 'に基づき年' + count + '回。';

    function push(due, k, subStart, subEnd, basis, note, total) {
      items.push(
        makeItem(
          due,
          {
            tax: '消費税・地方消費税',
            procedure: '中間申告・納付（年' + count + '回' + (total > 1 ? '・第' + (k + 1) + '回' : '') + '）',
            period: opts.label + '（' + rangeLabel(subStart, subEnd, '分') + '）',
            basis: basis,
            note: note,
            category: 'consumption-tax',
            order: 21,
          },
          holidays,
        ),
      );
    }

    // 期間を n か月ごとに区切る（最後の期間は除く）
    function split(n) {
      var parts = [];
      var k = 0;
      while (true) {
        var subStart = k === 0 ? period.start : addDays(periodEnd(period.start, k * n), 1);
        var subEnd = periodEnd(period.start, (k + 1) * n);
        if (subEnd >= period.end) break; // 最後の期間（端数を含む）は確定申告で精算
        parts.push([subStart, subEnd]);
        k++;
      }
      return parts;
    }

    if (count === 11) {
      if (opts.isCorporation && period.months <= 3) return items;
      var monthly = split(1);
      var twoMonthsEnd = periodEnd(period.start, 2);
      monthly.forEach(function (p, k) {
        var due;
        var basis = '消法42①';
        var note = baseNote;
        if (opts.delayFirstTwo && p[1] <= twoMonthsEnd) {
          due = monthsAfter(periodEnd(period.start, 3), 2);
          basis = '消法42①、' + opts.delayBasis;
          note += opts.delayNote || '';
        } else if (k === 0) {
          // 開始後1か月分は「開始日から2月を経過した日から2月以内」（消法42①かっこ書）
          due = monthsAfter(periodEnd(period.start, 2), 2);
        } else {
          due = monthsAfter(p[1], 2);
        }
        push(due, k, p[0], p[1], basis, note, monthly.length);
      });
    } else if (count === 3) {
      if (opts.isCorporation && period.months <= 3) return items;
      var quarters = split(3);
      quarters.forEach(function (p, k) {
        push(monthsAfter(p[1], 2), k, p[0], p[1], '消法42④', baseNote, quarters.length);
      });
    } else if (count === 1) {
      if (opts.isCorporation && period.months <= 6) return items;
      var halfEnd = periodEnd(period.start, 6);
      if (halfEnd >= period.end) return items;
      push(monthsAfter(halfEnd, 2), 0, period.start, halfEnd, '消法42⑥', baseNote, 1);
    }
    return items;
  }

  // ---- 法人 -----------------------------------------------------------------

  // 法人税の中間申告の判定（法法71①）
  function corpTaxInterimRequired(prevCorpTax, prevMonths) {
    var amount = (prevCorpTax / prevMonths) * 6;
    return { required: amount > THRESHOLDS.corpTaxInterim, amount: amount };
  }

  // 消費税の中間申告の回数（消法42①④⑥）。0, 1, 3, 11 のいずれか。
  function consumptionInterimCount(prevConsumptionTax, prevMonths) {
    var monthly = prevConsumptionTax / prevMonths;
    if (monthly > THRESHOLDS.consumptionMonthly) return 11;
    if (monthly * 3 > THRESHOLDS.consumptionQuarterly) return 3;
    if (monthly * 6 > THRESHOLDS.consumptionHalf) return 1;
    return 0;
  }

  // 防衛特別法人税の課税事業年度（令和8年4月1日以後に開始する事業年度。防衛財確法11）
  var DEFENSE_CORP_TAX_START = '2026-04-01';

  function corpExtensionMonths(input) {
    if (!input.corpTaxExtension) return 0;
    return input.corpTaxExtensionMonths || 1;
  }

  // 事業年度 fy の期限（国税・地方税）を作る
  function corporateFiscalYearItems(input, fy, holidays) {
    var items = [];
    var fyLabel = fy.label;
    var extMonths = corpExtensionMonths(input);
    var corpExt = extMonths > 0;
    var defense = fy.start >= DEFENSE_CORP_TAX_START;
    var corpTaxName = defense ? '法人税・地方法人税・防衛特別法人税' : '法人税・地方法人税';
    var extLabel = corpExt ? '（申告期限の延長特例: +' + extMonths + 'か月）' : '';

    // 法人税の確定申告（法法74①、延長特例は法法75の2①）
    var corpFinalDate = monthsAfter(fy.end, 2 + extMonths);
    var corpNote = '';
    if (corpExt) {
      corpNote = '延長期間の法人税には利子税がかかります。';
      if (extMonths > 1) corpNote += '延長月数（' + extMonths + 'か月）は税務署長の指定によります（法法75の2①一・二）。';
    }
    if (defense) corpNote += '令和8年4月1日以後に開始する事業年度は防衛特別法人税の申告も同じ期限です（基準法人税額から500万円を控除した額に4%）。';
    items.push(
      makeItem(
        corpFinalDate,
        {
          tax: corpTaxName,
          procedure: '確定申告・納付' + extLabel,
          period: fyLabel,
          basis: (corpExt ? '法法74①、75の2①' : '法法74①') + (defense ? '、防衛財確法25①' + (corpExt ? '④' : '') : ''),
          note: corpNote,
          category: 'corp-tax',
          order: 10,
        },
        holidays,
      ),
    );

    // 法人税の中間申告（法法71①）。設立後最初の事業年度と6か月以下の事業年度は対象外
    var corpInterim = false;
    var interimDate = null;
    var halfEnd = periodEnd(fy.start, 6);
    if (input.prevCorpTax != null && !fy.isFirst && fy.months > 6) {
      var ct = corpTaxInterimRequired(input.prevCorpTax, fy.prevMonths);
      if (ct.required) {
        corpInterim = true;
        interimDate = monthsAfter(halfEnd, 2); // 6月経過日（halfEnd の翌日）から2月以内
        items.push(
          makeItem(
            interimDate,
            {
              tax: corpTaxName,
              procedure: '中間申告・納付',
              period: fyLabel + '（' + rangeLabel(fy.start, halfEnd, '分') + '）',
              basis: '法法71①' + (defense ? '、防衛財確法21①' : ''),
              note:
                '前期法人税額（入力値）×6/' + fy.prevMonths + ' = ' + formatYen(ct.amount) +
                ' > 10万円のため必要。仮決算による中間申告（法法72）も選択可。',
              category: 'corp-tax',
              order: 11,
            },
            holidays,
          ),
        );
      }
    }

    // 法人住民税（道府県民税・市町村民税）: 法人税の申告書の提出期限までに申告納付（地方税法53①、321の8①）
    items.push(
      makeItem(
        corpFinalDate,
        {
          tax: '法人住民税（道府県民税・市町村民税）',
          procedure: '確定申告・納付' + extLabel,
          period: fyLabel,
          basis: '地方税法53①、321の8①',
          note: '法人税の確定申告書の提出期限（延長後の期限を含む）までに申告納付します。法人税額がなくても均等割の申告が必要です。',
          category: 'local-corp',
          local: true,
          order: 12,
        },
        holidays,
      ),
    );

    // 法人事業税・特別法人事業税: 事業年度終了の日から2か月以内（地方税法72の25①・72の28①、特別法人事業税法9）
    //   延長は法人税とは別に都道府県知事の承認が必要（地方税法72の25③）
    var bizExt = !!input.enterpriseTaxExtension;
    var bizExtMonths = bizExt ? input.enterpriseTaxExtensionMonths || extMonths || 1 : 0;
    var bizBasis = (corpInterim ? '地方税法72の28①' : '地方税法72の25①') + (bizExt ? '、72の25③' : '') + '、特別法人事業税法9';
    items.push(
      makeItem(
        monthsAfter(fy.end, 2 + bizExtMonths),
        {
          tax: '法人事業税・特別法人事業税',
          procedure: '確定申告・納付' + (bizExt ? '（申告期限の延長: +' + bizExtMonths + 'か月）' : ''),
          period: fyLabel,
          basis: bizBasis,
          note: bizExt
            ? '事業税の申告期限の延長は、都道府県知事の承認を受けている場合に限ります（地方税法72の25③）。'
            : '',
          category: 'local-corp',
          local: true,
          order: 13,
        },
        holidays,
      ),
    );

    // 地方税の中間申告: 法人税の中間申告が必要な法人（地方税法53①・321の8①、72の26①⑧）
    if (corpInterim) {
      var interimPeriod = fyLabel + '（' + rangeLabel(fy.start, halfEnd, '分') + '）';
      items.push(
        makeItem(
          interimDate,
          {
            tax: '法人住民税（道府県民税・市町村民税）',
            procedure: '中間申告・納付',
            period: interimPeriod,
            basis: '地方税法53①、321の8①',
            note: '法人税の中間申告書の提出期限までに申告納付します。',
            category: 'local-corp',
            local: true,
            order: 12,
          },
          holidays,
        ),
        makeItem(
          interimDate,
          {
            tax: '法人事業税・特別法人事業税',
            procedure: '中間申告・納付',
            period: interimPeriod,
            basis: '地方税法72の26①、特別法人事業税法9',
            note: '',
            category: 'local-corp',
            local: true,
            order: 13,
          },
          holidays,
        ),
      );
    }

    // 消費税の確定申告（消法45①、延長特例は消法45の2①: 法人税の延長特例を受けている法人だけ。+1か月）
    var consExt = !!input.consumptionTaxExtension && corpExt;
    items.push(
      makeItem(
        monthsAfter(fy.end, consExt ? 3 : 2),
        {
          tax: '消費税・地方消費税',
          procedure: '確定申告・納付' + (consExt ? '（申告期限の延長特例: +1か月）' : ''),
          period: fyLabel,
          basis: consExt ? '消法45①、45の2①' : '消法45①',
          note: consExt ? '延長期間の消費税には利子税がかかります。' : '',
          category: 'consumption-tax',
          order: 20,
        },
        holidays,
      ),
    );

    // 消費税の中間申告（消法42）
    items = items.concat(
      consumptionInterimItems(
        fy,
        {
          prevTax: input.prevConsumptionTax,
          prevMonths: fy.prevMonths,
          excluded: fy.isFirst,
          isCorporation: true,
          delayFirstTwo: consExt,
          delayBasis: '消令63の2①',
          delayNote: '消費税の延長特例を受けているため、開始後2か月分の期限が後ろにずれます。',
          label: fyLabel,
        },
        holidays,
      ),
    );
    return items;
  }

  // ---- 個人 -----------------------------------------------------------------

  // 令和9年分以後の所得税には防衛特別所得税が併せて課される（防衛財確法5の5①）
  var DEFENSE_INCOME_TAX_FIRST_YEAR = 2027;

  function incomeTaxName(taxYear) {
    return taxYear >= DEFENSE_INCOME_TAX_FIRST_YEAR ? '所得税・防衛特別所得税・復興特別所得税' : '所得税・復興特別所得税';
  }

  // 暦年 taxYear 分の所得税・消費税と、その年の予定納税・消費税の中間申告
  function individualYearItems(taxYear, input, holidays) {
    var next = taxYear + 1;
    var defense = taxYear >= DEFENSE_INCOME_TAX_FIRST_YEAR;
    var yosanNote = defense
      ? '予定納税基準額とその2.1%の合計が15万円以上の場合（6/15までに税務署から通知。防衛財確法5の13①）。'
      : '予定納税基準額が15万円以上の場合（6/15までに税務署から通知）。';
    var items = [
      makeItem(
        ymd(next, 3, 15),
        {
          tax: incomeTaxName(taxYear),
          procedure: '確定申告・納付',
          period: taxYear + '年分',
          basis: '所法120①' + (defense ? '、防衛財確法5の14①' : ''),
          note: '申告期間は原則2/16から。納付期限も同日（国税庁タックスアンサーNo.2020）。',
          category: 'income-tax',
          order: 10,
        },
        holidays,
      ),
      makeItem(
        ymd(next, 3, 31),
        {
          tax: '消費税・地方消費税',
          procedure: '確定申告・納付',
          period: taxYear + '年分',
          basis: '措法86の4①',
          note: '課税事業者の場合。',
          category: 'consumption-tax',
          order: 20,
        },
        holidays,
      ),
      makeItem(
        ymd(taxYear, 7, 31),
        {
          tax: incomeTaxName(taxYear),
          procedure: '予定納税（第1期）',
          period: taxYear + '年分',
          basis: '所法104①' + (defense ? '、防衛財確法5の13①' : ''),
          note: yosanNote + '納期は7/1〜7/31。',
          category: 'income-tax',
          order: 11,
        },
        holidays,
      ),
      makeItem(
        ymd(taxYear, 11, 30),
        {
          tax: incomeTaxName(taxYear),
          procedure: '予定納税（第2期）',
          period: taxYear + '年分',
          basis: '所法104①' + (defense ? '、防衛財確法5の13①' : ''),
          note: yosanNote + '納期は11/1〜11/30。',
          category: 'income-tax',
          order: 11,
        },
        holidays,
      ),
    ];
    // 消費税の中間申告（消法42。個人は1〜2月分の期限が措令46の2①で後ろにずれる）
    var period = { start: ymd(taxYear, 1, 1), end: ymd(taxYear, 12, 31), months: 12 };
    return items.concat(
      consumptionInterimItems(
        period,
        {
          prevTax: input.prevConsumptionTax,
          prevMonths: 12,
          excluded: input.businessStartYear != null && taxYear <= input.businessStartYear,
          isCorporation: false,
          delayFirstTwo: true,
          delayBasis: '措令46の2①',
          delayNote: '個人事業者は確定申告期限が3/31のため、1・2月分も5月末が期限です。',
          label: taxYear + '年分',
        },
        holidays,
      ),
    );
  }

  // ---- 共通（法人・個人） --------------------------------------------------

  // 令和9年1月1日以後に行う源泉徴収には防衛特別所得税を併せて徴収する（防衛財確法5の26①）
  function withholdingName(payYear) {
    return payYear >= DEFENSE_INCOME_TAX_FIRST_YEAR
      ? '源泉所得税・防衛特別所得税・復興特別所得税'
      : '源泉所得税・復興特別所得税';
  }

  function withholdingBasis(base, payYear) {
    return base + (payYear >= DEFENSE_INCOME_TAX_FIRST_YEAR ? '、防衛財確法5の26①' : '');
  }

  // 源泉所得税（原則: 支払月の翌月10日）。支払月 payIdx の分。
  function withholdingMonthlyItem(payIdx, holidays) {
    var py = yearOfIndex(payIdx);
    return makeItem(
      dayOfMonth(payIdx + 1, 10),
      {
        tax: withholdingName(py),
        procedure: '納付',
        period: monthLabel(payIdx) + '支払分',
        basis: withholdingBasis('所法183①、199、204①ほか', py),
        note: '',
        category: 'withholding',
        order: 30,
      },
      holidays,
    );
  }

  // 源泉所得税の納期の特例（所法216）。暦年 payYear の上期・下期。
  function withholdingSpecialItems(payYear, holidays) {
    var note =
      '納期の特例の対象は給与・退職手当等と所法204①二の報酬・料金（税理士・弁護士等）に限られます。それ以外の源泉所得税は翌月10日が期限です。';
    return [
      makeItem(
        ymd(payYear, 7, 10),
        {
          tax: withholdingName(payYear),
          procedure: '納付（納期の特例）',
          period: payYear + '年1月〜6月支払分',
          basis: withholdingBasis('所法216', payYear),
          note: note,
          category: 'withholding',
          order: 30,
        },
        holidays,
      ),
      makeItem(
        ymd(payYear + 1, 1, 20),
        {
          tax: withholdingName(payYear),
          procedure: '納付（納期の特例）',
          period: payYear + '年7月〜12月支払分',
          basis: withholdingBasis('所法216', payYear),
          note: note,
          category: 'withholding',
          order: 30,
        },
        holidays,
      ),
    ];
  }

  // 1/31 期限の3手続（償却資産申告・法定調書・給与支払報告書）。dueYear 年の1/31 期限分。
  function january31Items(dueYear, holidays) {
    var prev = dueYear - 1;
    var hoteiNote = '主な法定調書（源泉徴収票・支払調書等）と合計表。';
    if (dueYear >= 2027) {
      hoteiNote +=
        '令和9年1月1日以後に提出する給与所得の源泉徴収票は、市区町村へ給与支払報告書を提出すれば税務署へ提出したものとみなされます（国税庁タックスアンサーNo.7411）。';
    }
    return [
      makeItem(
        ymd(dueYear, 1, 31),
        {
          tax: '固定資産税（償却資産）',
          procedure: '償却資産申告（市町村）',
          period: dueYear + '年1月1日現在',
          basis: '地方税法383',
          note: '事業用の償却資産を所有している場合。',
          category: 'local',
          local: true,
          order: 40,
        },
        holidays,
      ),
      makeItem(
        ymd(dueYear, 1, 31),
        {
          tax: '所得税（法定調書）',
          procedure: '法定調書・同合計表の提出（税務署）',
          period: prev + '年支払分',
          basis: '所法225①、226①ほか',
          note: hoteiNote,
          category: 'statutory-report',
          order: 41,
        },
        holidays,
      ),
      makeItem(
        ymd(dueYear, 1, 31),
        {
          tax: '個人住民税',
          procedure: '給与支払報告書の提出（市町村）',
          period: prev + '年支払分',
          basis: '地方税法317の6①',
          note: '',
          category: 'local',
          local: true,
          order: 42,
        },
        holidays,
      ),
    ];
  }

  // ---------------------------------------------------------------------------
  // 入力チェック
  // ---------------------------------------------------------------------------
  var ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

  function isValidIso(v) {
    if (typeof v !== 'string' || !ISO_DATE.test(v)) return false;
    return toIso(fromIso(v)) === v;
  }

  function validate(input) {
    var errors = [];
    if (!input || typeof input !== 'object') return ['入力がありません。'];
    if (input.entityType !== 'corporation' && input.entityType !== 'individual') {
      errors.push('区分は corporation（法人）または individual（個人）を指定してください。');
    }
    if (!Number.isInteger(input.year) || input.year < 1900 || input.year > 2999) {
      errors.push('対象年は西暦の整数で指定してください。');
    }
    if (input.prevConsumptionTax != null) {
      var pc = input.prevConsumptionTax;
      if (typeof pc !== 'number' || !isFinite(pc) || pc < 0) {
        errors.push('prevConsumptionTax は0以上の数値で指定してください（未入力は null）。');
      }
    }
    if (input.entityType === 'corporation') {
      if (!Number.isInteger(input.fiscalEndMonth) || input.fiscalEndMonth < 1 || input.fiscalEndMonth > 12) {
        errors.push('決算月は1〜12の整数で指定してください。');
      }
      var v = input.prevCorpTax;
      if (v != null && (typeof v !== 'number' || !isFinite(v) || v < 0)) {
        errors.push('prevCorpTax は0以上の数値で指定してください（未入力は null）。');
      }
      if (input.prevFiscalMonths != null) {
        var pm = input.prevFiscalMonths;
        if (!Number.isInteger(pm) || pm < 1 || pm > 12) errors.push('前期の月数は1〜12の整数で指定してください。');
      }
      ['corpTaxExtensionMonths', 'enterpriseTaxExtensionMonths'].forEach(function (key) {
        var n = input[key];
        if (n != null && (!Number.isInteger(n) || n < 1 || n > 4)) {
          errors.push(key + ' （延長月数）は1〜4の整数で指定してください。');
        }
      });
      if (input.establishedDate != null && !isValidIso(input.establishedDate)) {
        errors.push('設立日は YYYY-MM-DD 形式の日付で指定してください。');
      }
      var ch = input.fiscalChange;
      if (ch != null) {
        if (!Number.isInteger(ch.newEndMonth) || ch.newEndMonth < 1 || ch.newEndMonth > 12) {
          errors.push('変更後の決算月は1〜12の整数で指定してください。');
        }
        if (!isValidIso(ch.firstNewEnd) || !isMonthEnd(ch.firstNewEnd)) {
          errors.push('変更後最初の決算日は月末の日付（YYYY-MM-DD）で指定してください。');
        } else if (Number(ch.firstNewEnd.slice(5, 7)) !== ch.newEndMonth) {
          errors.push('変更後最初の決算日の月が、変更後の決算月と一致しません。');
        }
      }
    }
    if (input.entityType === 'individual' && input.businessStartYear != null) {
      if (!Number.isInteger(input.businessStartYear)) errors.push('開業年は西暦の整数で指定してください。');
    }
    return errors;
  }

  // ---------------------------------------------------------------------------
  // メイン
  // ---------------------------------------------------------------------------

  /**
   * 対象年（1月1日〜12月31日）に期限が到来する申告・納付の一覧を返す。
   *
   * @param {object} input
   *   entityType               'corporation' | 'individual'
   *   year                     対象年（西暦）
   *   withholdingSpecial       源泉所得税の納期の特例の承認あり
   *   -- 法人のみ --
   *   fiscalEndMonth           決算月（1〜12。事業年度は12か月、末日決算を前提）
   *   corpTaxExtension         法人税の申告期限の延長特例あり
   *   consumptionTaxExtension  消費税の申告期限の延長特例あり（法人税の延長特例が前提）
   *   prevCorpTax              前期の法人税額（円）。null なら中間申告を判定しない
   *   prevConsumptionTax       前期の確定消費税額（国税分、円）。null なら中間申告を判定しない
   *   prevFiscalMonths         前期の月数（省略時は組み立てた事業年度から自動。不明なら12）
   *   corpTaxExtensionMonths   法人税の延長月数（1〜4。省略時1。法法75の2①一・二）
   *   enterpriseTaxExtension   法人事業税の申告期限の延長（知事の承認）あり（地方税法72の25③）
   *   enterpriseTaxExtensionMonths 事業税の延長月数（省略時は法人税と同じ）
   *   establishedDate          設立日（'YYYY-MM-DD'）。その日を含む事業年度を設立後最初の事業年度とする
   *   fiscalChange             決算期変更 { newEndMonth, firstNewEnd: 'YYYY-MM-DD'（変更後最初の決算日・月末） }
   *   -- 個人のみ --
   *   prevConsumptionTax       前年の確定消費税額（国税分、円）
   *   businessStartYear        開業年（その年分は消費税の中間申告なし）
   * @param {object} options
   *   holidays                 祝日データ（data/holidays.json の内容、または { 'YYYY-MM-DD': '名称' }）
   * @returns {{ items: object[], warnings: string[] }}
   */
  function computeDeadlines(input, options) {
    var errors = validate(input);
    if (errors.length) {
      var err = new Error(errors.join('\n'));
      err.validationErrors = errors;
      throw err;
    }
    var holidays = (options && options.holidays) || null;
    var year = input.year;
    var warnings = [];
    var candidates = [];

    if (!holidays) {
      warnings.push('祝日データが渡されていないため、土日・年末年始のみで休日判定しています。');
    } else if (holidays.firstYear != null && (year < holidays.firstYear || year > holidays.lastYear)) {
      warnings.push(
        year + '年の祝日データがありません（同梱データは' + holidays.firstYear + '〜' + holidays.lastYear +
          '年）。祝日による延長が反映されていない可能性があります。data/holidays.json を更新してください。',
      );
    }

    if (input.entityType === 'corporation') {
      // 対象年に期限が来うる事業年度（前々年〜翌年に終了する事業年度）をまとめて計算し、後で絞り込む
      var fiscalYears = buildFiscalYears(input, year - 2, year + 1);
      fiscalYears.forEach(function (fy) {
        candidates = candidates.concat(corporateFiscalYearItems(input, fy, holidays));
      });
      var related = fiscalYears.filter(function (fy) {
        return fy.end >= ymd(year - 1, 1, 1) && fy.start <= ymd(year, 12, 31);
      });
      related.forEach(function (fy) {
        if (fy.isFirst) {
          warnings.push(
            fy.label + 'は設立後最初の事業年度のため、法人税・地方税・消費税の中間申告はありません（法法71①、地方税法72の26①、消法42①④⑥）。',
          );
        } else if (fy.months !== 12) {
          warnings.push(
            fy.label + 'は' + fy.months + 'か月の事業年度です。6か月以下なら法人税の中間申告はなく（法法71①）、消費税の中間申告も期間の長さに応じて判定しています（消法42①④⑥）。',
          );
        }
      });
      if (input.consumptionTaxExtension && !input.corpTaxExtension) {
        warnings.push(
          '消費税の申告期限の延長特例は、法人税の申告期限の延長特例を受けている法人だけが使えます（消法45の2①）。消費税は延長なしで計算しました。',
        );
      }
      if (input.corpTaxExtension && !input.enterpriseTaxExtension) {
        warnings.push(
          '法人事業税は延長なし（事業年度終了の日から2か月以内）で計算しました。事業税の申告期限の延長は、法人税とは別に都道府県知事の承認が必要です（地方税法72の25③）。法人住民税は法人税の延長後の期限に連動します（地方税法53①）。',
        );
      }
      if (input.prevCorpTax == null) {
        warnings.push('前期の法人税額が未入力のため、法人税・地方税の中間申告は判定していません。');
      } else if (!corpTaxInterimRequired(input.prevCorpTax, input.prevFiscalMonths || 12).required) {
        warnings.push(
          '法人税の中間申告は不要と判定しました（前期法人税額×6/前期月数が10万円以下。法法71①ただし書）。法人住民税・法人事業税の中間申告も不要ですが、外形標準課税法人などは事業税の中間申告が必要です（地方税法72の26⑧ただし書）。',
        );
      }
      if (input.prevConsumptionTax == null) {
        warnings.push('前期の消費税額が未入力のため、消費税の中間申告は判定していません。');
      } else if (consumptionInterimCount(input.prevConsumptionTax, input.prevFiscalMonths || 12) === 0) {
        warnings.push(
          '消費税の中間申告は不要と判定しました（前期確定消費税額が年換算48万円以下）。任意の中間申告制度（消法42⑧）を届け出ている場合は年1回の中間申告が必要です。',
        );
      }
      if (input.prevCorpTax != null || input.prevConsumptionTax != null) {
        warnings.push(
          '中間申告は、入力した前期税額を対象年に期限が来るすべての中間申告に当てはめて判定しています。基礎となる「直前の事業年度」が異なる中間申告（例: 前年度分の年11回中間申告の最終回）が含まれる場合は、その事業年度の実績で確認してください。',
        );
      }
    } else {
      for (var taxYear = year - 1; taxYear <= year; taxYear++) {
        candidates = candidates.concat(individualYearItems(taxYear, input, holidays));
      }
      if (input.prevConsumptionTax == null) {
        warnings.push('前年の消費税額が未入力のため、消費税の中間申告は判定していません（課税事業者の場合は入力してください）。');
      } else if (consumptionInterimCount(input.prevConsumptionTax, 12) === 0) {
        warnings.push(
          '消費税の中間申告は不要と判定しました（前年の確定消費税額が48万円以下）。任意の中間申告制度（消法42⑧）を届け出ている場合は年1回の中間申告が必要です。',
        );
      } else {
        warnings.push(
          '消費税の中間申告は、入力した前年の消費税額を対象年に期限が来るすべての中間申告に当てはめて判定しています（前年分の年11回中間申告の11月分は翌年1月末が期限）。',
        );
      }
    }

    // 源泉所得税
    if (input.withholdingSpecial) {
      for (var py = year - 1; py <= year; py++) {
        candidates = candidates.concat(withholdingSpecialItems(py, holidays));
      }
    } else {
      for (var idx = monthIndex(year - 1, 11); idx <= monthIndex(year, 12); idx++) {
        candidates.push(withholdingMonthlyItem(idx, holidays));
      }
    }

    // 1/31 期限の手続
    for (var dy = year; dy <= year + 1; dy++) {
      candidates = candidates.concat(january31Items(dy, holidays));
    }

    var from = ymd(year, 1, 1);
    var to = ymd(year, 12, 31);
    var items = candidates.filter(function (it) {
      return it.dueDate >= from && it.dueDate <= to;
    });
    items.sort(function (a, b) {
      if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      if (a.order !== b.order) return a.order - b.order;
      return a.period < b.period ? -1 : a.period > b.period ? 1 : 0;
    });
    items.forEach(function (it) {
      delete it.order;
    });
    return { items: items, warnings: warnings };
  }

  // ---------------------------------------------------------------------------
  // CSV 書き出し
  // ---------------------------------------------------------------------------
  var CSV_COLUMNS = [
    ['期限日', 'dueDate'],
    ['曜日', 'weekday'],
    ['法定の期限（休日調整前）', 'statutoryDate'],
    ['税目', 'tax'],
    ['手続', 'procedure'],
    ['対象期間', 'period'],
    ['根拠条文', 'basis'],
    ['備考', 'note'],
  ];

  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  // 期限一覧を CSV 文字列にする（改行は CRLF。Excel 向けの BOM は呼び出し側で付ける）
  function toCsv(items) {
    var lines = [CSV_COLUMNS.map(function (c) { return csvCell(c[0]); }).join(',')];
    items.forEach(function (it) {
      lines.push(CSV_COLUMNS.map(function (c) { return csvCell(it[c[1]]); }).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  return {
    computeDeadlines: computeDeadlines,
    toCsv: toCsv,
    adjustToBusinessDay: adjustToBusinessDay,
    isBusinessDay: isBusinessDay,
    nonBusinessReason: nonBusinessReason,
    corpTaxInterimRequired: corpTaxInterimRequired,
    consumptionInterimCount: consumptionInterimCount,
    validate: validate,
    buildFiscalYears: buildFiscalYears,
    periodEnd: periodEnd,
    monthsAfter: monthsAfter,
    THRESHOLDS: THRESHOLDS,
  };
});
