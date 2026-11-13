'use strict';

// 質疑対応（qa/）のテスト。ネットワークには触れない（取得済みの資料とダミーのデータだけを使う）。
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const egov = require('../qa/lib/egov');
const page = require('../qa/lib/page');
const { findInSource, extractQuotes } = require('../qa/lib/quotes');
const { scan } = require('../qa/lib/anonymity');
const { checkMemo } = require('../qa/scripts/check-memo');

const EXAMPLE = path.join(__dirname, '..', 'qa', 'examples', '20261113_例_3月決算法人の法人税の確定申告期限.md');

test('条番号の書き方を e-Gov の Num 属性にそろえる', () => {
  assert.equal(egov.toArticleNum('74'), '74');
  assert.equal(egov.toArticleNum('75の2'), '75_2');
  assert.equal(egov.toArticleNum('第七十五条の二'), '75_2');
  assert.equal(egov.toArticleNum('６６の６'), '66_6');
  assert.equal(egov.toArticleNum('第百二十条'), '120');
});

// e-Gov の JSON と同じ形のダミー（本則と附則に同じ条番号がある）
const s = (t) => ({ tag: 'Sentence', attr: { Num: '1' }, children: [t] });
const dummyLaw = {
  tag: 'Law', attr: {}, children: [{
    tag: 'LawBody', attr: {}, children: [
      { tag: 'MainProvision', attr: {}, children: [{
        tag: 'Article', attr: { Num: '10' }, children: [
          { tag: 'ArticleCaption', attr: {}, children: ['（見出し）'] },
          { tag: 'ArticleTitle', attr: {}, children: ['第十条'] },
          { tag: 'Paragraph', attr: { Num: '1' }, children: [
            { tag: 'ParagraphSentence', attr: {}, children: [s('本文一。')] },
            { tag: 'Item', attr: { Num: '1' }, children: [
              { tag: 'ItemTitle', attr: {}, children: ['一'] },
              { tag: 'ItemSentence', attr: {}, children: [s('号の文。')] },
            ] },
          ] },
          { tag: 'Paragraph', attr: { Num: '2' }, children: [{ tag: 'ParagraphSentence', attr: {}, children: [s('本文二。')] }] },
        ] }] },
      { tag: 'SupplProvision', attr: {}, children: [{ tag: 'Article', attr: { Num: '10' }, children: [
        { tag: 'Paragraph', attr: { Num: '1' }, children: [{ tag: 'ParagraphSentence', attr: {}, children: [s('附則の文。')] }] }] }] },
    ] }],
};

test('本則の条だけを取り出し、附則の同じ番号の条は拾わない', () => {
  const a = egov.extractArticle(dummyLaw, '10');
  assert.equal(a.title, '第十条');
  assert.deepEqual(a.lines, ['本文一。', '　一　号の文。', '2　本文二。']);
  assert.deepEqual(egov.extractArticle(dummyLaw, '10', { paragraph: 2 }).lines, ['2　本文二。']);
  assert.equal(egov.extractArticle(dummyLaw, '11'), null);
});

test('国税庁・国税不服審判所のページから本文だけを取り出す（Shift_JIS を含む）', () => {
  const html = '<html><head><meta charset="shift_jis"><title>題名</title></head><body>'
    + '<div id="header">ヘッダー</div><div id="bodyArea"><h1>見出し</h1><div><p>本文&amp;続き</p></div>'
    + '<script>x()</script></div><div id="footer">フッター</div></body></html>';
  const bytes = new Uint8Array(Buffer.from(html, 'latin1'));
  assert.equal(page.detectCharset(bytes, 'text/html'), 'shift_jis');
  const r = page.extractMain(html, 'www.nta.go.jp');
  assert.match(r.text, /## 見出し/);
  assert.match(r.text, /本文&続き/);
  assert.doesNotMatch(r.text, /ヘッダー|フッター|x\(\)/);
  assert.throws(() => page.extractMain(html, 'example.com'), /取得してよいサイトではありません/);
  assert.equal(new TextDecoder('shift_jis').decode(new Uint8Array([0x82, 0xa0])), 'あ');
});

test('直接引用の照合：空白の違いは無視し、「……」の省略は断片の順で見る', () => {
  const src = '内国法人は、各事業年度終了の日の翌日から二月以内に、\n税務署長に対し、申告書を提出しなければならない。';
  assert.ok(findInSource('内国法人は、各事業年度終了の日の翌日から二月以内に、税務署長に対し', src).ok);
  assert.ok(findInSource('内国法人は、……申告書を提出しなければならない。', src).ok);
  assert.equal(findInSource('内国法人は、各事業年度終了の日の翌日から三月以内に', src).ok, false);
  assert.equal(findInSource('申告書を提出……内国法人は', src).ok, false); // 順序が逆
  assert.deepEqual(extractQuotes('甲は「乙「丙」丁」〔X-1〕とする。').map((q) => [q.quote, q.sourceId]), [['乙「丙」丁', 'X-1']]);
});

test('匿名化の点検：番号・連絡先・社名を拾い、記号の社名は拾わない', () => {
  const kinds = (t) => scan(t).map((f) => f.rule);
  assert.deepEqual(kinds('A社とB社の取引。甲が代表。'), []);
  assert.ok(kinds('法人番号1234567890123').includes('法人番号（13桁）'));
  assert.ok(kinds('連絡先 03-1234-5678').includes('電話番号'));
  assert.ok(kinds('担当 tanaka@example.com').includes('メールアドレス'));
  assert.ok(kinds('相手は株式会社やまだ商事').includes('会社名らしい表記'));
});

test('見本のメモは点検を通る（引用5件が原文と一致）', () => {
  const r = checkMemo(fs.readFileSync(EXAMPLE, 'utf8'));
  assert.deepEqual(r.errors, []);
  assert.equal(r.quotes, 5);
  assert.equal(r.ok, 5);
});

test('引用を書き換えたメモ・台帳にない出典・顧問先の情報は点検で止まる', () => {
  const text = fs.readFileSync(EXAMPLE, 'utf8');
  const altered = text.replace('翌日から二月以内に、税務署長', '翌日から三月以内に、税務署長');
  assert.ok(checkMemo(altered).errors.some((e) => /原文に見当たらない/.test(e)));
  assert.ok(checkMemo(text.replace('〔TSUSOKU-10-1〕', '〔NO-SUCH-ID〕')).errors.some((e) => /台帳にない/.test(e)));
  assert.ok(checkMemo(text.replace('- 申告期限の延長の特例は受けていない。', '- 連絡先は 03-1234-5678。')).warnings.some((w) => /電話番号/.test(w)));
  assert.ok(checkMemo(text.replace(/^- 基準日：.*$/m, '- 基準日：未定')).errors.some((e) => /基準日/.test(e)));
});
