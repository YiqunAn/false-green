export const styles = `
:root {
  color-scheme: light;
  --paper: #f6f7f1;
  --ink: #172920;
  --forest: #143d2d;
  --lime: #dcfa75;
  --muted: #59685e;
  --line: #d9ded3;
}
* { box-sizing: border-box; min-width: 0; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 14px/1.45 'Segoe UI', Arial, sans-serif; }
button, summary { font: inherit; cursor: pointer; }
button { border: 1px solid var(--line); border-radius: 6px; padding: 6px 10px; background: transparent; color: inherit; }
button:focus-visible, summary:focus-visible { outline: 3px solid #59880b; outline-offset: 3px; }
header, main, footer { max-width: 1240px; margin: auto; padding: 16px 28px; }
header { display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--line); }
.brand { font-size: 22px; font-weight: 750; letter-spacing: -1px; }
.mark { width: 34px; height: 34px; flex-shrink: 0; }
.run { margin-left: auto; text-align: right; font-size: 11px; color: var(--muted); overflow-wrap: anywhere; }
h1 { font-size: clamp(28px, 4vw, 38px); line-height: 1.1; letter-spacing: -1.4px; margin: 5px 0 8px; }
h2 { font-size: 21px; letter-spacing: -.5px; margin: 0; }
h3 { font-size: 14px; margin: 12px 0 6px; }
p { margin: 8px 0; }
.eyebrow { text-transform: uppercase; letter-spacing: 1px; font-size: 10px; font-weight: 700; }
.muted, small { color: var(--muted); }
.meta { margin-bottom: 14px; color: var(--muted); font-size: 12px; }
.hero { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: 14px; }
.score { background: var(--forest); color: white; border-radius: 10px; padding: 18px; }
.score .muted { color: #c6d8ca; font-size: 12px; }
.scorehead { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
.scorehead strong { font-size: 28px; letter-spacing: -1px; }
.barrow { display: grid; grid-template-columns: 115px minmax(0, 1fr) 62px; align-items: center; gap: 10px; margin: 10px 0; font-size: 10px; }
.track { height: 5px; background: #436251; border-radius: 9px; overflow: hidden; }
.fill { height: 100%; background: var(--lime); }
.before { background: #acc1af; }
.barrow strong { text-align: right; font-size: 18px; }
.aside { border: 1px solid var(--line); border-radius: 10px; padding: 16px; background: white; }
.aside .proposal { border: 0; padding: 0; background: transparent; }
.aside details { margin-top: 6px; }
.stats { display: flex; flex-wrap: wrap; gap: 6px 20px; padding: 10px 0; font-size: 12px; }
.sectionhead { margin: 16px 0 10px; display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
.filters { flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
.filters button { font-size: 12px; }
.filters button[aria-pressed=true] { background: var(--ink); color: var(--lime); border-color: var(--ink); }
.workspace { display: grid; grid-template-columns: minmax(0, .65fr) minmax(0, 2fr); border: 1px solid var(--line); border-radius: 10px; background: white; }
.workspace > *, .hero > *, .source-diff > *, .comparison > * { min-width: 0; }
.records { padding: 8px; border-right: 1px solid var(--line); }
.record { display: block; text-align: left; width: 100%; border-color: transparent; padding: 10px; margin-bottom: 4px; overflow-wrap: anywhere; }
.record[aria-pressed=true] { background: #edf2e5; border-color: #bdcdad; }
.record small { display: block; font-size: 11px; }
.status { display: inline-block; font-size: 10px; text-transform: uppercase; font-weight: 700; }
.review, .error { color: #865615; }
.verified { color: #23613b; }
.detail { padding: 18px; min-width: 0; overflow-wrap: anywhere; scroll-margin-top: 12px; }
.detail:focus { outline: 2px solid #59880b; outline-offset: -3px; }
.detail .eyebrow { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.location { font: 11px/1.5 Consolas, monospace; overflow-wrap: anywhere; margin: 4px 0 10px; }
.source-diff, .comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.code, pre { display: block; max-width: 100%; font: 12px/1.6 Consolas, 'Cascadia Code', monospace; background: #f1f4ed; border-radius: 5px; padding: 10px; white-space: pre-wrap; overflow-wrap: anywhere; tab-size: 2; margin: 4px 0; }
mark { background: var(--lime); color: var(--ink); border-radius: 2px; }
.proposal { margin-top: 12px; padding: 12px; border: 1px solid #c3d3ad; border-radius: 7px; background: #f5f9ed; overflow-wrap: anywhere; }
.proposal h3 { margin: 5px 0 8px; }
.comparison small, .comparison strong { display: block; }
.comparison strong { font: 700 21px/1.3 Consolas, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
dl { display: grid; grid-template-columns: 110px minmax(0, 1fr); gap: 6px; margin: 8px 0; }
dt { color: var(--muted); font-size: 12px; }
dd { margin: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.empty { padding: 20px; color: var(--muted); }
details { margin-top: 12px; border-top: 1px solid var(--line); padding-top: 8px; }
summary { font-size: 12px; font-weight: 600; }
.night { margin: 16px 0; padding: 16px; background: white; border: 1px solid var(--line); border-radius: 10px; overflow-wrap: anywhere; }
.night .sectionhead { margin-top: 0; }
.night-totals, .cap-distribution { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 12px 0; }
.night-totals strong { display: block; font-size: clamp(18px, 3vw, 26px); font-variant-numeric: tabular-nums; }
.night-totals span, .cap-part { font-size: 12px; }
.cap-part span, .cap-part meter { display: block; width: 100%; }
.cap-part meter { height: 12px; accent-color: var(--forest); }
.critical { color: #922d27; border-left: 3px solid #922d27; padding-left: 10px; }
.night dl { grid-template-columns: minmax(110px, 1fr) minmax(0, 2fr); }
.math { margin-top: 0; }
.events { list-style: none; padding: 0; }
.events li { padding: 8px 0; border-bottom: 1px solid var(--line); }
.events time { font-size: 12px; color: var(--muted); }
footer { font-size: 11px; color: var(--muted); border-top: 1px solid var(--line); }
[hidden] { display: none !important; }
.js-only { display: none; }
.enhanced .js-only { display: initial; }
.enhanced .filters { display: flex; }
@media(max-width:720px) {
  header, main, footer { padding: 12px; }
  header { flex-wrap: wrap; gap: 8px; }
  .run { max-width: 45%; }
  .hero, .workspace { grid-template-columns: minmax(0, 1fr); }
  .records { display: flex; gap: 6px; overflow-x: auto; border-right: 0; border-bottom: 1px solid var(--line); }
  .record { flex: 0 0 170px; margin: 0; }
  .score, .aside, .detail { padding: 12px; }
  .barrow { grid-template-columns: 105px minmax(0, 1fr) 55px; gap: 6px; }
  .sectionhead { display: block; }
  .sectionhead .muted { font-size: 12px; }
  .source-diff { grid-template-columns: minmax(0, 1fr); }
  dl { grid-template-columns: 90px minmax(0, 1fr); }
}
@media print {
  body { background: white; font-size: 11px; }
  header, main, footer { max-width: none; padding: 10px; }
  .js-only, .filters, .records { display: none !important; }
  .workspace { display: block; border: 0; }
  .detail[hidden] { display: block !important; }
  .detail { break-inside: avoid; border-top: 1px solid #aaa; }
  details > * { display: block !important; }
  .score, .fill { print-color-adjust: exact; }
}
`;

