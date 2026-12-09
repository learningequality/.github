const test = require('node:test');
const assert = require('node:assert/strict');

const devCommunityNotification = require('./dev-community-notification');
const {
  COMMUNITY_REPOS,
  COMMUNITY_REVIEW_GUIDANCE_URL,
  COMMUNITY_REVIEWS_URL,
  DEV_COMMUNITY_FOOTER,
  DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED,
  LE_BOT_USERNAME,
} = require('./constants');

const PR_URL = 'https://github.com/learningequality/kolibri/pull/9';
const ISSUE_URL = 'https://github.com/learningequality/kolibri/issues/7';

function fakeGithub({ timeline = [], timelineFails = false, issues = {}, failRepo } = {}) {
  const calls = [];
  return {
    calls,
    paginate: async (fn, params) => fn(params),
    rest: {
      issues: {
        listEventsForTimeline: async params => {
          calls.push({ name: 'listEventsForTimeline', args: params });
          if (timelineFails) {
            throw new Error('server error');
          }
          return timeline;
        },
        listForRepo: async params => {
          calls.push({ name: 'listForRepo', args: params });
          if (params.repo === failRepo) {
            throw new Error('server error');
          }
          return (issues[params.repo] || []).filter(
            issue =>
              issue.state === (params.state ?? 'open') &&
              (params.labels === undefined ||
                issue.labels.some(label => label.name.toLowerCase() === params.labels)) &&
              (params.assignee !== 'none' || !issue.assignees.length),
          );
        },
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
        created_at: '2026-11-01T09:00:00Z',
        title,
        html_url: ISSUE_URL,
        labels: labels.map(name => ({ name })),
        assignees: assignees.map(login => ({ login })),
      },
    },
  };
}

async function run(context, githubOptions) {
  const github = fakeGithub(githubOptions);
  const core = fakeCore();
  await devCommunityNotification({ github, context, core });
  assert.deepEqual(core.failures, []);
  const listings = github.calls.filter(call => call.name === 'listForRepo');
  return { message: core.outputs.dev_community_message, github, core, listings };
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

function assignmentEvent(event, login, second, { actor = 'maintainer', minute = '00' } = {}) {
  return {
    event,
    actor: { login: actor },
    assignee: { login },
    created_at: `2026-12-01T10:${minute}:${second}Z`,
  };
}

function assignmentContext({
  action = 'assigned',
  assignee = 'alice',
  assignees = [assignee],
  labels = ['help wanted'],
  state = 'open',
  sender = 'maintainer',
} = {}) {
  const context = issueContext({ action, labels, state, assignees });
  context.payload.assignee = { login: assignee };
  context.payload.sender = { login: sender };
  delete context.payload.label;
  return context;
}

const ASSIGN_ALICE = [assignmentEvent('assigned', 'alice', '57')];

function listedIssue(number, { state = 'open', labels = ['help wanted'], assignees = [] } = {}) {
  return {
    number,
    state,
    labels: labels.map(name => ({ name })),
    assignees: assignees.map(login => ({ login })),
  };
}

test('assigning the last free help wanted issue posts that all are assigned', async () => {
  const { message, core } = await run(assignmentContext(), {
    timeline: [{ event: 'labeled', label: { name: 'help wanted' } }, ...ASSIGN_ALICE],
    issues: {
      kolibri: [
        listedIssue(8, { assignees: ['bob'] }),
        listedIssue(9, { state: 'closed' }),
        listedIssue(10, { labels: ['bug'] }),
      ],
    },
  });
  assert.equal(message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
  assert.deepEqual(core.warnings, []);
});

for (const repo of COMMUNITY_REPOS) {
  test(`a free help wanted issue left in ${repo} posts nothing`, async () => {
    const { message } = await run(assignmentContext(), {
      timeline: ASSIGN_ALICE,
      issues: { [repo]: [listedIssue(8, { labels: ['Help Wanted'] })] },
    });
    assert.equal(message, undefined);
  });
}

test('an issue filed already labeled help wanted and assigned posts nothing', async () => {
  const context = assignmentContext();
  context.payload.issue.created_at = '2026-12-01T10:00:00Z';
  const timeline = [
    {
      event: 'labeled',
      label: { name: 'help wanted' },
      actor: { login: 'maintainer' },
      created_at: '2026-12-01T10:00:00Z',
    },
    assignmentEvent('assigned', 'alice', '00'),
  ];
  const { message, listings } = await run(context, { timeline });
  assert.equal(message, undefined);
  assert.deepEqual(listings, []);
});

test('assignments by different actors within 2 s are separate actions', async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '00', { actor: 'm' }),
    assignmentEvent('assigned', 'bob', '01', { actor: 'n' }),
  ];
  const { message, core } = await run(assignmentContext({ sender: 'm' }), { timeline });
  assert.equal(message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
  assert.deepEqual(core.warnings, []);
});

