const test = require('node:test');
const assert = require('node:assert/strict');

const contributorIssueComment = require('./contributor-issue-comment');
const {
  LE_BOT_USERNAME,
  ISSUE_LABEL_HELP_WANTED,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ASSIGN_COOLDOWN_DAYS,
  MIN_MERGED_PULL_REQUESTS,
  BOT_MESSAGE_ASSIGN_SUCCESS,
  BOT_MESSAGE_ASSIGN_CHECK_FAILED,
  BOT_MESSAGE_ALREADY_ASSIGNED,
  BOT_MESSAGE_ISSUE_NOT_OPEN,
  BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE,
  COMMUNITY_REPOS,
} = require('./constants');

const AUTHOR = 'outsider';
const OWNER = 'learningequality';
const REPO = COMMUNITY_REPOS[0];
const OTHER_REPO = COMMUNITY_REPOS[1];

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const issueUrl = (number, repo = REPO) => `https://github.com/${OWNER}/${repo}/issues/${number}`;

const BOTH_LABELS = [ISSUE_LABEL_HELP_WANTED, ISSUE_LABEL_GOOD_FIRST_ISSUE];
const HELP_WANTED_ONLY = [ISSUE_LABEL_HELP_WANTED];

function fakeContext(body = '/assign', { assignees = [], author = AUTHOR } = {}) {
  return {
    repo: { owner: OWNER, repo: REPO },
    payload: {
      issue: {
        number: 50,
        html_url: issueUrl(50),
        title: 'An issue',
        user: { login: 'maintainer' },
        assignees: assignees.map(login => ({ login })),
      },
      comment: { id: 1, body, user: { login: author } },
    },
  };
}

function fakeCore() {
  const outputs = {};
  const warnings = [];
  const failures = [];
  return {
    outputs,
    warnings,
    failures,
    info() {},
    warning(message) {
      warnings.push(message);
    },
    setFailed(message) {
      failures.push(message);
    },
    setOutput(name, value) {
      outputs[name] = value;
    },
  };
}

/**
 * assigned: issues assigned to the author, as { number, repo }.
 * pullRequests: the author's pull requests, as { number, repo, closes, draft, state },
 *   where closes lists the issue URLs GitHub records as closing references and state
 *   defaults to 'open'.
 * unassigned: the author's removals, as { number, repo, by, daysAgo }, where by defaults
 *   to a maintainer and daysAgo to 0.
 * history: 'private' makes the unassignment search answer 422, 'error' makes it answer 500,
 *   'incomplete' makes it time out with partial results, and 'timeline' makes reading an
 *   issue's timeline raise.
 * failIssues / failPullRequests / failLinks: make those lookups raise.
 * labels: the labels on the issue being commented on.
 * merged: the author's merged pull request count, or 'private' for a 422, or 'error' for a 500.
 * assigneesNow: the issue's assignees when read at assignment time, unlike the event payload's.
 * failAssignees: make reading them raise.
 */
