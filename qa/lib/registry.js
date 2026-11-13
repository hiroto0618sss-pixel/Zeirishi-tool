'use strict';
/*
 * 資料の台帳（qa/sources/index.json）。質疑メモの〔出典ID〕はここの id を指す。
 * 1件 = 1ファイル（qa/sources/<id>.md）。ファイルには取得元・取得日時・SHA-256 を書き、
 * 本文は取得した原文から機械で取り出したまま（要約・改変をしない）。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const QA_DIR = path.resolve(__dirname, '..');
const SOURCES_DIR = path.join(QA_DIR, 'sources');
const INDEX = path.join(SOURCES_DIR, 'index.json');

function load() {
  if (!fs.existsSync(INDEX)) return { sources: [] };
  return JSON.parse(fs.readFileSync(INDEX, 'utf8'));
}

function save(reg) {
  reg.sources.sort((a, b) => a.id.localeCompare(b.id));
  fs.writeFileSync(INDEX, JSON.stringify(reg, null, 2) + '\n');
}

function get(id) {
  return load().sources.find((s) => s.id === id) || null;
}

function upsert(entry) {
  const reg = load();
  reg.sources = reg.sources.filter((s) => s.id !== entry.id);
  reg.sources.push(entry);
  save(reg);
}

function checkId(id) {
  if (!/^[A-Za-z0-9_.-]+$/.test(id)) throw new Error(`出典ID は半角英数字と _ . - だけにしてください: ${id}`);
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function readSourceText(entry) {
  return fs.readFileSync(path.join(SOURCES_DIR, entry.file), 'utf8');
}

function nowJst() {
  return new Date(Date.now() + 9 * 3600e3).toISOString().replace('T', ' ').slice(0, 16) + ' JST';
}

/** 引数 --key value を {key: value} にする */
function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[key] = true;
      else { out[key] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

module.exports = { QA_DIR, SOURCES_DIR, INDEX, load, save, get, upsert, checkId, sha256, readSourceText, nowJst, parseArgs };