test("a delivery is read from its sender's event, not a later one by someone else", async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '00', { minute: '01', actor: 'm' }),
    assignmentEvent('assigned', 'bob', '00', { minute: '02', actor: 'n' }),
    assignmentEvent('unassigned', 'alice', '00', { minute: '03', actor: 'n' }),
    assignmentEvent('assigned', 'alice', '00', { minute: '04', actor: 'n' }),
  ];
  const { message, core } = await run(assignmentContext({ sender: 'm' }), { timeline });
  assert.equal(message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
  assert.deepEqual(core.warnings, []);
});

const MULTI_ASSIGN = [
  assignmentEvent('assigned', 'bob', '57'),
  assignmentEvent('assigned', 'alice', '57'),
  assignmentEvent('assigned', 'carol', '59'),
];

test('one action assigning several users posts once, from the first-sorted login', async () => {
  const outcomes = {};
  for (const login of ['alice', 'bob', 'carol']) {
    const context = assignmentContext({ assignee: login, assignees: ['bob', 'alice', 'carol'] });
    outcomes[login] = await run(context, { timeline: MULTI_ASSIGN });
  }
  assert.equal(outcomes.alice.message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
  for (const login of ['bob', 'carol']) {
    assert.equal(outcomes[login].message, undefined);
    assert.deepEqual(outcomes[login].listings, []);
  }
});

for (const [name, timeline] of [
  [
    'unassign then assign',
    [
      assignmentEvent('assigned', 'alice', '10', { minute: '01', actor: 'someone' }),
      assignmentEvent('unassigned', 'alice', '30', { minute: '05' }),
      assignmentEvent('assigned', 'bob', '31', { minute: '05' }),
    ],
  ],
  [
    'assign then unassign',
    [
      assignmentEvent('assigned', 'alice', '10', { minute: '01', actor: 'someone' }),
      assignmentEvent('assigned', 'bob', '30', { minute: '05' }),
      assignmentEvent('unassigned', 'alice', '30', { minute: '05' }),
    ],
  ],
]) {
  test(`swapping the assignee (${name}) posts nothing from either delivery`, async () => {
    for (const [action, assignee] of [
      ['unassigned', 'alice'],
      ['assigned', 'bob'],
    ]) {
      const context = assignmentContext({ action, assignee, assignees: ['bob'] });
      const { message, listings, core } = await run(context, { timeline });
      assert.equal(message, undefined);
      assert.deepEqual(listings, []);
      assert.deepEqual(core.warnings, []);
    }
  });
}

test('adding a second user to an already taken issue posts nothing', async () => {
  const timeline = [
    assignmentEvent('assigned', 'zoe', '00', { minute: '01' }),
    assignmentEvent('assigned', 'aaron', '00', { minute: '09' }),
  ];
  const context = assignmentContext({ assignee: 'aaron', assignees: ['zoe', 'aaron'] });
  const { message, listings } = await run(context, { timeline });
  assert.equal(message, undefined);
  assert.deepEqual(listings, []);
});

test('a reassignment is read from its own event, not an earlier one for that login', async () => {
  const timeline = [
    assignmentEvent('assigned', 'bob', '00', { minute: '01', actor: 'someone' }),
    assignmentEvent('assigned', 'alice', '00', { minute: '02' }),
    assignmentEvent('unassigned', 'bob', '00', { minute: '03', actor: 'someone' }),
    assignmentEvent('unassigned', 'alice', '00', { minute: '04' }),
    assignmentEvent('assigned', 'alice', '00', { minute: '08' }),
  ];
  const { message } = await run(assignmentContext(), { timeline });
  assert.equal(message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
});

test('assignments by one actor more than 2 s apart are separate actions', async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '00'),
    assignmentEvent('assigned', 'bob', '03'),
  ];
  const first = await run(assignmentContext(), { timeline });
  assert.equal(first.message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
  const second = await run(assignmentContext({ assignee: 'bob', assignees: ['alice', 'bob'] }), {
    timeline,
  });
  assert.equal(second.message, undefined);
});

test('an issue freed by an earlier unassignment counts as free', async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '00', { minute: '01' }),
    assignmentEvent('unassigned', 'alice', '00', { minute: '02', actor: LE_BOT_USERNAME }),
    assignmentEvent('assigned', 'alice', '00', { minute: '09' }),
  ];
  const { message } = await run(assignmentContext(), { timeline });
  assert.equal(message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
});

for (const [name, githubOptions, context] of [
  ['the timeline lacks the delivery event', { timeline: [] }, assignmentContext()],
  ['the timeline read fails', { timelineFails: true }, assignmentContext()],
  [
    'the timeline lags behind the payload',
    { timeline: [assignmentEvent('assigned', 'bob', '57')] },
    assignmentContext({ assignee: 'bob', assignees: ['alice', 'bob'] }),
  ],
]) {
  test(`${name}: posts nothing and warns`, async () => {
    const { message, core } = await run(context, githubOptions);
    assert.equal(message, undefined);
    assert.equal(core.warnings.length, 1);
  });
}

