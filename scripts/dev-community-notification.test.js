const test = require('node:test');
const assert = require('node:assert/strict');

const devCommunityNotification = require('./dev-community-notification');
const {
  COMMUNITY_REVIEW_GUIDANCE_URL,
  COMMUNITY_REVIEWS_URL,
  DEV_COMMUNITY_FOOTER,
  LE_BOT_USERNAME,
} = require('./constants');

const PR_URL = 'https://github.com/learningequality/kolibri/pull/9';
const ISSUE_URL = 'https://github.com/learningequality/kolibri/issues/7';

function fakeGithub() {
  const calls = [];
  const record = name => async args => {
    calls.push({ name, args });
    return { data: [] };
  };
  return {
    calls,
    paginate: record('paginate'),
    rest: {
      issues: {
        listForRepo: record('listForRepo'),
        listEventsForTimeline: record('listEventsForTimeline'),
      },
    },
  };
}

function fakeCore() {
  const failures = [];
  const warnings = [];
  const outputs = {};
  return {
    failures,
    warnings,
    outputs,
    info() {},
    warning(message) {
      warnings.push(message);
    },
    setOutput(name, value) {
      outputs[name] = value;
    },
    setFailed(message) {
      failures.push(message);
    },
  };
}

function prContext({
  repo = 'kolibri',
  label = 'community-review',
  state = 'open',
  title = 'Fix the sync button',
  sender = 'maintainer',
} = {}) {
  return {
    eventName: 'pull_request_target',
    repo: { owner: 'learningequality', repo },
    payload: {
      action: 'labeled',
      label: { name: label },
      sender: { login: sender },
      pull_request: { number: 9, state, title, html_url: PR_URL },
    },
  };
}

function issueContext({
  repo = 'kolibri',
  action = 'labeled',
  label = 'help wanted',
  labels = [label],
  state = 'open',
  assignees = [],
  title = 'Add a search box',
} = {}) {
  return {
    eventName: 'issues',
    repo: { owner: 'learningequality', repo },
    payload: {
      action,
      label: { name: label },
      sender: { login: 'maintainer' },
      issue: {
        number: 7,
        state,
        title,
        html_url: ISSUE_URL,
        labels: labels.map(name => ({ name })),
        assignees: assignees.map(login => ({ login })),
      },
    },
  };
}

async function run(context) {
  const github = fakeGithub();
  const core = fakeCore();
  await devCommunityNotification({ github, context, core });
  assert.deepEqual(core.failures, []);
  return { message: core.outputs.dev_community_message, github, core };
}

test('community-review label on a PR posts the review notification', async () => {
  const { message } = await run(prContext());
  assert.ok(message.includes(`<${PR_URL}|Fix the sync button>`));
  assert.ok(message.includes(COMMUNITY_REVIEW_GUIDANCE_URL));
  assert.ok(message.includes(COMMUNITY_REVIEWS_URL));
  assert.ok(message.includes('[kolibri]'));
  assert.ok(message.endsWith(DEV_COMMUNITY_FOOTER));
});

test('community-review label added by the bot app still posts', async () => {
  const { message } = await run(prContext({ sender: LE_BOT_USERNAME }));
  assert.ok(message.includes(PR_URL));
});

test('a title is escaped for Slack only, leaving JSON escaping to the workflow', async () => {
  const { message } = await run(prContext({ title: 'a "b" \\c <d> & e' }));
  assert.ok(message.includes('|a "b" \\c &lt;d&gt; &amp; e>'));
  assert.ok(message.includes('\n'));
});

test('another PR label posts nothing', async () => {
  const { message } = await run(prContext({ label: 'bug' }));
  assert.equal(message, undefined);
});

test('community-review label on a closed PR posts nothing', async () => {
  const { message } = await run(prContext({ state: 'closed' }));
  assert.equal(message, undefined);
});

test('help wanted label on a free open issue posts, matching case-insensitively', async () => {
  const { message } = await run(issueContext({ label: 'Help Wanted' }));
  assert.ok(message.includes(`<${ISSUE_URL}|Add a search box>`));
  assert.ok(message.includes('[kolibri]'));
  assert.ok(message.endsWith(DEV_COMMUNITY_FOOTER));
});

test('help wanted label on an assigned issue posts nothing', async () => {
  const { message } = await run(issueContext({ assignees: ['octocat'] }));
  assert.equal(message, undefined);
});

test('help wanted label on a closed issue posts nothing', async () => {
  const { message } = await run(issueContext({ state: 'closed' }));
  assert.equal(message, undefined);
});

test('another label on an issue already carrying help wanted posts nothing', async () => {
  const { message } = await run(issueContext({ label: 'bug', labels: ['help wanted', 'bug'] }));
  assert.equal(message, undefined);
});

for (const [name, context] of [
  ['community-review PR label', prContext({ repo: 'test-actions' })],
  ['help wanted issue label', issueContext({ repo: 'test-actions' })],
  ['help wanted issue assignment', issueContext({ repo: 'test-actions', action: 'assigned' })],
  ['help wanted issue unassignment', issueContext({ repo: 'test-actions', action: 'unassigned' })],
  ['help wanted issue reopen', issueContext({ repo: 'test-actions', action: 'reopened' })],
]) {
  test(`${name} outside COMMUNITY_REPOS posts nothing and calls no API`, async () => {
    const { message, github } = await run(context);
    assert.equal(message, undefined);
    assert.deepEqual(github.calls, []);
  });
}
