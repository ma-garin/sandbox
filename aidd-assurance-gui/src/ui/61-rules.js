// ---- 判定の決まりごとの入力。読み取れない要求文、該当なしの申告、しきい値、AI固有の品質 ----
const nameOf = (id, what) => {
  const by = String(document.getElementById(id)?.value || '').trim();
  if (by && !E.notName(by) && !E.isAiName(cur(), by)) return by;
  say(`${what}の名前を入力する。${by ? 'AIの名前や記号は使えない。' : ''}`, 'bad');
  document.getElementById(id)?.focus();
  return '';
};
// 拒否の条件か読み取れなかった文
const CHOICE = { deny: '拒否を定める', none: '拒否を定めない' };
const unreadCard = () => {
  const u = res.audit.unread;
  if (!u.rows.length) return '';
  const all = [...u.rows].sort((x, y) => (x.choice ? 1 : 0) - (y.choice ? 1 : 0));
  const pg = Math.min(ui.page.unread || 0, Math.max(0, Math.ceil(all.length / PAGE) - 1));
  const arg = (c, x) => JSON.stringify([c, x.reqId, x.text]);
  return card(
    '拒否の条件か読み取れなかった文',
    html`<p><label>選んだ人　<input id="by-deny" autocomplete="off" placeholder="名前か役割" aria-label="拒否を定めるかを選んだ人"></label></p>${table(
      ['要求', '文', '選択', ''],
      all
        .slice(pg * PAGE, (pg + 1) * PAGE)
        .map((x) => [
          x.reqId || '番号 空欄',
          x.text,
          x.choice
            ? html`${chip(CHOICE[x.choice], x.choice === 'deny' ? 'warn' : 'mute')}<small>${x.by}　${x.at}</small>`
            : chip('未選択', 'wait'),
          x.choice
            ? btn('denySay', '選び直す', { arg: arg('', x), cls: 'text' })
            : html`<div class="row">${btn('denySay', CHOICE.deny, { arg: arg('deny', x) })}${btn('denySay', CHOICE.none, { arg: arg('none', x) })}</div>`,
        ]),
    )}${all.length > PAGE ? html`<div class="row"><span>${pg * PAGE + 1}〜${Math.min(all.length, (pg + 1) * PAGE)}件／${all.length}件</span>${btn('page', '前', { arg: `unread|${pg - 1}`, off: pg === 0, cls: 'text' })}${btn('page', '次', { arg: `unread|${pg + 1}`, off: (pg + 1) * PAGE >= all.length, cls: 'text' })}</div>` : ''}`,
    {
      lead: `未選択 ${u.open}件／${u.rows.length}件。規則では、拒否の条件とも、そうでないとも読めなかった。「拒否を定める」を選ぶと、拒否される例の試験がない要求として判定する。文を直すと、選び直しになる。`,
      cls: 'unread',
    },
  );
};
// 空の一覧と、該当なしの申告
const REG_TONE = { 記録あり: 'ok', 該当なし: 'ok', 未確認: 'wait' };
const registerCard = (ids) => {
  const rows = res.registers.rows.filter((x) => !ids || ids.includes(x.id));
  if (ids && rows.every((x) => x.state === '記録あり')) return '';
  return card(
    ids ? `${rows.map((x) => x.label).join('・')}の一覧` : '一覧の確認',
    html`<p><label>申告する人　<input id="by-reg" autocomplete="off" placeholder="名前か役割" aria-label="該当なしと申告する人"></label></p>${table(
      ['一覧', '状態', '根拠', ''],
      rows.map((x) => [
        x.label,
        chip(x.state, REG_TONE[x.state]),
        x.evidence,
        x.count
          ? ''
          : x.state === '該当なし'
            ? btn('regNone', '申告を取り消す', { arg: `-${x.id}`, cls: 'text' })
            : btn('regNone', html`該当なしと申告<span class="vh">（${x.label}）</span>`, { arg: x.id }),
      ]),
    )}${res.registers.applied ? '' : html`<div class="row">${btn('regUse', '出荷の勧告に入れる')}<small>この案件は申告の欄ができる前のもので、未確認の一覧をまだ出荷の勧告に入れていない。</small></div>`}`,
    { lead: '空の一覧は、申告があるまで「未確認」とする。申告には、申告者・日付・対象版が残る。対象版が変わると申告し直す。' },
  );
};
// しきい値
const thresholdCard = () => {
  const t = res.thresholds;
  const bad = t.changed.filter((x) => !x.accepted);
  const f = (x, k, l, ty) => field(`thresholds.${x.id}.${k}`, `${x.label}の${l}`, ty);
  return card(
    '判定のしきい値',
    html`${
      t.changed.length
        ? table(
            ['しきい値', '既定値', '判定に使った値', '変更者・日付', '理由'],
            t.changed.map((x) => [
              x.label,
              `${x.base}${x.unit}`,
              html`${x.value}${x.unit}${x.accepted ? '' : html`<small>${chip('既定値で判定', 'warn')} ${x.why}</small>`}`,
              html`${x.by || '空欄'}<small>${x.at || '日付 空欄'}</small>`,
              x.reason || '空欄',
            ]),
          )
        : html`<p>すべて既定値で判定している。</p>`
    }${fold(
      'thresholds',
      `しきい値を変える（${t.rows.length}項目）`,
      html`<div class="grid"><table class="edit stack"><thead><tr>${['しきい値', '既定値', 'この案件の値', '変更者', '変更日', '理由'].map((h) => html`<th>${h}</th>`)}</tr></thead><tbody>${t.rows.map((x) => html`<tr><td data-l="しきい値">${x.label}<small>${x.area} ${x.rule}</small></td><td data-l="既定値">${x.base}${x.unit}</td><td data-l="この案件の値">${f(x, 'value', '値', 'n')}</td><td data-l="変更者">${f(x, 'by', '変更者')}</td><td data-l="変更日">${f(x, 'at', '変更日', 'd')}</td><td data-l="理由">${f(x, 'reason', '理由')}</td></tr>`)}</tbody></table></div>`,
    )}`,
    {
      lead: `値・変更者・日付・理由がそろった変更だけを判定に使い、報告書に載せる。${bad.length ? `${bad.length}件は記録が足りず、既定値で判定した。` : ''}`,
    },
  );
};
// AI固有の品質
Object.assign(L, {
  'aiQuality.evaluations': [
    '評価の結果',
    [
      ['id', '評価番号'],
      ['model', 'モデル'],
      ['modelVersion', 'モデルの版'],
      ['promptVersion', 'プロンプトの版'],
      ['datasetVersion', '評価データの版'],
      ['evaluatedAt', '評価日', 'd'],
      ['evaluator', '評価者'],
    ],
    { id: 'EV-' },
  ],
  aiMetrics: [
    '指標',
    [
      [
        'kind',
        '種類',
        's',
        [
          ['accuracy', '正確さ（基準以上で合格）'],
          ['hallucination', '幻覚の割合（基準以下で合格）'],
          ['bias', '偏り（基準以下で合格）'],
          ['other', 'その他'],
        ],
      ],
      ['name', '名前'],
      ['value', '値', 'n'],
      ['limit', '基準', 'n'],
      [
        'direction',
        'その他の合格の向き',
        's',
        [
          ['', '未入力'],
          ['min', '基準以上で合格'],
          ['max', '基準以下で合格'],
        ],
      ],
    ],
    { kind: 'other' },
  ],
});
const aiQualityCard = () => {
  const a = res.aiQuality;
  const src = cur().aiQuality || {};
  const lab = (p, l, t) => html`<label><span>${l}</span>${field(p, l, t)}</label>`;
  return card(
    'AI固有の品質',
    html`<p>${!a.applicable ? chip('対象外', 'mute') : chip(a.state === 'ok' ? '合格' : '保留', a.state === 'ok' ? 'ok' : 'bad')}　${a.applicable ? a.evidence : 'AIの機能を持つと申告していない。'}</p>${
      a.evaluations.length
        ? table(
            ['評価', '指標', '評価日・評価者', '判定'],
            a.evaluations.map((e) => [
              e.id,
              e.metrics.length
                ? e.metrics.map(
                    (m) =>
                      html`${m.name} ${m.value ?? '空欄'}（基準 ${m.limit ?? '空欄'}${m.direction === 'min' ? '以上' : m.direction === 'max' ? '以下' : ''}）${m.state}<br>`,
                  )
                : '指標なし',
              html`${e.at || '日付 空欄'}<small>${e.by || '評価者 空欄'}</small>`,
              html`${chip(e.state, e.state === '合格' ? 'ok' : e.differ.length ? 'mute' : 'bad')}<small>${(e.differ.length ? e.differ : e.why).join('、')}</small>`,
            ]),
          )
        : ''
    }${fold('aiQuality', '使うモデル・プロンプト・評価データの版', html`<div class="form">${lab('project.hasAi', '製品がAIの機能を持つ', 'b')}${lab('aiQuality.model', 'モデル')}${lab('aiQuality.modelVersion', 'モデルの版')}${lab('aiQuality.promptVersion', 'プロンプトの版')}${lab('aiQuality.datasetVersion', '評価データの版')}</div>`)}${fold(
      'aiEvaluations',
      `評価の結果（${(src.evaluations || []).length}件）`,
      html`<div class="row">${btn('evalAdd', '今の版の評価を記録')}</div>${grid('aiQuality.evaluations')}${(src.evaluations || []).map((e, i) => html`<h3>${has(e.id) ? e.id : `${i + 1}件目`} の指標</h3>${grid(`aiQuality.evaluations.${i}.metrics`, 'aiMetrics')}`)}`,
    )}`,
    { lead: '今のモデル・プロンプト・評価データの版に、正確さ・幻覚の割合・偏りの基準を満たす評価がなければ、出荷の勧告を保留にする。' },
  );
};
Object.assign(ACT, {
  denySay: (a) => {
    const [choice, reqId, text] = JSON.parse(a);
    const by = choice ? nameOf('by-deny', '選んだ人') : '';
    if (choice && !by) return;
    const p = cur();
    const rest = (p.denyChoices || []).filter((x) => !(String(x.reqId ?? '') === String(reqId) && x.text === text));
    setProject(
      { ...p, denyChoices: choice ? [...rest, { reqId, text, choice, by, at: today() }] : rest },
      choice ? `「${CHOICE[choice]}」と記録した。` : '選択を取り消した。',
    );
  },
  regNone: (a) => {
    const off = a.startsWith('-');
    const id = off ? a.slice(1) : a;
    const p = cur();
    if (off) {
      const { [id]: _, ...rest } = p.declarations || {};
      setProject({ ...p, declarations: rest }, '該当なしの申告を取り消した。');
      return;
    }
    if (!has(p.project.candidateVersion)) {
      say('対象版を「案件データ」の画面で入力してから申告する。', 'bad');
      return;
    }
    const by = nameOf('by-reg', '申告する人');
    if (!by) return;
    setProject(
      { ...p, declarations: { ...p.declarations, [id]: { none: true, by, at: today(), version: p.project.candidateVersion } } },
      `${res.registers.rows.find((x) => x.id === id)?.label || id}を該当なしと記録した。`,
    );
  },
  regUse: () => setProject({ ...cur(), declarations: cur().declarations || {} }, '未確認の一覧を、出荷の勧告に入れた。'),
  evalAdd: () => {
    const p = cur();
    const q = p.aiQuality || {};
    const old = q.evaluations || [];
    const used = new Set(old.map((e) => e.id));
    let i = old.length + 1;
    while (used.has(`EV-${pad(i)}`)) i += 1;
    const limit = (k) => old.at(-1)?.metrics?.find((m) => m.kind === k)?.limit ?? null;
    const row = {
      id: `EV-${pad(i)}`,
      ...Object.fromEntries(['model', 'modelVersion', 'promptVersion', 'datasetVersion'].map((k) => [k, q[k] ?? ''])),
      evaluatedAt: '',
      evaluator: '',
      metrics: ['accuracy', 'hallucination', 'bias'].map((kind) => ({ kind, value: null, limit: limit(kind) })),
    };
    setProject({ ...p, aiQuality: { ...q, evaluations: [...old, row] } }, `${row.id} を加えた。値・基準・評価日・評価者を入力する。`);
  },
});
// 既存の画面の後ろに足す
const extend = (view, ...parts) => {
  const base = V[view];
  V[view] = () => html`${base()}${parts.map((f) => f())}`;
};
extend('spec', unreadCard, () => registerCard(['designs']));
extend('gates', () => registerCard());
extend('release', () => registerCard(['residualRisks']));
extend('guard', aiQualityCard, () => registerCard(['aiRuns']));
extend('vendor', () => registerCard(['vendors']));
extend('risk', thresholdCard, () => registerCard(['risks']));
extend('pmo', () => registerCard(['issues']));