test('the assigned issue still listed as free in its own repo does not block the post', async () => {
  const { message } = await run(assignmentContext(), {
    timeline: ASSIGN_ALICE,
    issues: { kolibri: [listedIssue(7)] },
  });
  assert.equal(message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
});

test('a free issue with the same number in another repo posts nothing', async () => {
  const { message } = await run(assignmentContext(), {
    timeline: ASSIGN_ALICE,
    issues: { studio: [listedIssue(7)] },
  });
  assert.equal(message, undefined);
});

test('another free help wanted issue remaining posts nothing', async () => {
  const { message } = await run(assignmentContext(), {
    timeline: ASSIGN_ALICE,
    issues: { kolibri: [listedIssue(8)] },
  });
  assert.equal(message, undefined);
});

test('a pull request in the listing is not a free issue', async () => {
  const { message } = await run(assignmentContext(), {
    timeline: ASSIGN_ALICE,
    issues: { kolibri: [{ ...listedIssue(8), pull_request: {} }] },
  });
  assert.equal(message, DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED);
});

test('a failed listing posts nothing and warns', async () => {
  const { message, core } = await run(assignmentContext(), {
    timeline: ASSIGN_ALICE,
    failRepo: 'studio',
  });
  assert.equal(message, undefined);
  assert.equal(core.warnings.length, 1);
});

function unassignment(options) {
  return assignmentContext({ action: 'unassigned', assignees: [], ...options });
}

test('removing the last assignee posts that the issue is available', async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '00', { minute: '01' }),
    assignmentEvent('unassigned', 'alice', '00', { minute: '09', actor: LE_BOT_USERNAME }),
  ];
  const { message, listings } = await run(unassignment({ sender: LE_BOT_USERNAME }), {
    timeline,
  });
  assert.ok(message.includes(`<${ISSUE_URL}|Add a search box>`));
  assert.ok(message.endsWith(DEV_COMMUNITY_FOOTER));
  assert.deepEqual(listings, []);
});

test('an earlier assignment of a deleted account does not stop the post', async () => {
  const timeline = [
    { ...assignmentEvent('assigned', 'ghost', '00', { minute: '01' }), assignee: null },
    assignmentEvent('assigned', 'alice', '00', { minute: '02' }),
    assignmentEvent('unassigned', 'alice', '00', { minute: '09' }),
  ];
  const { message, core } = await run(unassignment(), { timeline });
  assert.ok(message.includes(ISSUE_URL));
  assert.deepEqual(core.warnings, []);
});

test('one action removing several users posts once, from the first-sorted login', async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '00', { minute: '01' }),
    assignmentEvent('assigned', 'bob', '00', { minute: '02' }),
    assignmentEvent('unassigned', 'bob', '57', { minute: '09' }),
    assignmentEvent('unassigned', 'alice', '58', { minute: '09' }),
  ];
  const alice = await run(unassignment({ assignee: 'alice' }), { timeline });
  assert.ok(alice.message.includes(ISSUE_URL));
  const bob = await run(unassignment({ assignee: 'bob' }), { timeline });
  assert.equal(bob.message, undefined);
});

test('removing one of two assignees posts nothing', async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '00', { minute: '01' }),
    assignmentEvent('assigned', 'bob', '00', { minute: '02' }),
    assignmentEvent('unassigned', 'alice', '00', { minute: '09' }),
  ];
  const { message } = await run(unassignment({ assignees: ['bob'] }), { timeline });
  assert.equal(message, undefined);
});

test('assigning and unassigning within one action on a free issue posts nothing', async () => {
  const timeline = [
    assignmentEvent('assigned', 'alice', '30'),
    assignmentEvent('unassigned', 'alice', '31'),
  ];
  const assigned = await run(assignmentContext({ assignees: [] }), { timeline });
  assert.equal(assigned.message, undefined);
  const unassigned = await run(unassignment(), { timeline });
  assert.equal(unassigned.message, undefined);
});

for (const [name, options] of [
  ['without help wanted', { labels: ['bug'] }],
  ['closed', { state: 'closed' }],
]) {
  test(`assigning an issue ${name} posts nothing and reads no timeline`, async () => {
    const { message, github } = await run(assignmentContext(options), { timeline: ASSIGN_ALICE });
    assert.equal(message, undefined);
    assert.deepEqual(github.calls, []);
  });
}

function reopened(options) {
  const context = issueContext({ action: 'reopened', labels: ['help wanted'], ...options });
  delete context.payload.label;
  return context;
}

test('reopening a free help wanted issue posts that it is available', async () => {
  const { message } = await run(reopened());
  assert.ok(message.includes(`<${ISSUE_URL}|Add a search box>`));
});

for (const [name, options] of [
  ['an assigned', { assignees: ['alice'] }],
  ['a non-help wanted', { labels: ['bug'] }],
]) {
  test(`reopening ${name} issue posts nothing`, async () => {
    const { message } = await run(reopened(options));
    assert.equal(message, undefined);
  });
}