function fakeGithub({
  labels = BOTH_LABELS,
  merged = 0,
  assigned = [],
  pullRequests = [],
  unassigned = [],
  history = 'readable',
  failIssues = false,
  failPullRequests = false,
  failLinks = false,
  assigneesNow = [],
  failAssignees = false,
} = {}) {
  const calls = {
    comments: [],
    assigned: [],
    linkLookups: [],
    mergedQueries: [],
    historyQueries: [],
  };
  return {
    calls,
    paginate: async (fn, params, mapFn) => {
      const data = await fn(params);
      return mapFn ? mapFn({ data }) : data;
    },
    graphql: async (query, { owner, repo, number }) => {
      calls.linkLookups.push({ owner, repo, number });
      if (failLinks) {
        throw new Error('GraphQL unavailable');
      }
      const pr = pullRequests.find(p => p.repo === repo && p.number === number);
      return {
        repository: {
          pullRequest: {
            closingIssuesReferences: {
              nodes: (pr?.closes || []).map(url => ({
                number: Number(url.split('/').pop()),
                url,
                assignees: { nodes: [{ login: AUTHOR }] },
              })),
            },
          },
        },
      };
    },
    rest: {
      issues: {
        listLabelsOnIssue: async () => labels.map(name => ({ name })),
        get: async () => {
          if (failAssignees) {
            throw new Error('REST unavailable');
          }
          return { data: { assignees: assigneesNow.map(login => ({ login })) } };
        },
        listComments: async () => ({
          data: calls.comments.map(({ body }) => ({ body, user: { login: LE_BOT_USERNAME } })),
        }),
        listForRepo: async ({ repo }) => {
          if (failIssues) {
            throw new Error('REST unavailable');
          }
          return assigned
            .filter(issue => issue.repo === repo)
            .map(issue => ({ number: issue.number, html_url: issueUrl(issue.number, repo) }));
        },
        listEventsForTimeline: async ({ repo, issue_number }) => {
          if (history === 'timeline') {
            throw new Error('REST unavailable');
          }
          return unassigned
            .filter(issue => issue.repo === repo && issue.number === issue_number)
            .map(({ by = 'maintainer', daysAgo = 0 }) => ({
              event: 'unassigned',
              actor: { login: by },
              assignee: { login: AUTHOR },
              created_at: new Date(Date.now() - daysAgo * MS_PER_DAY).toISOString(),
            }));
        },
        createComment: async ({ issue_number, body }) => {
          calls.comments.push({ issue_number, body });
          return { data: { html_url: `${issueUrl(issue_number)}#issuecomment-2` } };
        },
        addAssignees: async ({ assignees }) => {
          calls.assigned.push(...assignees);
        },
      },
      search: {
        issuesAndPullRequests: async ({ q }) => {
          if (q.includes('is:merged')) {
            calls.mergedQueries.push(q);
            if (merged === 'private') {
              throw Object.assign(new Error('Validation Failed'), { status: 422 });
            }
            if (merged === 'error') {
              throw Object.assign(new Error('Server Error'), { status: 500 });
            }
            return { data: { total_count: merged } };
          }
          calls.historyQueries.push(q);
          if (history === 'private') {
            throw Object.assign(new Error('Validation Failed'), { status: 422 });
          }
          if (history === 'error') {
            throw Object.assign(new Error('Server Error'), { status: 500 });
          }
          const issues = new Map(unassigned.map(i => [issueUrl(i.number, i.repo), i]));
          const found = [...issues].map(([html_url, { number, repo }]) => ({
            number,
            html_url,
            repository_url: `https://api.github.com/repos/${OWNER}/${repo}`,
          }));
          return Object.assign(found, { incomplete_results: history === 'incomplete' });
        },
      },
      pulls: {
        list: async ({ repo, state }) => {
          if (failPullRequests) {
            throw new Error('REST unavailable');
          }
          return pullRequests
            .filter(pr => pr.repo === repo)
            .filter(pr => state === 'all' || (pr.state || 'open') === state)
            .map(pr => ({
              number: pr.number,
              draft: Boolean(pr.draft),
              user: { login: AUTHOR },
              base: { repo: { name: pr.repo } },
            }));
        },
      },
    },
  };
}

async function comment(github, body, options) {
  const core = fakeCore();
  await contributorIssueComment({ github, context: fakeContext(body, options), core });
  assert.deepEqual(core.failures, []);
  return core;
}

const assign = (github, options) => comment(github, '/assign', options);

test('a contributor with no assigned issue is assigned', async () => {
  const github = fakeGithub();
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_SUCCESS(AUTHOR));
});

test('a contributor whose one issue has a pull request in review is assigned', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, closes: [issueUrl(7)] }],
  });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
  assert.match(core.outputs.support_dev_notifications_bot, /assign approved/);
});

test('a pull request in another community repo counts', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: OTHER_REPO }],
    pullRequests: [{ number: 70, repo: OTHER_REPO, closes: [issueUrl(7, OTHER_REPO)] }],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
  assert.deepEqual(github.calls.linkLookups, [{ owner: OWNER, repo: OTHER_REPO, number: 70 }]);
});

test('a draft pull request does not count', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, draft: true, closes: [issueUrl(7)] }],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /mark it ready for review/);
  assert.deepEqual(github.calls.linkLookups, []);
});

test('a draft alongside a pull request in review counts', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [
      { number: 70, repo: REPO, draft: true, closes: [issueUrl(7)] },
      { number: 71, repo: REPO, closes: [issueUrl(7)] },
    ],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
});

test('a contributor whose one issue has no pull request in review is declined', async () => {
  const github = fakeGithub({ assigned: [{ number: 7, repo: REPO }] });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  const { body } = github.calls.comments[0];
  assert.match(body, new RegExp(`${issueUrl(7)} doesn't have a pull request in review`));
  assert.match(body, /Closes #7/);
  assert.match(body, new RegExp(`dropping it starts a \\*\\*${ASSIGN_COOLDOWN_DAYS}-day cooldown`));
  assert.match(core.outputs.support_dev_notifications_bot, /assign rejected - no pull request/);
});

test('a closed pull request does not count', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, state: 'closed', closes: [issueUrl(7)] }],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /doesn't have a pull request in review/);
});