export const script = `
(() => {
  document.documentElement.classList.add('enhanced');
  const records = [...document.querySelectorAll('.record')];
  const panels = [...document.querySelectorAll('.detail')];
  const filters = [...document.querySelectorAll('[data-filter]')];
  function select(record, focus = false) {
    records.forEach(item => item.setAttribute('aria-pressed', String(item === record)));
    panels.forEach(panel => { panel.hidden = panel.id !== record?.getAttribute('aria-controls'); });
    if (focus && record) document.getElementById(record.getAttribute('aria-controls')).focus();
  }
  records.forEach(record => record.addEventListener('click', () => select(record, true)));
  filters.forEach(filter => filter.addEventListener('click', () => {
    filters.forEach(item => item.setAttribute('aria-pressed', String(item === filter)));
    records.forEach(record => { record.hidden = filter.dataset.filter !== 'all' && record.dataset.status !== filter.dataset.filter; });
    const visible = records.filter(record => !record.hidden);
    select(visible.find(record => record.getAttribute('aria-pressed') === 'true') || visible[0]);
    document.getElementById('no-matches').hidden = visible.length > 0;
  }));
  select(records.find(record => record.dataset.status === 'verified') || records[0]);
  document.getElementById('print').addEventListener('click', () => window.print());
})();
`;
