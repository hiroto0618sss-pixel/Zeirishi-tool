/*
 * 顧問先台帳の保存（ブラウザの localStorage）
 *
 * 台帳・ダッシュボードで共通に使います。外部へは送信しません。
 * storage は引数で差し替えられます（テストでは Map を使った偽物を渡す）。
 * ブラウザではグローバル変数 ClientStore、Node.js では require('./src/storage.js')。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./clients.js'));
  } else {
    root.ClientStore = factory(root.ClientLedger);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (ledger) {
  'use strict';

  var KEY = 'zeirishi-tool.clients.v1';

  function defaultStorage() {
    try {
      return typeof localStorage !== 'undefined' ? localStorage : null;
    } catch (e) {
      return null; // プライベートモードなどで localStorage が使えない
    }
  }

  // { clients, error } を返す
  function load(storage) {
    var s = storage || defaultStorage();
    if (!s) return { clients: [], error: 'このブラウザでは localStorage が使えないため、保存できません（JSONの書き出しで保管してください）。' };
    var text;
    try {
      text = s.getItem(KEY);
    } catch (e) {
      return { clients: [], error: '保存データを読み込めませんでした: ' + e.message };
    }
    if (!text) return { clients: [], error: null };
    var r = ledger.fromJson(text);
    return { clients: r.clients, error: r.errors.length ? '一部の保存データを読み込めませんでした: ' + r.errors.join(' ') : null };
  }

  // 保存できたら null、失敗したらエラーメッセージ
  function save(clients, storage) {
    var s = storage || defaultStorage();
    if (!s) return 'このブラウザでは localStorage が使えないため、保存できません。';
    try {
      s.setItem(KEY, ledger.toJson(clients));
      return null;
    } catch (e) {
      return '保存できませんでした（容量不足など）: ' + e.message;
    }
  }

  function clear(storage) {
    var s = storage || defaultStorage();
    try {
      if (s) s.removeItem(KEY);
    } catch (e) {
      /* 何もしない */
    }
  }

  return { KEY: KEY, load: load, save: save, clear: clear };
});
