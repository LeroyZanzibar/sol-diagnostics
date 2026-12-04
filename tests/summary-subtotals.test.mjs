import test from 'node:test';
import assert from 'node:assert/strict';
import { harness, nodes, button, html, finding, XLSX } from './outage-only-ui-harness.mjs';

const props = issues => ({ issues, siteName: 'Synthetic site', onBack() {} });
const summaryNodes = tree => nodes(tree).filter(n => n.type === 'details' && n.props.className === 'summary-group').map(n => nodes(n).find(child => child.type === 'summary'));
const unknown = (id, patch = {}) => finding(id, { estimatedLossKwh: null, lossUnknown: true, ...patch });
function setup(issues, grouping = 'monthly') {
  let book;
  const h = harness('app/IssueSummaries.tsx', { grouping }, { XLSX: { ...XLSX, writeFile: value => { book = value; } } });
  const render = () => h.render(props(issues));
  const exportRows = tree => {
    button(tree, 'Export XLSX').props.onClick();
    // Exercise actual XLSX serialization, not only the in-memory row payload.
    const reopened = XLSX.read(XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }), { type: 'buffer' });
    return XLSX.utils.sheet_to_json(reopened.Sheets.Summaries);
  };
  return { h, render, exportRows };
}

for (const grouping of ['monthly', 'quarterly', 'annual']) {
  test(`${grouping}: mixed groups display the known subtotal and unknown count without changing inputs`, () => {
    const issues = [finding('known-a', { estimatedLossKwh: 100.125 }), finding('known-b', { estimatedLossKwh: 23.375 }), unknown('unknown-a'), unknown('unknown-b', { estimatedLossKwh: 0 })];
    const before = JSON.stringify(issues), view = setup(issues, grouping), tree = view.render();
    const summary = html(summaryNodes(tree)[0]);
    assert.match(summary, /123\.5 kWh/);
    assert.match(summary, /Partial/);
    assert.match(summary, /2 findings with unknown loss/);
    const strip = html(nodes(tree).find(n => n.props.className === 'summary-strip'));
    assert.match(strip, /123\.5 kWh/);
    assert.match(strip, /partial/i);
    const rows = view.exportRows(tree), row = rows.find(r => r['Row type'] === 'Summary');
    assert.equal(row['Estimated loss (kWh)'], 123.5);
    assert.equal(row['Loss coverage'], 'Partial');
    assert.equal(row['Unknown-loss findings'], 2);
    assert.equal(rows.find(r => r['Source issue ID'] === 'unknown-b')['Estimated loss (kWh)'], 'Unknown');
    assert.equal(JSON.stringify(issues), before);
  });
}

test('fully known groups retain exact numeric totals and no partial warning', () => {
  const view = setup([finding('a', { estimatedLossKwh: 0.12 }), finding('b', { estimatedLossKwh: 0.23 })]);
  const tree = view.render(), summary = html(summaryNodes(tree)[0]);
  assert.match(summary, /0\.4 kWh/);
  assert.doesNotMatch(summary, /Partial|unknown loss/i);
  const row = view.exportRows(tree).find(r => r['Row type'] === 'Summary');
  assert.equal(row['Estimated loss (kWh)'], 0.35);
  assert.equal(row['Loss coverage'], 'Complete');
  assert.equal(row['Unknown-loss findings'], 0);
});

test('all-unknown groups remain Unknown rather than showing a fabricated zero', () => {
  const view = setup([unknown('a'), unknown('b', { estimatedLossKwh: 777 })]), tree = view.render();
  const summary = html(summaryNodes(tree)[0]);
  assert.match(summary, /Unknown/);
  assert.match(summary, /2 findings with unknown loss/);
  assert.doesNotMatch(summary, /\d[\d,.]* kWh|Partial/);
  const strip = html(nodes(tree).find(n => n.props.className === 'summary-strip'));
  assert.match(strip, /Unknown/);
  assert.doesNotMatch(strip, /0 kWh|777/);
  const row = view.exportRows(tree).find(r => r['Row type'] === 'Summary');
  assert.equal(row['Estimated loss (kWh)'], 'Unknown');
  assert.equal(row['Loss coverage'], 'Unknown');
  assert.equal(row['Unknown-loss findings'], 2);
});

test('known zero plus unknown retains the explicit zero as a partial subtotal', () => {
  const view = setup([finding('zero', { estimatedLossKwh: 0 }), unknown('gap')]), tree = view.render();
  const summary = html(summaryNodes(tree)[0]);
  assert.match(summary, /0 kWh/);
  assert.match(summary, /Partial/);
  assert.match(summary, /1 finding with unknown loss/);
  const row = view.exportRows(tree).find(r => r['Row type'] === 'Summary');
  assert.equal(row['Estimated loss (kWh)'], 0);
  assert.equal(row['Loss coverage'], 'Partial');
});

test('loss sorting and filtering use known subtotals in mixed groups', () => {
  const issues = [finding('a', { equipmentId: 'a', equipmentName: 'A', estimatedLossKwh: 125 }), unknown('a-gap', { equipmentId: 'a', equipmentName: 'A' }), finding('b', { equipmentId: 'b', equipmentName: 'B', estimatedLossKwh: 50 }), unknown('c', { equipmentId: 'c', equipmentName: 'C' })];
  const view = setup(issues);
  view.h.state.sort = { key: 'loss', direction: 'desc' };
  let tree = view.render();
  assert.deepEqual(summaryNodes(tree).map(n => html(n).match(/<strong>([ABC])<\/strong>/)[1]), ['A', 'B', 'C']);
  nodes(tree).find(n => n.props['aria-label'] === 'Filter minimum summarized loss').props.onChange({ target: { value: '100' } });
  tree = view.render();
  assert.equal(summaryNodes(tree).length, 1);
  assert.match(html(summaryNodes(tree)[0]), /125 kWh/);
  assert.equal(view.exportRows(tree).filter(r => r['Row type'] === 'Summary').length, 1);
});

test('period splits preserve counted losses, filtered totals and unique unknown finding counts', () => {
  const common = { startDateTime: '2026-06-30T23:00:00Z', endDateTime: '2026-07-01T01:00:00Z', intervalMinutes: 60 };
  const issues = [finding('known', { ...common, estimatedLossKwh: 100, intervalLosses: [{ timestamp: '2026-06-30T23:00:00Z', lossKwh: 50, countedLossKwh: 20 }, { timestamp: '2026-07-01T00:00:00Z', lossKwh: 90, countedLossKwh: 80 }] }), unknown('gap', common)];
  const before = JSON.stringify(issues), view = setup(issues), tree = view.render();
  assert.equal(summaryNodes(tree).length, 2);
  assert.ok(summaryNodes(tree).every(n => /Partial/.test(html(n))));
  const strip = html(nodes(tree).find(n => n.props.className === 'summary-strip'));
  assert.match(strip, /100 kWh/);
  assert.match(strip, /1 finding with unknown loss/);
  const rows = view.exportRows(tree).filter(r => r['Row type'] === 'Summary');
  assert.deepEqual(rows.map(r => r['Estimated loss (kWh)']).sort((a, b) => a - b), [20, 80]);
  nodes(tree).find(n => n.props['aria-label'] === 'Filter summary period').props.onChange({ target: { value: 'Jun' } });
  const filtered = view.render();
  assert.match(html(nodes(filtered).find(n => n.props.className === 'summary-strip')), /20 kWh/);
  assert.equal(JSON.stringify(issues), before);
});