test('a pull request that mentions the issue without a closing keyword does not count', async () => {
  // GitHub records no closing reference for a bare mention.
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, closes: [] }],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
});

test('a pull request that closes a different issue does not count', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, closes: [issueUrl(8)] }],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
});

test('a contributor with two assigned issues is declined at the limit', async () => {
  const github = fakeGithub({
    assigned: [
      { number: 7, repo: REPO },
      { number: 8, repo: REPO },
    ],
    pullRequests: [{ number: 70, repo: REPO, closes: [issueUrl(7), issueUrl(8)] }],
  });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /reached the \*\*2-issue limit\*\*/);
  assert.match(core.outputs.support_dev_notifications_bot, /assign rejected - at limit/);
  assert.deepEqual(github.calls.linkLookups, []);
});

test('a dropped issue in cooldown still counts toward the limit', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, closes: [issueUrl(7)] }],
    unassigned: [{ number: 9, repo: REPO }],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /Recently dropped issues \(cooldown\)/);
});

test('a contributor with only a dropped issue in cooldown is assigned', async () => {
  const github = fakeGithub({ unassigned: [{ number: 9, repo: REPO }] });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
});

test('a failed pull request lookup declines and asks to try again', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    failPullRequests: true,
  });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED(AUTHOR));
  assert.match(core.outputs.support_dev_notifications_bot, /pull request check failed/);
  assert.ok(core.warnings.length > 0);
});

test('a failed linked issue lookup declines and asks to try again', async () => {
  const github = fakeGithub({
    assigned: [{ number: 7, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, closes: [issueUrl(7)] }],
    failLinks: true,
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED(AUTHOR));
});

test('a failed assigned issue lookup declines and asks to try again', async () => {
  const github = fakeGithub({ failIssues: true });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED(AUTHOR));
  assert.match(core.outputs.support_dev_notifications_bot, /assignment check failed/);
});

test('someone assigned while the checks ran keeps the issue', async () => {
  const github = fakeGithub({ assigneesNow: ['someone-else'] });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ALREADY_ASSIGNED(AUTHOR));
  assert.match(core.outputs.support_dev_notifications_bot, /already assigned/);
});

test('a failed assignee lookup declines and asks to try again', async () => {
  const github = fakeGithub({ failAssignees: true });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED(AUTHOR));
  assert.match(core.outputs.support_dev_notifications_bot, /assignee check failed/);
});

for (const [name, options, body] of [
  [
    'at the limit',
    {
      assigned: [
        { number: 7, repo: REPO },
        { number: 8, repo: REPO },
      ],
    },
  ],
  ['without a pull request in review', { assigned: [{ number: 7, repo: REPO }] }],
  ['while blocked', { unassigned: [{ number: 9, repo: REPO, by: LE_BOT_USERNAME }] }],
  ['below the merge threshold', { labels: HELP_WANTED_ONLY }],
  ['with hidden activity', { history: 'private' }],
  ['asking below the merge threshold', { labels: HELP_WANTED_ONLY }, 'Can I work on this?'],
]) {
  test(`the reply ${name} addresses the commenter`, async () => {
    const github = fakeGithub(options);
    await comment(github, body || '/assign');

    assert.ok(github.calls.comments[0].body.includes(`Hi @${AUTHOR}! 👋`));
  });
}

test('two people asking within the hour each get a reply', async () => {
  const github = fakeGithub();
  await comment(github, 'Can I work on this?');
  await comment(github, 'Can I work on this?', { author: 'someone-else' });
  await comment(github, 'Can I work on this?');

  assert.deepEqual(
    github.calls.comments.map(({ body }) => body),
    [
      BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE(AUTHOR),
      BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE('someone-else'),
    ],
  );
});

// Self-assignment on help wanted issues

test('a good first issue is self-assigned without looking up merged pull requests', async () => {
  const github = fakeGithub({ labels: BOTH_LABELS, merged: 0 });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
  assert.deepEqual(github.calls.mergedQueries, []);
});

test('a help wanted issue is self-assigned at the merge threshold', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: MIN_MERGED_PULL_REQUESTS });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
  assert.deepEqual(github.calls.mergedQueries, [
    `org:${OWNER} is:public is:pr is:merged author:${AUTHOR}`,
  ]);
});

