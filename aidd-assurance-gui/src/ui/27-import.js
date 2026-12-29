const verNote = (v) => {
  const now1 = cur().project.candidateVersion;
  return has(v) && has(now1) && v !== now1
    ? html`<p class="error" role="alert">入力した対象版 ${v} は、いまの案件の対象版 ${now1} と違う。別の版の結果として記録される。</p>`
    : '';
};
const baseOf = (i) => ({
  version: ui.imp[i]?.data?.tables?.find((t) => t.hint)?.hint.value ?? '',
  condition: '',
  runId: '',
  critical: '',
  intolerable: '',
  mode: 'add',
  resolved: 'open', // 製品が分からない表の「解決」。確認待ちのこともあるので、完了と決めつけない
  ...(ui.imp[i]?.base || {}),
  unit: cur().budget?.unit || '',
  testIds: (cur().requiredTests || []).map((t) => t.testId),
});
V.import =
  () => html`${card('ファイルを取り込む', html`<label class="drop" id="drop"><input type="file" id="files" multiple accept=".xlsx,.xlsm,.xls,.docx,.doc,.pdf,.md,.markdown,.txt,.csv,.tsv,.xml,.json,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.java,.kt,.go,.rb,.php,.cs,.c,.cc,.cpp,.h,.rs,.swift,.sql,.sh,.yml,.yaml,.vue"><b>ファイルを選ぶか、ここへ置く</b><span>Excel・Word・PDF・Markdown・CSV・JUnit XML・JSON・ソースコード。読込みはこの端末の中だけで行う。</span></label><div class="row"><label class="folder tonal">フォルダを選ぶ<input type="file" id="folder" webkitdirectory multiple></label></div>${fold('paste', '貼り付けて取り込む', html`<form data-form="paste"><textarea name="text" id="paste" rows="5" aria-label="貼り付ける内容" placeholder="表計算の範囲、CSV、要求の文章、JSON、JUnit XML"></textarea><button class="filled">読み取る</button></form>`)}${mapsFold()}`, { lead: `取込み先: ${cur().project.name}` })}
  ${ui.imp.map((x, i) => card(x.name, x.error ? html`<p class="error" role="alert">読み込めない。${x.error}</p><p class="lead">案件データは変更していない。</p>` : importBody(x, i), { side: btn('impDrop', '閉じる', { arg: i, cls: 'text' }) }))}`;
const { rowKey } = IO;
// 選択肢のある列は、入力欄と同じ言葉で示す
const optionLabel = (list, col, v) => {
  const o = L[list]?.[1].find(([k]) => k === col)?.[3];
  return has(v) && Array.isArray(o) ? o.find((x) => Array.isArray(x) && x[0] === v)?.[1] : undefined;
};
const cell = (v) =>
  v === true
    ? 'はい'
    : v === false
      ? 'いいえ'
      : Array.isArray(v)
        ? v.join('、')
        : v && typeof v === 'object'
          ? Object.entries(v)
              .map(([k, y]) => `${k}:${y}`)
              .join('、')
          : String(v ?? '');
// PDFの表で、続きかどうかと、どの列の文字かを決められなかったところ
const pdfNote = (t) =>
  html`${
    t.split
      ? html`<div class="error" role="alert"><b>前の表とページの境で分けた。続きなら、前の表と同じ取込み先を選ぶ。</b>${t.split === 'rows' ? ' 見出しの行がないため、前の表の見出しを1行目に補った。別の表なら、「見出しの行」を選び直す。' : ''}</div>`
      : ''
  }${
    t.spill
      ? html`<div class="error" role="alert"><b>列からはみ出した文字がある ${t.spill.length}行: ${t.spill
          .slice(0, 20)
          .map((r) => `${r}行目「${t.rows[r - 1].find(has) ?? ''}」`)
          .join(
            '、',
          )}${t.spill.length > 20 ? `、ほか ${t.spill.length - 20}行` : ''}。隣の列と混ざっていないか、取り込む前に確かめる。</b></div>`
      : ''
  }`;
