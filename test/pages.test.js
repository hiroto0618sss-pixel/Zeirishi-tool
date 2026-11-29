'use strict';

// 画面（HTML）が読み込むファイル・リンク先が存在することの確認（GitHub Pages でリンク切れにならないように）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const pages = fs.readdirSync(root).filter((f) => f.endsWith('.html'));

test('すべての HTML の script・stylesheet・ページ内リンク先が存在する', () => {
  assert.ok(pages.includes('index.html'));
  for (const page of pages) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"#:]+?)"/g)].map((m) => m[1]).filter((r) => !r.startsWith('data:'));
    for (const r of refs) assert.ok(fs.existsSync(path.join(root, r)), page + ' → ' + r);
  }
});

test('トップページから各ツールへリンクしていて、各ツールからトップページへ戻れる', () => {
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  for (const p of pages.filter((p) => p !== 'index.html')) {
    assert.ok(index.includes('href="' + p + '"'), 'index.html → ' + p);
    assert.ok(fs.readFileSync(path.join(root, p), 'utf8').includes('href="index.html"'), p + ' → index.html');
  }
});
