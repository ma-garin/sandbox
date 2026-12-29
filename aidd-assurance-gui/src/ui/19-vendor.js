// 損益分岐の棒。回収に必要な件数か差額を計算できないときは、良い色にしない
const breakevenBody = (b) => {
  const over = has(b.cap) && has(b.volume) && b.cap < b.volume;
  const max = Math.max(b.count || 0, b.volume || 0);
  const tone = (v) => (!has(b.count) || !has(v) || !has(b.diffAtVolume) ? 'mute' : v >= b.count ? 'ok' : 'bad');
  return html`<p>前提の単価: 従来 ${n(b.unitBefore)}円、AI利用 ${n(b.unitAfter)}円。1件あたり${b.unitDiff > 0 ? `${n(b.unitDiff)}円安い前提` : b.unitDiff < 0 ? `${n(-b.unitDiff)}円高い前提` : '同額の前提'}。</p><p>初期費用の回収に必要な件数は <b>${n(b.count)}${has(b.count) ? '件' : ''}</b>、見込みは ${n(b.volume)}${has(b.volume) ? '件' : ''}。</p>${bar('見込み', b.volume || 0, max, over ? 'mute' : tone(b.volume), has(b.volume) ? `${n(b.volume)}件` : '不明')}${over ? bar('審査できる件数', b.cap, max, tone(b.cap), `${n(b.cap)}件`) : ''}${bar('分岐点', b.count || 0, max, 'mute', has(b.count) ? `${n(b.count)}件` : '不明')}${over ? html`<p>期間中に審査できるのは ${n(b.cap)}件まで。効果は ${n(b.effective)}件で計算する。</p>` : ''}<p>${has(b.diffAtVolume) ? html`${over ? '審査できる件数' : '見込み件数'}での差額 ${signed(b.diffAtVolume)}円` : '差額は計算できない（入力に空欄がある）'}</p>`;
};
const handling = (v) => {
  const c = v.contract || {};
  const a = v.actual || {};
  if (!HANDLE.some(([k]) => has(c[k]) || has(a[k]))) return '';
  const w = (x, t) => (!has(x) ? '未入力' : t === 'b' ? (x ? 'はい' : 'いいえ') : x);
  const over = { retentionDays: (x, y) => y > x };
  return table(
    ['情報の取扱い', '契約', '実設定', '照合'],
    HANDLE.map(([k, l, t]) => {
      const blank = !has(c[k]) || !has(a[k]);
      const bad = !blank && (over[k] ? over[k](c[k], a[k]) : c[k] !== a[k]);
      return [l, w(c[k], t), w(a[k], t), blank ? chip('不明', 'wait') : chip(bad ? '契約と違う' : '一致', bad ? 'bad' : 'ok')];
    }),
  );
};
V.vendor = () => {
  const v = res.vendors;
  if (!v.available) return html`${empty('協力会社の登録がない。契約の範囲、申告、納入物を入力する。')}${editors('vendors')}`;
  return html`${v.vendors.map((x, i) => {
    const src = cur().vendors[i];
    const fs = v.findings.filter((f) => f.target === x.id || x.deliverables.some((d) => d.id === f.target));
    return card(
      x.name,
      html`<div class="pairs"><div><h3>契約</h3><p>AI利用 ${x.contract?.aiAllowed === true ? '可' : x.contract?.aiAllowed === false ? '不可' : '未入力'}</p><p>ツール ${(x.contract?.tools || []).join('、') || 'なし'}</p><p>再委託 ${x.contract?.subcontract || '未入力'}</p></div><div><h3>申告</h3><p>AI利用 ${x.declaredAi === true ? 'あり' : x.declaredAi === false ? 'なし' : '未入力'}</p><p>ツール ${(src.declared?.tools || []).join('、') || 'なし'}</p></div><div><h3>実行記録</h3><p>${x.runs}件</p><p>ツール ${x.tools.join('、') || 'なし'}</p><p>再委託先 ${(src.subs || []).join('、') || 'なし'}</p></div></div>${handling(src)}${table(
        ['納入物', '納入した版', '試験報告の版', '試験した識別値', '納入した識別値', '照合'],
        x.deliverables.map((d) => [
          d.id,
          d.version,
          d.testReportVersion,
          d.testedHash || '空欄',
          d.deliveredHash || '空欄',
          d.issues.length ? chip(d.issues.join('、'), 'bad') : chip('一致', 'ok'),
        ]),
        { empty: '納入物の登録なし' },
      )}${fs.length ? findings(fs) : ''}${fold(`dl-${i}`, `納入物を編集（${(src.deliverables || []).length}件）`, grid(`vendors.${i}.deliverables`, 'deliverables'))}`,
      { side: chip(x.verdict) },
    );
  })}
  ${editors('vendors')}`;
};