// 書出しにあった版の候補は、どこから取ったかを示して、人が確かめて取り込む
const hintNote = (h) =>
  h ? html`<p class="lead">対象版の候補 ${h.value} は、書出しの ${h.from} から入れた。違うときは上の「対象版」を直す。</p>` : '';
// 「Resolved／解決」は製品によって意味が違うので、どちらで読んだかを取り込む前に示す
const solvedNote = (l, t, i, b) => {
  if (!l.length) return '';
  const rows = html`${l
    .slice(0, 20)
    .map((x) => `${x.row}行目「${x.value}」`)
    .join('、')}${l.length > 20 ? `、ほか ${l.length - 20}件` : ''}`;
  if (t.product === 'Redmine')
    return html`<p class="lead">Redmine で完了なのは「終了（Closed）」と「却下（Rejected）」だけなので、次の ${l.length}件は未完了として取り込む: ${rows}</p>`;
  return html`<div class="error" role="alert"><b>「解決（Resolved）」は、Jira では完了、Redmine では確認待ちの未完了。どちらの書き出しか分からないため、${l.length}件を${b.resolved === 'closed' ? '完了' : '未完了'}として取り込む: ${rows}</b><label><span>「解決」の読み方</span>${sel(
    html`data-imp="${i}" data-k="resolved" id="imp-${i}-resolved"`,
    [
      ['open', '未完了'],
      ['closed', '完了'],
    ],
    b.resolved,
  )}</label></div>`;
};
const importBody = (x, i) => {
  const d = x.data;
  const b = baseOf(i);
  const inp = (k, l, ph = '') =>
    html`<label><span>${l}</span><input data-imp="${i}" data-k="${k}" id="imp-${i}-${k}" value="${b[k]}" placeholder="${ph}"></label>`;
  const mode = html`<label><span>取込み方</span>${sel(
    html`data-imp="${i}" data-k="mode" id="imp-${i}-mode"`,
    [
      ['add', '今の一覧に追加'],
      ['replace', '今の一覧と置き換え'],
    ],
    b.mode,
  )}</label>`;
  if (d.kind === 'project')
    return html`${table(
      ['案件', '番号', '要求', '必須試験', '試験結果'],
      d.projects.map((p) => [
        p.project.name,
        p.project.id || 'なし',
        (p.requirements || []).length,
        (p.requiredTests || []).length,
        (p.testResults || []).length,
      ]),
    )}<div class="row">${btn('impProject', '案件として追加', { arg: i, cls: 'filled' })}<small>同じ番号の案件がある場合は置き換える。直後なら元に戻せる。</small></div>`;
  if (d.kind === 'maps')
    return html`${table(['使える列の対応', '断る行'], [[`${d.maps.length}件`, `${d.refused.length}件`]])}${d.refused.length ? html`<ul>${d.refused.map((x) => html`<li>${x.row}件目: ${x.why}</li>`)}</ul>` : ''}<div class="row">${btn('impMaps', '列の対応に加える', { arg: i, cls: 'filled', off: !d.maps.length })}<small>同じ見出しの並びは、このファイルの内容に置き換わる。</small></div>`;
  if (d.kind === 'cases')
    return html`${table(['使える事例', '断る行'], [[`${d.cases.length}件`, `${d.refused.length}件`]])}${d.refused.length ? html`<ul>${d.refused.map((x) => html`<li>${x.row}行目: ${x.why}</li>`)}</ul>` : ''}<div class="row">${btn('impCases', '事例に加える', { arg: i, cls: 'filled', off: !d.cases.length })}<small>同じ内容の事例は飛ばす。追加した事例は全案件で使う。</small></div>`;
  if (d.kind === 'findings') {
    const j = d.data;
    return html`<p>${j.brief?.headline || '要約なし'}</p><p class="meta">${j.generatedBy}　${j.model || ''}　${j.generatedAt || ''}　案件 ${j.projectId || '不明'}　所見 ${j.findings.length}件</p>${table(
      ['重大度', '所見', '根拠'],
      j.findings.map((f) => [sev(f.severity), f.title, f.evidence || 'なし']),
    )}${aiWarnings(j)}${aiRan(j) ? html`<div class="row">${btn('impFind', '候補として取り込む', { arg: i, cls: 'filled' })}<small>人が採用するまで判定には影響しない。</small></div>` : html`<p>${chip('取り込まない', 'wait')}　AIを実行できていない出力のため、取り込む所見がない。${j.reason || ''}</p>`}`;
  }
  if (d.kind === 'junit') {
    const rows = IO.parseJunit(d.text, b);
    const c = (s) => rows.filter((r) => r.status === s).length;
    const ids = new Set((cur().requiredTests || []).map((t) => t.testId));
    return html`<p>試験 ${rows.length}件（合格 ${c('pass')}、不合格 ${c('fail')}、実行エラー ${c('error')}、スキップ ${c('skipped')}）。必須一覧にある試験ID ${new Set(rows.filter((r) => ids.has(r.testId)).map((r) => r.testId)).size}件。</p><div class="form">${inp('version', '対象版（必須）', cur().project.candidateVersion)}${inp('condition', '条件', (cur().requiredTests || [])[0]?.condition)}${inp('runId', '実行ID')}${mode}</div>${verNote(b.version)}<div class="row">${btn('impJunit', '試験結果に取り込む', { arg: i, cls: 'filled' })}</div>`;
  }
  if (d.kind === 'source') {
    const s = d.scan;
    return html`<p>${s.files}ファイル、試験コード ${s.testFiles}ファイル、試験 ${s.tests}件。コード内の要求・変更・試験ID: ${Object.keys(s.references).slice(0, 12).join('、') || 'なし'}</p>${findings(s.findings, { max: 50 })}<div class="row">${btn('impSource', '指摘を案件に反映', { arg: i, cls: 'filled' })}<small>前回のソース走査の指摘は置き換わる。</small></div>`;
  }
  const tabs = (d.tables || []).map((t, k) => {
    const m = x.map?.[k] || t.guess || { target: '', headerRow: 0, mapping: {} };
    const spec = IO.IMPORTS[m.target];
    const head = t.rows[m.headerRow] || [];
    const prev = spec
      ? IO.mapRows(t.rows.slice(m.headerRow + 1), m.target, m.mapping, {
          ...b,
          product: t.product,
          headerRow: m.headerRow,
          header: head,
          nos: t.nos?.slice(m.headerRow + 1),
          olds: getIn(cur(), m.target.split('.')),
        })
      : null;
    const same1 =
      prev && m.target !== 'testResults'
        ? prev.items.filter((o) => (getIn(cur(), m.target.split('.')) || []).some((y) => rowKey(m.target)(y) === rowKey(m.target)(o)))
            .length
        : 0;
    const needVer = m.target === 'testResults' && m.mapping.version === undefined;
    const named = (l) => l.map((j) => head[j] || `${j + 1}列目`).join('、');
    const left = prev ? IO.leftOut(t.rows, m.headerRow, m.mapping, m.target, m.choices) : [];
    const misfit = left.filter((x) => x.of);
    const choice = !m.choices
      ? ''
      : m.mapping.status === undefined
        ? html`<div class="error" role="alert"><b>合否の列が ${m.choices.length}つある: ${named(m.choices)}。上の「結果」で、いまの判定に使う列を選ぶ。</b></div>`
        : html`<p class="lead">使わない合否の列: ${named(m.choices.filter((j) => j !== m.mapping.status))}</p>`;
    const undecided =
      !m.target && m.rivals
        ? html`<div class="error" role="alert"><b>見出しから取込み先を1つに決められない${m.rivals.length ? `（候補: ${m.rivals.map((r) => IO.IMPORTS[r].label).join('、')}）` : ''}。「取込み先」を選ぶと、列の対応と内容を確かめられる。</b></div>`
        : '';
    return html`<div class="sheet"><h3>${t.label}　<small>${t.rows.length}行</small></h3>${m.saved ? savedNote(`${i}.${k}`) : ''}${pdfNote(t)}${t.hidden ? html`<p class="lead">非表示の${[t.hidden.rows.length ? `行 ${t.hidden.rows.length}行` : '', t.hidden.cols.length ? `列（${t.hidden.cols.join('、')}）` : ''].filter(Boolean).join('と')}も読み込んだ。</p>` : ''}${undecided}<div class="form"><label><span>取込み先</span>${sel(html`data-map="${i}.${k}" data-k="target" id="map-${i}-${k}-target"`, [['', '取り込まない'], ...Object.entries(IO.IMPORTS).map(([a, v]) => [a, v.label])], m.target)}</label><label><span>見出しの行</span>${sel(
      html`data-map="${i}.${k}" data-k="headerRow" id="map-${i}-${k}-head"`,
      t.rows.slice(0, 15).map((_, j) => [j, `${j + 1}行目`]),
      m.headerRow,
    )}</label>${spec ? Object.entries(spec.cols).map(([c, names]) => html`<label><span>${names[0]}${spec.key.includes(c) ? '（必須）' : ''}</span>${sel(html`data-map="${i}.${k}" data-k="${c}" id="map-${i}-${k}-${c}"`, [['', '対応する列なし'], ...head.map((h, j) => [j, !h ? `${j + 1}列目` : head.indexOf(h) !== head.lastIndexOf(h) ? `${h}（${j + 1}列目）` : h])], m.mapping[c] ?? '')}</label>`) : ''}${m.target === 'testResults' ? html`${needVer ? inp('version', '対象版（必須）', cur().project.candidateVersion) : ''}${m.mapping.condition === undefined ? inp('condition', '条件', (cur().requiredTests || [])[0]?.condition) : ''}` : ''}${
      spec?.cols.critical && m.mapping.critical === undefined
        ? html`<label><span>重要かどうか（列がないとき）</span>${sel(
            html`data-imp="${i}" data-k="critical" id="imp-${i}-critical"`,
            [
              ['', '未記入のまま'],
              ['true', 'すべて重要'],
              ['false', 'すべて重要でない'],
            ],
            b.critical,
          )}</label>`
        : ''
    }${
      spec?.cols.intolerable && m.mapping.intolerable === undefined
        ? html`<label><span>許容しないリスクか（列がないとき）</span>${sel(
            html`data-imp="${i}" data-k="intolerable" id="imp-${i}-intolerable"`,
            [
              ['', '未記入のまま'],
              ['true', 'すべて許容しない'],
              ['false', 'すべて許容できる'],
            ],
            b.intolerable,
          )}</label>`
        : ''
    }${spec ? mode : ''}</div>${needVer ? hintNote(t.hint) : ''}${needVer ? verNote(b.version) : ''}${
      prev
        ? html`${table(
            Object.entries(spec.cols)
              .filter(([c]) => m.mapping[c] !== undefined)
              .map(([, nn]) => nn[0]),
            prev.items.slice(0, 4).map((o) =>
              Object.keys(spec.cols)
                .filter((c) => m.mapping[c] !== undefined)
                .map((c) =>
                  c === 'status' && m.target === 'testResults'
                    ? `${ST.find(([s]) => s === o.status)[1]}（${o.raw || '空欄'}）`
                    : (optionLabel(m.target, c, o[c]) ?? cell(o[c] ?? getIn(o, c.split('.')))),
                ),
            ),
          )}<p class="lead">${prev.items.length}件を取り込む。${prev.skipped ? `必須の列が空の ${prev.skipped}行は取り込まない。` : ''}${prev.ratio ? '発生確率は0〜1の値なので、百分率に直した。' : ''}${prev.unknown ? `結果を読み取れない ${prev.unknown}件は「不明」とし、合格に数えない。` : ''}${same1 ? `同じ番号の ${same1}件は置き換わり、この表にない項目は元の値を残す。内容か版が変わる行は、表にない版と、承認・評価・確認の記録を空欄に戻す。` : ''}</p>${
            left.length
              ? html`<p class="lead">取り込まない列: ${left
                  .slice(0, 30)
                  .map((x) => x.name)
                  .join('、')}${left.length > 30 ? `、ほか ${left.length - 30}列` : ''}</p>`
              : ''
          }${solvedNote(prev.solved, t, i, b)}${misfit.length ? html`<div class="error" role="alert"><b>${misfit.map((x) => `「${x.name}」は「${x.of}」の列`).join('、')}で、「${spec.label}」には残らない。違う一覧なら、上の「取込み先」を選び直す。</b></div>` : ''}${
            prev.breaks.length
              ? html`<p class="lead">集計・区切り・くり返した見出しの行 ${prev.breaks.length}行は取り込まない: ${prev.breaks
                  .slice(0, 10)
                  .map((v) => `${v.row}行目「${v.text}」`)
                  .join('、')}${prev.breaks.length > 10 ? `、ほか ${prev.breaks.length - 10}行` : ''}</p>`
              : ''
          }${prev.invalid.length ? html`<div class="error" role="alert"><b>読めない値 ${prev.invalid.length}件。取込み後に入力する。</b><ul>${prev.invalid.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.column}: ${v.value}${v.key === 'critical' ? '（重要として取り込む）' : ''}</li>`)}</ul>${prev.invalid.length > 20 ? html`<p>ほか ${prev.invalid.length - 20}件</p>` : ''}</div>` : ''}${prev.cleared.length ? html`<div class="error" role="alert"><b>空欄の列が登録済みの値を消す ${prev.cleared.length}か所。残すときは、原本に値を書いて取り込み直す。</b><ul>${prev.cleared.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.column}: ${optionLabel(m.target, v.key, v.was) ?? cell(v.was)}</li>`)}</ul>${prev.cleared.length > 20 ? html`<p>ほか ${prev.cleared.length - 20}か所</p>` : ''}</div>` : ''}${prev.twins.length ? html`<div class="error" role="alert"><b>同じ番号で内容の違う行が、案件に2件以上ある。どちらを直すか決められないので取り込まない。「案件データ」で1件にまとめてから取り込む。</b><ul>${prev.twins.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.id}</li>`)}</ul>${prev.twins.length > 20 ? html`<p>ほか ${prev.twins.length - 20}件</p>` : ''}</div>` : ''}${prev.dropped.length ? html`<div class="error" role="alert"><b>必須の列が空で取り込まない行 ${prev.dropped.length}件。必要な行なら、原本の空欄を埋めて取り込み直す。</b><ul>${prev.dropped.slice(0, 20).map((v) => html`<li>${v.row}行目　${v.text}</li>`)}</ul>${prev.dropped.length > 20 ? html`<p>ほか ${prev.dropped.length - 20}件</p>` : ''}</div>` : ''}${choice}<div class="row">${btn('impTable', `${spec.label}に取り込む`, { arg: `${i}.${k}`, cls: 'filled', off: !prev.items.length || (m.choices && m.mapping.status === undefined) })}</div>`
        : ''
    }</div>`;
  });
  const cand = d.lines ? IO.extractRequirements(d.lines, d.name) : [];
  return html`${tabs}${d.kind === 'document' ? html`<div class="sheet"><h3>要求の候補　<small>${cand.length}件</small></h3>${cand.length ? html`<div class="cands">${cand.map((c, j) => html`<label><input type="checkbox" name="cand-${i}" value="${j}" ${x.off?.includes(j) ? '' : new Raw('checked')}><b>${c.id}</b>${c.text}</label>`)}</div><div class="row">${btn('impDoc', '選んだ文を要求に追加', { arg: i, cls: 'filled' })}<small>版と承認者は空欄で入る。確認後に記入する。</small></div>` : html`<p class="empty">要求とみなせる文がない</p>`}</div>` : ''}`;
};
