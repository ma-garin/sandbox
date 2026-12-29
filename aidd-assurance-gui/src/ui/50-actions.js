const ACT = {
  caseOut: () => {
    if (!state.cases.length) {
      say('書き出す事例がない。', 'warn');
      return;
    }
    download('aidd-cases.json', `${JSON.stringify(IO.exportCases(state.cases), null, 1)}\n`, 'application/json');
  },
  caseTo: (a) => {
    const t = a.split('|')[0];
    const id = a.slice(t.length + 1);
    const k = [...state.cases, ...CAT.knowledge].find((x) => x.id === id);
    const p = cur();
    const old = p[t] || [];
    if (!k || old.some((x) => fromCase(x, k))) return;
    const pre = t === 'risks' ? 'RK-' : 'IS-';
    let i = old.length + 1;
    while (old.some((x) => x.id === `${pre}${pad(i)}`)) i += 1;
    const row = { id: `${pre}${pad(i)}`, title: k.title, measure: k.measure, caseId: k.id };
    setProject(
      { ...p, [t]: [...old, t === 'risks' ? { ...row, trigger: k.cause, state: '未着手' } : { ...row, status: 'open' }] },
      `「${k.title}」を${t === 'risks' ? 'リスク台帳' : '課題'}に加えた。担当と期限を入力する。`,
    );
  },
  toCase: (a) => {
    const f = res.findings.find((x) => x.key === a);
    if (!f) return;
    const at = `knowledge|${state.current}`;
    const kb = (l) =>
      JSON.stringify(
        Object.entries(Object.fromEntries(l || []))
          .filter(([k, v]) => /^kb-/.test(k) && has(v))
          .sort(),
      );
    const draft = kb(ui.kept?.[at]?.[0]);
    if (draft !== '[]' && draft !== ui.filled) {
      go('knowledge');
      say('書きかけの事例がある。追加するか欄を空にしてから、もう一度「事例にする」を押す。', 'bad');
      return;
    }
    const fill = [
      ['kb-title', f.title],
      ['kb-cause', ''],
      ['kb-measure', f.action],
      ['kb-tags', ''],
      ['kb-rules', f.ruleId],
    ];
    ui.filled = kb(fill);
    ui.kept = { ...ui.kept, [at]: [fill, []] };
    go('knowledge');
    setTimeout(() => document.getElementById('kb-cause')?.focus(), 0);
  },
  // 評価者と評価日は役割ごとの記録に残す。要員全体の値に写すと、確かめていない役割まで評価済みになる
  assessSave: (a) => {
    const cut = a.lastIndexOf('|');
    const role = a.slice(cut + 1);
    const p = cur();
    const i = (p.people || []).findIndex((x) => x.id === a.slice(0, cut));
    const who = p.people?.[i];
    const x = who?.assess?.[role];
    const d = E.diagnoseLevel(x);
    if (!who || d.level === null) return;
    const miss = [
      ['evaluator', '評価者'],
      ['assessedAt', '評価日'],
    ].find(([k]) => !has(x[k]));
    if (miss) {
      say(`${miss[1]}を入力してから登録する。`, 'bad');
      document.getElementById(`f-people-${i}-assess-${role}-${miss[0]}`)?.focus();
      return;
    }
    setProject(
      setIn(p, ['people', i], { ...who, levels: { ...who.levels, [role]: d.level } }),
      `${who.id}の段階を 第${d.level}段階で登録した。`,
    );
  },
  impCases: (a) => {
    const x = ui.imp[a].data;
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    addCases(x);
    go('knowledge');
  },
  go: (a) => go(a),
  nav: () => {
    ui.nav = !ui.nav;
    render();
  },
  jump: (a) => document.getElementById(a)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  open: (a) => {
    state = { ...state, current: a };
    save();
    analyzeNow();
    ui.ask = null;
    go('pmo');
  },
  regate: (id) => {
    const p = cur();
    const v = p.project.candidateVersion;
    setProject({ ...p, gates: { ...p.gates, [id]: { ...p.gates[id], version: v } } }, `${id} を ${v} の確認として記録した。`);
  },
  // 別の案件の操作を取り消すときは、どの案件かを示して確かめる
  undo: async () => {
    const last = past.at(-1);
    if (!last) return;
    const at = last.projects.find((p) => p.project.id === last.current)?.project;
    if (
      last.current !== state.current &&
      !(await confirmBox(
        '別の案件の操作を元に戻す',
        `直前の操作は、いま開いている案件ではなく「${at?.name}」で行った。取り消すと、表示も「${at?.name}」に切り替わる。`,
        '元に戻す',
      ))
    )
      return;
    if (past.at(-1) !== last) return;
    future = [state, ...future].slice(0, 20);
    state = withHistory(state, last, '取消し', '削除を取り消した');
    past = past.slice(0, -1);
    save();
    analyzeNow();
    say(`「${at?.name}」を1つ前の状態に戻した。`);
  },
  reset: async () => {
    if (await confirmBox('標本を戻す', '標本3件を初期状態に戻す。自分で作った案件と事例は残る。', '戻す')) {
      const s = makeSamples(CAT);
      const ids = s.map((p) => p.project.id);
      commit(
        { ...state, projects: [...s, ...state.projects.filter((p) => !ids.includes(p.project.id))], current: 'PJ-LIB' },
        '標本を初期状態に戻した。',
      );
    }
  },
  newProject: () => {
    const p = emptyProject(uid('PJ'), today());
    commit({ ...state, projects: [...state.projects, p], current: p.project.id }, '案件を作った。案件名と対象版から入力する。');
    go('data');
  },
  copyProject: () => {
    const p = cur();
    const id = uid(p.project.id);
    const { decision, decisions, ...release } = p.release || {};
    const { decisionLog, history: log, snapshots, ...rest } = p;
    const n = (decisions || []).length + (decisionLog || []).length;
    commit(
      {
        ...state,
        projects: [...state.projects, { ...rest, release, project: { ...p.project, id, name: `${p.project.name}（複製）` } }],
        current: id,
      },
      `複製した案件に切り替えた。${n ? '人の決裁と決定の記録は引き継いでいない。' : ''}`,
    );
  },
  delProject: async () => {
    if (state.projects.length < 2) {
      say('最後の案件は削除できない。', 'warn');
      return;
    }
    const p = cur();
    if (await confirmBox('案件を削除', `「${p.project.name}」を削除する。直後なら「元に戻す」で戻せる。`, '削除')) {
      const rest = state.projects.filter((x) => x.project.id !== p.project.id);
      if (!rest.length || rest.length === state.projects.length) {
        say('別のタブで案件が変わったため、削除しなかった。', 'warn');
        return;
      }
      commit({ ...state, projects: rest, current: rest[0].project.id }, '案件を削除した。');
    }
  },
  exportJson: () => download(`${cur().project.id}.json`, `${JSON.stringify(cur(), null, 1)}\n`, 'application/json'),
  rowAdd: (a) => {
    const [path, spec] = a.split('|');
    const p = cur();
    const keys = path.split('.');
    const list = getIn(p, keys) || [];
    const base = L[spec][2];
    const k = L[spec][1][0][0];
    const item = { ...structuredClone(base) };
    if (has(base[k]) && /id$/i.test(k)) {
      let i = list.length + 1;
      while (list.some((x) => x[k] === `${base[k]}${pad(i)}`)) i += 1;
      item[k] = `${base[k]}${pad(i)}`;
    }
    ui.page[path] = Math.floor(list.length / PAGE);
    setProject(setIn(p, keys, [...list, item]));
  },
  rowDel: (a) => {
    const keys = a.split('.');
    const i = Number(keys.pop());
    const p = cur();
    const rest = getIn(p, keys).filter((_, j) => j !== i);
    if (keys.join('.') === 'release.residualRisks' && !rest.length) {
      const { residualRisks, ...release } = p.release;
      setProject({ ...p, release }, '1行を削除した。残留リスクがないなら「残留リスクなしと申告する」を押す。');
      return;
    }
    setProject(setIn(p, keys, rest), '1行を削除した。');
  },
  riskNone: (a) => {
    const p = cur();
    const { residualRisks, ...release } = p.release || {};
    setProject({ ...p, release: a ? { ...release, residualRisks: [] } : release }, a ? '残留リスクなしと申告した。' : '申告を取り消した。');
  },
  page: (a) => {
    const [path, pg] = a.split('|');
    ui.page[path] = Number(pg);
    render();
  },
  diagMode: (a) => {
    const p = cur();
    setProject({ ...p, diagnosis: { ...p.diagnosis, mode: a } });
  },
  ans: (a) => {
    const [id, v] = a.split('|');
    const p = cur();
    const old = p.diagnosis?.answers || {};
    const next = { ...old, [id]: v };
    if (old[id] === v) delete next[id];
    setProject({ ...p, diagnosis: { mode: 'core', ...p.diagnosis, answers: next } });
  },
  ask: (a) => {
    ui.ask = R.answer(a, cur(), res);
    render();
  },
  brokenSave: () => download('読めなかった保存データ.json', broken() || '', 'application/json'),
  brokenDrop: async () => {
    if (await confirmBox('読めなかった保存データを消す', '消すと元に戻せない。', '消す')) {
      ui.raw = null;
      localStorage.removeItem(`${KEY}:broken`);
      render();
    }
  },
  decide: (a) => {
    const d = res.pmo.decisions.find((x) => x.id === a);
    const by = document.getElementById(`by-${a}`).value.trim();
    const c = document.querySelector(`input[name="opt-${a}"]:checked`)?.value;
    if (!by) {
      say('決めた人の役割を入力する。', 'bad');
      document.getElementById(`by-${a}`)?.focus();
      return;
    }
    const p = cur();
    setProject(
      {
        ...p,
        decisionLog: [
          ...(p.decisionLog || []),
          { id: a, title: d.title, choice: c, by, at: now(), version: p.project.candidateVersion || '' },
        ],
      },
      '決定を記録した。',
    );
    clearForm(`#${CSS.escape(`by-${a}`)}`);
  },
  needRole: (a) => {
    const p = cur();
    setProject(
      { ...p, roleNeeds: [...(p.roleNeeds || []), { role: a, requiredLevel: 2, hours: null, critical: false }] },
      '必要な役割に加えた。必要な時間を入力する。',
    );
    ui.open.add('d-roleNeeds');
    render();
  },
  caseDel: (a) => commit({ ...state, cases: state.cases.filter((c) => c.id !== a) }, '事例を削除した。'),
  rep: (a) => {
    ui.report = a;
    render();
  },
  print: () => window.print(),
  repMd: () =>
    download(`${cur().project.id}_${R.REPORTS[ui.report]}.md`, R.buildReport(ui.report, cur(), res, now(), state.cases), 'text/markdown'),
  repDocx: () =>
    download(
      `${cur().project.id}_${R.REPORTS[ui.report]}.docx`,
      IO.toDocx(R.buildReport(ui.report, cur(), res, now(), state.cases)),
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ),
  repCopy: async () => {
    const t = R.buildReport(ui.report, cur(), res, now(), state.cases);
    try {
      await navigator.clipboard.writeText(t);
      say('報告書をコピーした。');
    } catch {
      showText(R.REPORTS[ui.report], t);
    }
  },
  fcsv: () =>
    download(
      `${cur().project.id}_指摘.csv`,
      IO.toCsv([
        FHEAD,
        ...res.findings.map((f) => [
          `[${f.ruleId}] ${f.title}`,
          'Bug',
          PRI[f.severity],
          f.progress,
          f.assignee,
          f.due,
          f.feature.replace(/\s/g, ''),
          `対象: ${f.target}\n根拠: ${f.evidence}\n是正: ${f.action}\n区分: ${f.status}`,
        ]),
      ]),
      'text/csv',
    ),
  fxlsx: () =>
    download(
      `${cur().project.id}_判定結果.xlsx`,
      IO.toXlsx([
        {
          name: '指摘',
          rows: [
            ['重大度', '機能', '規則', '所見', '対象', '根拠', '是正', '担当役割', '区分', '状況', '担当', '期限'],
            ...res.findings.map((f) => [
              f.severity,
              f.feature,
              f.ruleId,
              f.title,
              f.target,
              f.evidence,
              f.action,
              f.owner,
              f.status,
              f.progress,
              f.assignee,
              f.due,
            ]),
          ],
        },
        {
          name: '必須試験の照合',
          rows: [
            ['試験ID', '条件', '確認内容', '要求', '判定', '理由'],
            ...res.audit.items.map((i) => [i.testId, i.condition, i.title || '', i.reqId || '', i.state, i.reason]),
          ],
        },
        {
          name: '関門',
          rows: [
            ['関門', '判定', '条件', '状態', '根拠'],
            ...res.gates.gates.flatMap((g) =>
              g.conditions.map((c) => [
                `${g.id} ${g.name}`,
                g.result,
                c.label,
                { ok: '成立', ng: '不成立', unknown: '未確認', na: '対象外' }[c.state],
                c.evidence,
              ]),
            ),
          ],
        },
        {
          name: '指標',
          rows: [['ID', '指標', '値', '単位', '内訳'], ...res.metrics.cards.map((c) => [c.id, c.name, c.value ?? '', c.unit, c.detail])],
        },
      ]),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ),
  qcsv: () =>
    download(
      `${cur().project.id}_質問票.csv`,
      IO.toCsv([
        ['番号', '要求ID', '重大度', '根拠の語句', '質問', '回答', '回答者', '期限'],
        ...res.spec.findings.map((f, i) => [`Q-${pad(i + 1)}`, f.target, f.severity, f.evidence, f.question || f.action, '', f.owner, '']),
      ]),
      'text/csv',
    ),
  impDrop: (a) => {
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    render();
  },
  impProject: (a) => {
    const ps = ui.imp[a].data.projects.map((p) => (has(p.project.id) ? p : { ...p, project: { ...p.project, id: uid('PJ') } }));
    const ids = ps.map((p) => p.project.id);
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    commit(
      { ...state, projects: [...state.projects.filter((p) => !ids.includes(p.project.id)), ...ps], current: ids[0] },
      `案件 ${ps.length}件を取り込んだ。`,
    );
    go('pmo');
  },
  impFind: (a) => {
    const j = ui.imp[a].data.data;
    const p = cur();
    const by = j.generatedBy || 'ai';
    if (j.projectId !== p.project.id) {
      say(`この所見は案件「${j.projectId || '不明'}」のもの。今の案件（${p.project.id}）には取り込まない。`, 'bad');
      return;
    }
    // 人が採否を決めた所見は残す。外すのは、同じ作成元の未判断の所見だけ。一部の分析が失敗した出力では、調べ直せていない所見があるので外さない
    const part = ['partial', '一部失敗'].includes(j.status);
    const st = p.findingStatus || {};
    const all = p.aiFindings || [];
    const mine = all.filter((f) => f.generatedBy === by);
    const undecided = (f) => ['', '未対応'].includes(st[E.findingKey(f)]?.status || '');
    const judged = mine.filter((f) => part || !undecided(f));
    const held = judged.filter(undecided).length;
    const kept = new Set(judged.map((f) => E.findingKey(f)));
    const drop = new Set(mine.map((f) => E.findingKey(f)).filter((k) => !kept.has(k)));
    const alike = (x, y) => ['severity', 'title', 'target'].every((k) => String(x[k] || '') === String(y[k] || ''));
    const last = Math.max(0, ...judged.map((f) => Number(f.ruleId.split('-').at(-1)) || 0));
    const add = j.findings
      .filter((f) => !judged.some((x) => alike(x, f)))
      .map((f, i) => ({
        feature: 'AI所見',
        ruleId: `AI-${by}-${pad(last + i + 1)}`,
        severity: f.severity,
        title: String(f.title),
        target: String(f.target || ''),
        evidence: aiEvidence(f),
        action: String(f.action || ''),
        owner: String(f.owner || ''),
        section: '',
        question: String(f.question || ''),
        refs: Array.isArray(f.refs) ? f.refs.map(String) : [],
        generatedBy: by,
      }));
    const b = j.brief;
    const brief = b
      ? {
          headline: String(b.headline || ''),
          decisions: (Array.isArray(b.decisions) ? b.decisions : [])
            .filter((d) => d && typeof d === 'object')
            .map((d) => ({ title: String(d.title || ''), decider: String(d.decider || ''), recommend: String(d.recommend || '') })),
          unknowns: (Array.isArray(b.unknowns) ? b.unknowns : []).map(String),
          generatedBy: by,
          model: String(j.model || ''),
          generatedAt: String(j.generatedAt || ''),
        }
      : p.aiBrief;
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    setProject(
      {
        ...p,
        findingStatus: Object.fromEntries(Object.entries(st).filter(([k]) => !drop.has(k))),
        aiFindings: [...all.filter((f) => f.generatedBy !== by), ...judged, ...add],
        aiBrief: brief,
        aiReports: AI.withRecord(p, j),
      },
      `AIの所見 ${add.length}件を候補として取り込んだ。${judged.length > held ? `採否を決めた ${judged.length - held}件は残した。` : ''}${held ? `一部の分析が失敗しているため、未判断の ${held}件も残した。` : ''}${drop.size ? `未判断だった ${drop.size}件は入れ替えた。` : ''}`,
    );
    ui.find = { sev: '', feature: 'AI所見', status: '', q: '' };
    go('findings');
  },
  impJunit: (a) => {
    const b = baseOf(a);
    if (!has(b.version)) {
      say('この結果を出した対象版を入力する。', 'bad');
      document.getElementById(`imp-${a}-version`)?.focus();
      return;
    }
    const rows = IO.parseJunit(ui.imp[a].data.text, b);
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    addResults(rows, b.mode);
    go('audit');
  },
  impSource: (a) => {
    const f = ui.imp[a].data.scan.findings;
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    setProject({ ...cur(), sourceFindings: f }, `ソース走査の指摘 ${f.length}件を反映した。`);
    ui.find = { sev: '', feature: 'ソース走査', status: '', q: '' };
    go('findings');
  },
  impDoc: (a) => {
    const d = ui.imp[a].data;
    const c = IO.extractRequirements(d.lines, d.name);
    const on = [...document.querySelectorAll(`input[name="cand-${a}"]:checked`)].map((x) => c[x.value]);
    if (!on.length) {
      say('追加する文を選ぶ。', 'bad');
      return;
    }
    const p = cur();
    const used = new Set((p.requirements || []).map((r) => r.id));
    let k = 1;
    const add = on.map((r) => {
      let { id } = r;
      if (used.has(id)) {
        while (used.has(`REQ-D${pad(k)}`)) k += 1;
        id = `REQ-D${pad(k)}`;
      }
      used.add(id);
      return { ...r, id };
    });
    ui.imp = ui.imp.filter((_, i) => i !== Number(a));
    setProject({ ...p, requirements: [...(p.requirements || []), ...add] }, `要求 ${add.length}件を追加した。`);
    go('spec');
  },
  impTable: (a) => {
    const [i, k] = a.split('.').map(Number);
    const x = ui.imp[i];
    const t = x.data.tables[k];
    const m = x.map?.[k] || t.guess;
    const b = baseOf(i);
    if (IO.IMPORTS[m.target].key.some((c) => m.mapping[c] === undefined)) {
      say('必須の列を対応付ける。', 'bad');
      return;
    }
    if (m.target === 'testResults' && m.mapping.version === undefined && !has(b.version)) {
      say('この結果を出した対象版を入力する。', 'bad');
      document.getElementById(`imp-${i}-version`)?.focus();
      return;
    }
    const { items, twins } = IO.mapRows(t.rows.slice(m.headerRow + 1), m.target, m.mapping, {
      ...b,
      product: t.product,
      headerRow: m.headerRow,
      header: t.rows[m.headerRow],
      olds: getIn(cur(), m.target.split('.')),
    });
    const dest = {
      testResults: 'audit',
      requiredTests: 'audit',
      requirements: 'spec',
      changes: 'gates',
      defects: 'gates',
      aiRuns: 'guard',
      issues: 'pmo',
      risks: 'risk',
      exemptions: 'audit',
      samples: 'audit',
      people: 'skill',
      capacityTypes: 'risk',
      scheduleTypes: 'risk',
      wbs: 'risk',
      testSlots: 'risk',
      controlTests: 'guard',
      'release.residualRisks': 'release',
      vendors: 'vendor',
      designs: 'spec',
    }[m.target];
    if (m.target === 'testResults') addResults(items, b.mode);
    else {
      const p = cur();
      const path = m.target.split('.');
      const old = getIn(p, path) || [];
      // 「許容しない」「重要」は、列がなくても画面で一括して選べる
      const mapped = Object.keys(IO.IMPORTS[m.target].cols).filter(
        (c) => m.mapping[c] !== undefined || (['intolerable', 'critical'].includes(c) && has(b[c])),
      );
      const rows = items.map((o) =>
        IO.mergeRow(
          old.filter((y) => rowKey(m.target)(y) === rowKey(m.target)(o)),
          o,
          m.target,
          mapped,
        ),
      );
      setProject(
        setIn(p, path, [
          // 入れ替えるときも、どちらを直すか決められない行は残す
          ...(b.mode === 'replace' ? old.filter((y) => twins.some((x) => x.id === rowKey(m.target)(y))) : []),
          ...mergeList(old, rows, b.mode, rowKey(m.target)),
        ]),
        `${IO.IMPORTS[m.target].label} ${items.length}件を取り込んだ。`,
      );
    }
    if (x.data.tables.length === 1 && x.data.kind === 'table') {
      ui.imp = ui.imp.filter((_, j) => j !== i);
      go(dest);
    }
  },
};
