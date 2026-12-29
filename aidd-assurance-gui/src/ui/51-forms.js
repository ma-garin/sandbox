const FORM = {
  baseline: (d) => {
    const by = String(d.get('by') || '').trim();
    if (!by) {
      say('一覧の承認者を入力する。', 'bad');
      document.getElementById('bl-by')?.focus();
      return;
    }
    const p = cur();
    const old = p.requiredBaseline;
    const items = (p.requiredTests || []).map(({ testId, condition, reqId, title, polarity, critical }) => ({
      testId,
      condition,
      reqId,
      title,
      polarity,
      critical,
    }));
    const version = String((Number.parseInt(old?.version, 10) || 0) + 1);
    const rec = {
      version,
      approvedBy: by,
      at: today(),
      count: items.length,
      changes: res.audit.baseline.diff.map((x) => `${x.key} ${x.what}`),
    };
    setProject(
      { ...p, requiredBaseline: { version, approvedBy: by, at: rec.at, items, log: [...(old?.log || []), rec] } },
      `必須一覧 ${items.length}件を確定版 ${version} として残した。`,
    );
  },
  ask: (d) => {
    if (has(d.get('q'))) {
      ui.ask = R.answer(d.get('q'), cur(), res);
      render();
    }
  },
  req: (d) => {
    const l = String(d.get('text'))
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    if (!l.length) {
      say('要求を入力する。', 'bad');
      return;
    }
    const p = cur();
    const used = new Set((p.requirements || []).map((r) => r.id));
    let k = (p.requirements || []).length;
    const add = l.map((text) => {
      do k += 1;
      while (used.has(`REQ-${pad(k)}`));
      return { id: `REQ-${pad(k)}`, text, version: '', approvedBy: '', critical: '' };
    });
    setProject({ ...p, requirements: [...add, ...(p.requirements || [])] }, `要求 ${add.length}件を追加した。`);
  },
  decision: (d) => {
    const x = Object.fromEntries(['result', 'by', 'reason'].map((k) => [k, String(d.get(k) || '').trim()]));
    const miss = [
      ['result', '決裁'],
      ['by', '決裁者'],
      ['reason', '理由'],
    ].find(([k]) => !x[k]);
    if (miss) {
      say(`${miss[1]}を入力する。`, 'bad');
      document.getElementById(`dec-${miss[0]}`)?.focus();
      return;
    }
    const p = cur();
    const rec = { ...x, at: now(), version: p.project.candidateVersion || '', recommendation: res.release.recommendation };
    setProject(
      { ...p, release: { ...p.release, decision: rec, decisions: [...(p.release?.decisions || []), rec] } },
      '決裁を記録した。判定処理の勧告は変わらない。',
    );
  },
  case: (d) => {
    const g = (k) => String(d.get(k) || '').trim();
    if (!g('title') || !g('measure')) {
      say('題名と対策を入力する。', 'bad');
      return;
    }
    const sp = (s) => s.split(/[,、\s]+/).filter(Boolean);
    const r = IO.mergeCases(
      state.cases,
      [
        {
          id: '',
          title: g('title'),
          cause: g('cause') || '未記入',
          measure: g('measure'),
          tags: sp(g('tags')),
          rules: sp(g('rules')).map((x) => x.toUpperCase()),
          section: '',
        },
      ],
      CAT.knowledge.map((k) => k.id),
      usedCaseIds(),
    );
    if (!r.added) {
      say('同じ内容の事例が登録済み。', 'warn');
      return;
    }
    commit({ ...state, cases: r.cases }, '事例を追加した。');
  },
  paste: (d) => {
    const t = String(d.get('text') || '');
    if (!has(t)) {
      say('内容を貼り付ける。', 'bad');
      return;
    }
    try {
      const x = IO.readText('貼り付けた内容', t, '');
      ui.imp = [{ name: '貼り付けた内容', data: withMaps(x) }, ...ui.imp];
    } catch (e) {
      ui.imp = [{ name: '貼り付けた内容', error: e instanceof IO.ImportError ? e.message : '内容を解釈できない。' }, ...ui.imp];
    }
    render();
  },
};