for (const merged of [0, 2]) {
  test(`a help wanted issue declines at ${merged} merged pull requests, naming the count`, async () => {
    const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged });
    const core = await assign(github);

    assert.deepEqual(github.calls.assigned, []);
    const { body } = github.calls.comments[0];
    assert.match(body, new RegExp(`\\*\\*${MIN_MERGED_PULL_REQUESTS} merged pull requests\\*\\*`));
    assert.match(body, new RegExp(`we can see \\*\\*${merged}\\*\\*`));
    assert.match(body, /good first issues/);
    assert.match(core.outputs.support_dev_notifications_bot, /below merge threshold/);
  });
}

test('an unreadable merge count asks to try again', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: 'private' });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED(AUTHOR));
  assert.match(core.outputs.support_dev_notifications_bot, /merge count check failed/);
});

test('a failed merge count lookup asks to try again', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: 'error' });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED(AUTHOR));
  assert.match(core.outputs.support_dev_notifications_bot, /merge count check failed/);
});

test('already assigned wins over the merge threshold', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: 0 });
  await assign(github, { assignees: ['someone-else'] });

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ALREADY_ASSIGNED(AUTHOR));
  assert.deepEqual(github.calls.mergedQueries, []);
});

test('the issue limit still applies above the merge threshold', async () => {
  const github = fakeGithub({
    labels: HELP_WANTED_ONLY,
    merged: MIN_MERGED_PULL_REQUESTS,
    assigned: [
      { number: 7, repo: REPO },
      { number: 8, repo: REPO },
    ],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /reached the \*\*2-issue limit\*\*/);
});

test('an issue with neither label is not open', async () => {
  const github = fakeGithub({ labels: [], merged: MIN_MERGED_PULL_REQUESTS });
  await assign(github);

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ISSUE_NOT_OPEN(AUTHOR));
  assert.deepEqual(github.calls.mergedQueries, []);
});

// Asking in words to work on a help wanted issue

const ASK = 'Can I work on this?';

test('asking on a help wanted issue at the threshold points to /assign', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: MIN_MERGED_PULL_REQUESTS });
  const core = await comment(github, ASK);

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE(AUTHOR));
  assert.ok(core.outputs.support_dev_message);
});

test('asking on a help wanted issue below the threshold names the count', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: 1 });
  const core = await comment(github, ASK);

  const { body } = github.calls.comments[0];
  assert.match(body, /maintainer will follow up/);
  assert.match(body, /we can see \*\*1\*\*/);
  assert.ok(core.outputs.support_dev_message);
});

for (const merged of ['private', 'error']) {
  test(`asking on a help wanted issue with a ${merged} merge count quotes no count`, async () => {
    const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged });
    await comment(github, ASK);

    const { body } = github.calls.comments[0];
    assert.match(body, /maintainer will follow up/);
    assert.doesNotMatch(body, /we can see/);
  });
}

test('asking on a good first issue still points to /assign without a lookup', async () => {
  const github = fakeGithub({ labels: BOTH_LABELS });
  await comment(github, ASK);

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE(AUTHOR));
  assert.deepEqual(github.calls.mergedQueries, []);
});

const sweptFrom = (number, repo, daysAgo = 0) => ({ number, repo, daysAgo, by: LE_BOT_USERNAME });

test('a sweep removal blocks /assign on another issue, naming the issue and days left', async () => {
  const github = fakeGithub({ unassigned: [sweptFrom(9, OTHER_REPO, 2)] });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  const [{ body }] = github.calls.comments;
  assert.ok(body.includes(issueUrl(9, OTHER_REPO)));
  assert.match(body, /for 5 more days\./);
  assert.doesNotMatch(body, /\/assign|maintainer/);
  assert.match(core.outputs.support_dev_notifications_bot, /rejected - removed for inactivity/);
});

test('the last day of the block is singular', async () => {
  const github = fakeGithub({ unassigned: [sweptFrom(9, REPO, 6.5)] });
  await assign(github);

  assert.match(github.calls.comments[0].body, /for 1 more day\./);
});

test('the latest sweep removal sets the days left', async () => {
  const github = fakeGithub({
    unassigned: [sweptFrom(9, REPO, 6), sweptFrom(10, OTHER_REPO, 1)],
  });
  await assign(github);

  const [{ body }] = github.calls.comments;
  assert.ok(body.includes(issueUrl(10, OTHER_REPO)));
  assert.match(body, /for 6 more days\./);
});

test('a cooldown that ends while the history is read still says 1 day', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const github = fakeGithub({ unassigned: [sweptFrom(9, REPO, ASSIGN_COOLDOWN_DAYS)] });
  const { listEventsForTimeline } = github.rest.issues;
  github.rest.issues.listEventsForTimeline = async params => {
    const events = await listEventsForTimeline(params);
    t.mock.timers.tick(1000);
    return events;
  };
  await assign(github);

  assert.match(github.calls.comments[0].body, /for 1 more day\./);
});

