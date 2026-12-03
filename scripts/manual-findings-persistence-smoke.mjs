// Synthetic-only scenario shared by native-image smoke and production HTTP.
// All writes use the real API; the native read-only probe needs only Node builtins.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';

export const manualFindingsStorageProgram = `
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
const [directory, siteId] = process.argv.slice(1);
assert.ok(directory && siteId);
const db = new DatabaseSync(join(directory, 'sol-diagnostics.sqlite'), {readOnly: true});
try {
  db.exec('BEGIN');
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  const rows = {};
  for (const [table, order] of [['manual_findings', 'id'], ['finding_comments', 'id'],
    ['finding_requests', 'request_id'], ['monthly_unconfirmed_loss', 'site_id']])
    rows[table] = db.prepare('SELECT * FROM ' + table + ' WHERE site_id=? ORDER BY ' + order).all(siteId);
  rows.automaticCounts = {};
  for (const table of ['analysis_runs', 'analysis_jobs', 'performance_summaries', 'issue_event_reviews', 'telemetry_imports'])
    rows.automaticCounts[table] = db.prepare('SELECT COUNT(*) AS n FROM ' + table + ' WHERE site_id=?').get(siteId).n;
  console.log(JSON.stringify(rows));
} finally { db.close(); }
`;

const detached = value => JSON.parse(JSON.stringify(value));
function freeze(value) {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
const manualPath = siteId => `/api/manual-findings?${new URLSearchParams({siteId})}`;
const threadPath = (siteId, issueId) => `/api/finding-comments?${new URLSearchParams({siteId, issueId, origin: 'manual'})}`;
const monthlyPath = siteId => `/api/monthly-data?${new URLSearchParams({siteId})}`;
const jsonPost = body => ({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
function noAnalysis(stored) {
  assert.deepEqual(stored.automaticCounts, {analysis_runs: 0, analysis_jobs: 0,
    performance_summaries: 0, issue_event_reviews: 0, telemetry_imports: 0},
  'Manual-only site must not acquire automatic analysis, reviews or imports');
}
function assertScenario({manual, threads, confirmedLoss, ids}) {
  assert.equal(manual.timezone, 'America/New_York');
  assert.deepEqual(manual.equipment, []);
  assert.equal(manual.issues.length, 3);
  for (const [kind, loss, type] of [['positive', 123.25, 'Underperformance'], ['unknown', null, 'Data issue'], ['zero', 0, 'Outage']]) {
    const issue = manual.issues.find(item => item.id === ids[kind]);
    assert.ok(issue, `${kind} finding retained`);
    assert.equal(issue.origin, 'manual');
    assert.equal(issue.eventKey, `manual:${ids[kind]}`);
    assert.equal(issue.status, 'Confirmed');
    assert.equal(issue.version, 1);
    assert.equal(issue.type, type);
    assert.equal(issue.equipmentId, '@site');
    assert.equal(issue.estimatedLossKwh, loss);
    assert.equal(issue.enteredLossKwh, loss);
    assert.equal(issue.lossUnknown, loss === null);
    assert.equal(issue.allocation.method, loss === null ? 'unknown' : 'elapsed');
    assert.equal(issue.startDateTime, '2026-01-15T12:00:00.000Z');
    assert.equal(issue.endDateTime, '2026-01-15T13:00:00.000Z');
  }
  assert.equal(confirmedLoss.state, 'current');
  assert.equal(confirmedLoss.analysisRunId, null);
  assert.equal(confirmedLoss.timezone, 'America/New_York');
  assert.deepEqual(Object.keys(confirmedLoss.months), ['2026-01']);
  const january = confirmedLoss.months['2026-01'];
  assert.deepEqual(january.value, {n: '493', d: '4'}, 'Independent known subtotal: 123.25 + zero; Unknown is not zero');
  assert.equal(january.confirmedCount, 3);
  assert.equal(january.unknownCount, 1);
  assert.equal(january.state, 'partial');
  assert.match(january.reason, /unknown loss.*excluded/);
  const comments = threads.positive.comments;
  assert.equal(comments.length, 2);
  const parent = comments.find(item => item.id === ids.parent);
  const reply = comments.find(item => item.id === ids.reply);
  assert.ok(parent && reply);
  assert.equal(parent.parentId, null);
  assert.equal(parent.body, null, 'Removal retains a parent placeholder');
  assert.equal(parent.version, 3);
  assert.ok(parent.editedAt && parent.removedAt);
  assert.equal(reply.parentId, parent.id);
  assert.equal(reply.body, 'Synthetic retained reply');
  assert.equal(reply.version, 1);
  assert.equal(reply.removedAt, null);
  assert.deepEqual(threads.unknown, {comments: []});
  assert.deepEqual(threads.zero, {comments: []});
}

export async function runManualFindingsPersistenceSmoke({api, request, storage}) {
  const {site} = await api('/api/site-settings', 'POST', {
    name: 'Synthetic native manual findings', country: 'US', latitude: '35.2', longitude: '-80.8',
  });
  const siteId = site.id;
  const empty = await storage(siteId);
  noAnalysis(empty);
  for (const table of ['manual_findings', 'finding_comments', 'finding_requests', 'monthly_unconfirmed_loss'])
    assert.deepEqual(empty[table], [], 'Refuse a populated synthetic site');
  for (const endpoint of ['/api/manual-findings', '/api/finding-comments']) {
    for (const options of [{authenticated: false}, {...jsonPost({siteId}), authenticated: false}]) {
      const response = await request(endpoint, options);
      assert.equal(response.status, 401);
      assert.match(response.headers.get('www-authenticate') || '', /^Basic /);
    }
    const options = jsonPost({siteId});
    options.headers.Origin = 'https://untrusted.example';
    const response = await request(endpoint, options);
    assert.equal(response.status, 403, await response.text());
  }
  assert.deepEqual(await storage(siteId), empty, 'Denied requests must not write finding state');
  const replays = [];
  async function write(path, body, field) {
    const result = await api(path, 'POST', body);
    replays.push(detached({path, body, field, result: result[field]}));
    return result[field];
  }
  const ids = {};
  for (const [kind, loss, type] of [['positive', 123.25, 'Underperformance'], ['unknown', null, 'Data issue'], ['zero', 0, 'Outage']]) {
    const finding = await write('/api/manual-findings', {
      siteId, requestId: randomUUID(), equipmentId: '@site', type,
      startDateTime: '2026-01-15T12:00:00.000Z', endDateTime: '2026-01-15T13:00:00.000Z',
      estimatedLossKwh: loss, ...(kind === 'positive' ? {initialComment: 'Synthetic initial context'} : {}),
    }, 'finding');
    assert.equal(finding.estimatedLossKwh, loss);
    assert.equal(finding.status, 'Confirmed');
    assert.equal(finding.version, 1);
    assert.ok(finding.id);
    ids[kind] = finding.id;
  }
  const initial = await api(threadPath(siteId, ids.positive));
  assert.equal(initial.comments.length, 1);
  const parent = initial.comments[0];
  assert.equal(parent.body, 'Synthetic initial context');
  assert.equal(parent.version, 1);
  ids.parent = parent.id;
  const comment = body => write('/api/finding-comments', {siteId, issueId: ids.positive,
    origin: 'manual', requestId: randomUUID(), ...body}, 'comment');
  const reply = await comment({parentId: parent.id, body: 'Synthetic retained reply'});
  ids.reply = reply.id;
  assert.equal(reply.parentId, parent.id);
  const edited = await comment({id: parent.id, version: 1, body: 'Synthetic edited context'});
  assert.equal(edited.body, 'Synthetic edited context');
  assert.equal(edited.version, 2);
  assert.ok(edited.editedAt);
  const removed = await comment({id: parent.id, version: 2, remove: true});
  assert.equal(removed.body, null);
  assert.equal(removed.version, 3);
  assert.equal(removed.editedAt, edited.editedAt);
  assert.ok(removed.removedAt);
  const manual = await api(manualPath(siteId));
  const threads = {};
  for (const kind of ['positive', 'unknown', 'zero']) threads[kind] = await api(threadPath(siteId, ids[kind]));
  const {confirmedLoss, unconfirmedLoss} = await api(monthlyPath(siteId));
  assertScenario({manual, threads, confirmedLoss, ids});
  const stored = await storage(siteId);
  noAnalysis(stored);
  assert.equal(stored.manual_findings.length, 3);
  assert.equal(stored.finding_comments.length, 2);
  assert.equal(stored.finding_requests.length, 6);
  assert.equal(stored.monthly_unconfirmed_loss.length, 1);
  assert.deepEqual(JSON.parse(stored.monthly_unconfirmed_loss[0].payload_json), unconfirmedLoss);
  for (const replay of replays) {
    const receipt = stored.finding_requests.find(row => row.request_id === replay.body.requestId);
    assert.ok(receipt, 'Every acknowledged write has a durable request receipt');
    assert.deepEqual(JSON.parse(receipt.response_json), replay.result);
  }
  const expected = freeze(detached({siteId, ids, manual, threads, confirmedLoss, unconfirmedLoss, stored, replays}));
  await verifyManualFindingsPersistence({api, storage, expected});
  return {expected};
}

export async function verifyManualFindingsPersistence({api, storage, expected}) {
  // MUST precede ANY GET or replay: derivation and retry could restore lost rows.
  assert.deepEqual(await storage(expected.siteId), expected.stored,
    'Exact persisted manual findings, comments, request receipts and monthly row must survive before GET/retry');
  noAnalysis(expected.stored);
  const manual = await api(manualPath(expected.siteId));
  const threads = {};
  for (const kind of ['positive', 'unknown', 'zero']) threads[kind] = await api(threadPath(expected.siteId, expected.ids[kind]));
  const {confirmedLoss, unconfirmedLoss} = await api(monthlyPath(expected.siteId));
  assertScenario({manual, threads, confirmedLoss, ids: expected.ids});
  assert.deepEqual({manual, threads, confirmedLoss, unconfirmedLoss}, {
    manual: expected.manual, threads: expected.threads, confirmedLoss: expected.confirmedLoss, unconfirmedLoss: expected.unconfirmedLoss,
  });
  for (const replay of expected.replays) {
    // Includes old edit/remove versions: success must come from the saved receipt,
    // not a second mutation or a newly synthesized acknowledgement.
    const result = await api(replay.path, 'POST', replay.body);
    assert.deepEqual(result[replay.field], replay.result, 'Retry returns the exact original acknowledged write');
  }
  assert.deepEqual(await storage(expected.siteId), expected.stored,
    'GET and idempotent retries must not change stored finding/comment/receipt bytes');
}
