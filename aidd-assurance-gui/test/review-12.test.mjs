// 12回目の確認で見つかった誤りの再発防止。要求文の読み方は、拒否を定める文を候補にとどめず、定めない文を断定しない。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/engine.js';
import { IMPORTS, guessTable } from '../src/io.js';
import { patch } from './golden-util.mjs';

const load = (n) => JSON.parse(readFileSync(new URL(n, import.meta.url)));
const { base } = load('../data/golden-add.json');
const cat = load('../data/catalog.json');
const [OK, WAIT, NG] = ['出荷可の勧告', '出荷保留の勧告（確認待ち）', '出荷保留の勧告'];
const read = (text) => {
  const r = E.analyze(
    patch(base, [
      ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false }],
      ['add', 'designs.0.reqIds', 'R3'],
      ['add', 'changes.0.reqIds', 'R3'],
      ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
      ['add', 'testResults', { ...base.testResults[0], testId: 'T-R3' }],
    ]),
    cat,
  );
  const said = r.findings.filter((f) => f.ruleId === 'TA-30').map((f) => `${f.severity} ${f.status}`);
  return [said.join(), r.release.recommendation];
};

// 文と区分は、判定処理を作った担当とは別の担当が、文の意味だけで決めた
const { deny, other, known } = load('./fixtures/deny_12.json');
test(`拒否の条件: 別の担当が作った、拒否を定める${deny.length}文で出荷可の勧告を出さない`, () => {
  assert.deepEqual(deny.filter((x) => read(x)[1] === OK || !['High 確定', 'Medium 不明'].includes(read(x)[0])), []);
});
test(`拒否の条件: 別の担当が作った、拒否を定めない${other.length}文を拒否の条件と断定しない`, () => {
  assert.deepEqual(other.filter((x) => read(x)[0] === 'High 確定'), []);
  // 前は断定していた文。言い切りを文末の述語だけに絞ったので、断定しない。良い側へも倒れない
  assert.deepEqual(known.map((x) => read(x)[0]), known.map(() => 'Medium 不明'));
});

const TEXTS = {
  sure: [
    "面会時間外は病棟に入室できず、終了する。",
    "締切後の申請はお受けできかねます。",
    "退会者のログインは拒否しなければならない。",
    "期限後の取消しはエラーを表示する。",
    "閉館後は入館できない時間です。",
    "個人の連絡先は、外部から閲覧できない方式で保存する。",
  ],
  doubt: [
    "他人の照会を拒否しなければ不合格とする。",
    "無権限の照会は拒否しないわけにはいかない。",
    "退会者は、保証人になれない。",
    "出席できないと連絡した会員を一覧に出す。",
    "着信拒否の設定を変更できる。",
    "来館できない会員へ変更する。",
    "経費を申請できない人は、休職中の職員、育休中の職員に限る。",
    "エラーの記録を月ごとに集計する。",
    "復旧できないおそれがある操作は、確認を求める。",
    "回答しかねる場合は、担当者から理由を知らせる。",
    "経費を申請できない者は、休職中の職員とする。",
    "前提科目を修得していない学生の登録は却下する。",
    "口座の新規開設は謝絶とする。",
    "実施時刻より前の登録を禁ずる。",
    "住民票の写しは、本人以外には交付しない。",
    "対象年齢でない人の申込みをはじく。",
    "期限後は申請できない\nこと。",
    "初期値は着信拒否設定とする。",
  ],
  maybe: [
    "来店できない方は、電話で予約を変更できる。",
    "予約できなくても、来館は受け付ける。",
    "断りなく住所を変更しない。",
    "取消済みの伝票は合計に含めない。",
    "ログインできなくなった会員は、窓口で再登録できる。",
    "エラーで止まらなくても、担当者へ知らせる。",
    "拒否した記録がなくても、一覧を表示する。",
  ],
};
test('拒否の条件: 文か句の終わりで拒否を述べる文だけを断定し、決められない文は確認待ちにする', () => {
  const want = { sure: ['High 確定', NG], doubt: ['Medium 不明', WAIT], maybe: ['Medium 候補', OK] };
  for (const [k, texts] of Object.entries(TEXTS)) for (const x of texts) assert.deepEqual(read(x), want[k], x);
});

// 欠陥注入で未検出だった条件
test('境界: 全角の数字で書いた上限も、境界の試験の不足として示す', () => {
  for (const text of ['利用者は１０件まで予約できる。', '利用者は10件まで予約できる。']) {
    const p = patch(base, [
      ['add', 'requirements', { id: 'R3', text, version: 'v1', approvedBy: '業務責任者', critical: false }],
      ['add', 'requiredTests', { ...base.requiredTests[0], testId: 'T-R3', title: '許可', reqId: 'R3', polarity: 'allow', critical: false, reqVersion: 'v1' }],
    ]);
    const found = E.analyze(p, cat).findings.filter((f) => f.ruleId === 'TA-31');
    assert.deepEqual(found.map((f) => [f.target, f.severity]), [['R3', 'Medium']], text);
  }
});
test('分離の候補: AIの実行記録の側だけで結び付く違反も、変更を保留にする', () => {
  const change = { ...base.changes[0], id: 'C9', reqIds: ['R1'], aiRunIds: [] };
  const split = (run) => {
    const p = patch(base, [
      ['add', 'requirements', { id: 'R9', text: '本人だけが履歴を閲覧できる。', version: 'v1', approvedBy: '業務責任者', critical: true }],
      ['add', 'changes', { ...change, id: 'C8', reqIds: ['R9'] }],
      ['add', 'changes', change],
      ['add', 'aiRuns', { ...base.aiRuns[0], id: 'A-C9', changeId: 'C9', ...run }],
    ]);
    return E.analyze(p, cat).release.split;
  };
  assert.ok(split({}).candidates.includes('C9'));
  assert.ok(split({ op: '本番書込み' }).hold.includes('C9'));
});
test('取込み先の推定: 取込み画面に示す列名で書いた表は、すべての一覧で取込み先が決まる', () => {
  for (const [target, { cols, key, need = [] }] of Object.entries(IMPORTS)) {
    const few = [...new Set([...(cols.id ? ['id'] : []), ...key, ...need])].map((k) => cols[k][0]);
    for (const head of [few, Object.values(cols).map((c) => c[0])]) assert.equal(guessTable([head, head.map(() => 'x')])?.target, target, head.join());
  }
});
test('取込み先の推定: 手がかりが1つの一覧を指さない表は、似た列の数だけで決めない', () => {
  // 別の担当が、課題管理・変更管理・AI利用記録の書き出しを想定して作った見出し
  for (const head of [
    'Pull Request,Title,Author,Reviewers,Labels,Base Branch,Merged At',
    'No,作業内容,先行タスク,工数(人日),主担当,レビュー担当,完了条件',
    '実行ID,実行日時,利用者,AIモデル,プロンプト概要,出力の採否,確認者',
    'Key,Summary,Epic Link,Sprint,Story Points,Reporter,Resolution',
    '社員番号,氏名,所属,役割,スキル,参画開始日,参画終了日',
  ]) assert.ok(!guessTable([head.split(','), head.split(',').map(() => 'x')])?.target, head);
});