test('the history of all community repos takes one search', async () => {
  const github = fakeGithub();
  await assign(github);

  assert.equal(github.calls.historyQueries.length, 1);
});

test('a removal outside the community repos does not block', async () => {
  const github = fakeGithub({ unassigned: [sweptFrom(9, 'not-a-community-repo')] });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
});

test('the block lifts once the cooldown ends', async () => {
  const github = fakeGithub({ unassigned: [sweptFrom(9, REPO, ASSIGN_COOLDOWN_DAYS + 1)] });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
});

test('the block wins over the merge threshold', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, unassigned: [sweptFrom(9, REPO)] });
  await assign(github);

  assert.match(github.calls.comments[0].body, /for inactivity/);
});

test('the block wins over the issue limit', async () => {
  const github = fakeGithub({
    assigned: [
      { number: 7, repo: REPO },
      { number: 8, repo: REPO },
    ],
    unassigned: [sweptFrom(9, REPO)],
  });
  await assign(github);

  assert.match(github.calls.comments[0].body, /for inactivity/);
});

test('a hand assignment to the same issue does not end the block', async () => {
  const github = fakeGithub({
    assigned: [{ number: 9, repo: REPO }],
    pullRequests: [{ number: 70, repo: REPO, closes: [issueUrl(9)] }],
    unassigned: [sweptFrom(9, REPO, 2)],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /for inactivity/);
});

test('a later removal by a maintainer does not hide the sweep removal', async () => {
  const github = fakeGithub({
    unassigned: [sweptFrom(9, REPO, 3), { number: 9, repo: REPO, daysAgo: 1 }],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /for 4 more days\./);
});

test('an issue dropped twice counts once toward the limit', async () => {
  const github = fakeGithub({
    unassigned: [
      { number: 9, repo: REPO, daysAgo: 3 },
      { number: 9, repo: REPO, daysAgo: 1 },
    ],
  });
  await assign(github);

  assert.deepEqual(github.calls.assigned, [AUTHOR]);
});

for (const history of ['error', 'timeline', 'incomplete']) {
  test(`an unassignment history lookup failing with ${history} asks to try again`, async () => {
    const github = fakeGithub({ unassigned: [{ number: 9, repo: REPO }], history });
    await assign(github);

    assert.deepEqual(github.calls.assigned, []);
    assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED(AUTHOR));
  });
}

test('a private account is asked to make its profile public', async () => {
  const github = fakeGithub({ history: 'private' });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[0].body, /profile/);
  assert.match(core.outputs.support_dev_notifications_bot, /rejected - history not visible/);
  assert.equal(core.outputs.support_dev_message, undefined);
});

test('a private account that tries again is handed to #support-dev', async () => {
  const github = fakeGithub({ history: 'private' });
  await assign(github);
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.match(github.calls.comments[1].body, /a maintainer will have a look/);
  assert.ok(core.outputs.support_dev_message.includes(AUTHOR));
  assert.ok(core.outputs.support_dev_message.includes(issueUrl(50)));
});

test('another private account on the same issue gets its own first reply', async () => {
  const github = fakeGithub({ history: 'private' });
  await assign(github);
  const core = await assign(github, { author: 'someone-else' });

  assert.match(github.calls.comments[1].body, /make your profile public/);
  assert.equal(core.outputs.support_dev_message, undefined);
});

test('a private account whose activity becomes visible is assigned', async () => {
  const github = fakeGithub({ history: 'private' });
  await assign(github);
  const visible = fakeGithub();
  visible.calls.comments.push(...github.calls.comments);
  await assign(visible);

  assert.deepEqual(visible.calls.assigned, [AUTHOR]);
});

for (const [name, labels] of [
  ['good first', BOTH_LABELS],
  ['help wanted', HELP_WANTED_ONLY],
]) {
  test(`asking on a ${name} issue while blocked gets the block reply`, async () => {
    const github = fakeGithub({
      labels,
      merged: MIN_MERGED_PULL_REQUESTS,
      unassigned: [sweptFrom(9, REPO, 2)],
    });
    await comment(github, 'Can I work on this?');

    assert.match(github.calls.comments[0].body, /for 5 more days\./);
    assert.doesNotMatch(github.calls.comments[0].body, /\/assign/);
  });
}

test('asking still points to /assign when the history cannot be read', async () => {
  const github = fakeGithub({ history: 'error' });
  await comment(github, 'Can I work on this?');

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE(AUTHOR));
});
