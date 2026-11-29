/*
 * 期限ダッシュボード（集計ロジック）
 *
 * 顧問先台帳の全顧問先を期限エンジン（src/deadlines.js）と届出期限チェッカー（src/filings.js）に通し、
 * 今月・来月に期限が来るものと、期限が近いものを顧問先横断で一覧にします。
 *
 * ブラウザでは DeadlineEngine・FilingEngine・ClientLedger を先に読み込むと、グローバル変数 Dashboard として使えます。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./deadlines.js'), require('./filings.js'), require('./clients.js'));
  } else {
    root.Dashboard = factory(root.DeadlineEngine, root.FilingEngine, root.ClientLedger);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (deadlines, filings, ledger) {
  'use strict';

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  function addDays(iso, n) {
    var p = iso.split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2] + n));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }

  function monthStart(iso, offset) {
    var y = Number(iso.slice(0, 4));
    var m = Number(iso.slice(5, 7)) - 1 + offset;
    y += Math.floor(m / 12);
    m = ((m % 12) + 12) % 12;
    return y + '-' + pad2(m + 1) + '-01';
  }

  function daysBetween(a, b) {
    var pa = a.split('-');
    var pb = b.split('-');
    return Math.round((Date.UTC(+pb[0], +pb[1] - 1, +pb[2]) - Date.UTC(+pa[0], +pa[1] - 1, +pa[2])) / 86400000);
  }

  /**
   * @param {object[]} clients  顧問先台帳（ClientLedger の形式）
   * @param {object} options
   *   holidays     祝日データ
   *   asOf         基準日（'YYYY-MM-DD'。通常は今日）
   *   soonDays     「期限が近い」とする日数（既定 14日。基準日を含めて soonDays 日後まで）
   *   includeInactive 契約終了の顧問先も含める（既定 false）
   *   includeOptionalFilings 「該当する場合」の届出（簡易課税の選択など）も含める（既定 true）
   * @returns {{ rows, thisMonth, nextMonth, soon, errors, warnings, range }}
   *   rows の各行: clientId, code, name, staff, kind（'deadline'|'filing'）, dueDate, statutoryDate, tax, procedure, period,
   *                basis, note, daysLeft, urgent, overdue
   */
  function buildDashboard(clients, options) {
    var holidays = options.holidays;
    var asOf = options.asOf;
    var soonDays = options.soonDays == null ? 14 : options.soonDays;
    var includeOptional = options.includeOptionalFilings !== false;
    var from = monthStart(asOf, 0);
    var nextFrom = monthStart(asOf, 1);
    var to = addDays(monthStart(asOf, 2), -1);
    var soonTo = addDays(asOf, soonDays);
    var years = [];
    for (var y = Number(from.slice(0, 4)); y <= Number((soonTo > to ? soonTo : to).slice(0, 4)); y++) years.push(y);

    var rows = [];
    var errors = [];
    var warnings = [];
    (clients || []).forEach(function (c) {
      if (!c.active && !options.includeInactive) return;
      var base = { clientId: c.id, code: c.code || '', name: c.name, staff: c.staff || '' };
      try {
        years.forEach(function (year) {
          var r = deadlines.computeDeadlines(ledger.toDeadlineInput(c, year), { holidays: holidays });
          r.items.forEach(function (it) {
            rows.push(Object.assign({}, base, {
              kind: 'deadline',
              dueDate: it.dueDate,
              statutoryDate: it.statutoryDate,
              tax: it.tax,
              procedure: it.procedure,
              period: it.period,
              basis: it.statutoryBasis,
              note: it.note,
            }));
          });
          if (year === years[0]) {
            r.warnings.forEach(function (w) {
              if (/未入力/.test(w)) warnings.push(c.name + ': ' + w);
            });
          }
        });
        var f = filings.computeFilings(ledger.toFilingInput(c), { holidays: holidays, asOf: asOf });
        f.startup.concat(f.periodic).forEach(function (it) {
          if (!it.dueDate || it.status) return; // 期限なし・提出済・対象外は出さない
          if (it.scope === 'periodic' && it.when && !includeOptional) return;
          rows.push(Object.assign({}, base, {
            kind: 'filing',
            dueDate: it.dueDate,
            statutoryDate: it.deadline,
            tax: it.tax,
            procedure: it.name,
            period: it.effective,
            basis: it.basis,
            note: (it.when ? '【該当する場合】' + it.when + '。' : '') + it.note,
          }));
        });
      } catch (e) {
        errors.push(c.name + ': ' + e.message);
      }
    });

    // 同じ顧問先・手続・期限の重複（年をまたいで2回計算した分）を除く
    var seen = {};
    rows = rows.filter(function (r) {
      var k = [r.clientId, r.kind, r.dueDate, r.tax, r.procedure, r.period].join('|');
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
    rows.forEach(function (r) {
      r.daysLeft = daysBetween(asOf, r.dueDate);
      r.overdue = r.daysLeft < 0;
      r.urgent = !r.overdue && r.dueDate <= soonTo;
    });
    rows = rows.filter(function (r) {
      return (r.dueDate >= from && r.dueDate <= to) || r.urgent;
    });
    rows.sort(function (a, b) {
      if (a.dueDate !== b.dueDate) return a.dueDate < b.dueDate ? -1 : 1;
      if (a.code !== b.code) return a.code < b.code ? -1 : 1;
      if (a.kind !== b.kind) return a.kind === 'deadline' ? -1 : 1;
      return 0;
    });
    return {
      rows: rows,
      thisMonth: rows.filter(function (r) { return r.dueDate >= from && r.dueDate < nextFrom; }),
      nextMonth: rows.filter(function (r) { return r.dueDate >= nextFrom && r.dueDate <= to; }),
      soon: rows.filter(function (r) { return r.urgent; }),
      errors: errors,
      warnings: warnings,
      range: { from: from, nextFrom: nextFrom, to: to, soonTo: soonTo },
    };
  }

  var CSV_COLUMNS = [
    ['期限日', 'dueDate'],
    ['残り日数', 'daysLeft'],
    ['顧問先コード', 'code'],
    ['顧問先', 'name'],
    ['担当', 'staff'],
    ['種類', 'kind'],
    ['税目', 'tax'],
    ['手続・届出', 'procedure'],
    ['対象期間・効力', 'period'],
    ['根拠条文', 'basis'],
    ['備考', 'note'],
  ];

  function csvCell(v) {
    var s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCsv(rows) {
    var lines = [CSV_COLUMNS.map(function (c) { return c[0]; }).join(',')];
    rows.forEach(function (r) {
      lines.push(CSV_COLUMNS.map(function (c) {
        var v = r[c[1]];
        if (c[1] === 'kind') v = v === 'deadline' ? '申告・納付' : '届出';
        return csvCell(v);
      }).join(','));
    });
    return lines.join('\r\n') + '\r\n';
  }

  return { buildDashboard: buildDashboard, toCsv: toCsv };
});
