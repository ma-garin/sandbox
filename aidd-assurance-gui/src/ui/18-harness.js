V.harness = () => {
  const h = res.harness;
  const a = cur().harness || {};
  return html`${banner(h.verdict, `${h.items.length}項目のうち実証済み ${h.items.filter((i) => i.state === '実証済み').length}、未実証 ${h.items.filter((i) => i.state === '未実証').length}、不足 ${h.items.filter((i) => i.state === '不足').length}、不明 ${h.items.filter((i) => i.state === '不明').length}。`)}
  ${h.groups.map((g) =>
    card(
      g.name,
      table(
        ['仕組み', '状態', '用意', '実演', '対応'],
        h.items
          .filter((i) => i.group === g.name)
          .map((i) => [
            html`${i.name}<small>${i.id}　${sec(i.section)}</small>`,
            chip(i.state),
            sel(
              html`data-harn="${i.id}" data-k="have" aria-label="${i.name}の用意"`,
              [
                ['', '未入力'],
                ['yes', 'あり'],
                ['no', 'なし'],
                ['unknown', '不明'],
                ...(i.severity === 'Critical' ? [] : [['na', '対象外']]),
              ],
              a[i.id]?.have,
            ),
            sel(
              html`data-harn="${i.id}" data-k="tested" aria-label="${i.name}の実演"`,
              [
                ['', '未入力'],
                ['yes', '実演あり'],
                ['no', '実演なし'],
              ],
              a[i.id]?.tested,
            ),
            i.state === '実証済み' ? '' : html`${i.action}<small>${i.owner}</small>`,
          ]),
      ),
      { side: html`<small>実証済み ${g.proven}/${g.total}</small>` },
    ),
  )}
  ${own(h)}`;
};
