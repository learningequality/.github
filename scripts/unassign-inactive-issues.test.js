const test = require('node:test');
const assert = require('node:assert/strict');

const sweep = require('./unassign-inactive-issues');
const {
  BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED,
  BOT_MESSAGE_UNASSIGNED,
  INACTIVITY_DAYS,
  RTIBBLESBOT_USERNAME,
} = require('./constants');

const OWNER = 'learningequality';
const REPO = 'kolibri';
const ISSUE = 10;
const ISSUE_URL = `https://github.com/${OWNER}/${REPO}/issues/${ISSUE}`;
const ASSIGNEE = 'contributor';
const MAINTAINER = 'maintainer';
const LONG_AGO = INACTIVITY_DAYS * 3;
const OVERDUE = INACTIVITY_DAYS + 1;
const RECENT = INACTIVITY_DAYS - 1;

const daysAgo = days => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const commit = (oid, days, login = ASSIGNEE) => ({
  commit: { oid, committedDate: daysAgo(days), author: { user: login && { login } } },
});

// inline: new inline comments. replies: replies in existing threads.
const review = (
  login,
  oid,
  days,
  { state = 'COMMENTED', body = '', inline = 0, replies = 0 } = {},
) => ({
  author: { login },
  state,
  body,
  submittedAt: daysAgo(days),
  commit: oid && { oid },
  comments: {
    nodes: [...Array(inline).fill({ replyTo: null }), ...Array(replies).fill({ replyTo: {} })],
  },
});

// A thread rtibblesbot opened in a review of the given commit, the given days ago
const finding = (oid, days, { label = 'nitpick', resolvedBy = null } = {}) => ({
  isResolved: Boolean(resolvedBy),
  resolvedBy: resolvedBy && { login: resolvedBy },
  comments: {
    nodes: [
      {
        author: { login: RTIBBLESBOT_USERNAME },
        body: `**${label}:** something`,
        originalCommit: { oid },
        // Just before the review made for the same day, which reads the clock separately
        pullRequestReview: { submittedAt: daysAgo(days + 0.001) },
      },
    ],
  },
});

const pullRequest = ({
  number = 20,
  author = ASSIGNEE,
  state = 'OPEN',
  isDraft = false,
  created = LONG_AGO,
  closed = null,
  commits = [commit('a', LONG_AGO)],
  reviews = [],
  threads = [],
  draftedOrReopened = null,
} = {}) => ({
  number,
  url: `https://github.com/${OWNER}/${REPO}/pull/${number}`,
  state,
  isDraft,
  createdAt: daysAgo(created),
  closedAt: closed === null ? null : daysAgo(closed),
  author: { login: author },
  repository: { name: REPO, owner: { login: OWNER } },
  commits: { nodes: commits },
  reviews: { nodes: reviews },
  reviewThreads: { nodes: threads },
  timelineItems: {
    nodes: draftedOrReopened === null ? [] : [{ createdAt: daysAgo(draftedOrReopened) }],
  },
});

const httpError = status => Object.assign(new Error(`HTTP ${status}`), { status });

/**
 * assigned: days since each login was assigned, or a list of them. members: organization members.
 * failing: what to fail, of 'activity', 'pagination', 'membership', 'team' and 'close'.
 */
function fakeGithub({
  assigned = { [ASSIGNEE]: LONG_AGO },
  pullRequests = [],
  members = [MAINTAINER],
  failing = null,
  issueNumbers = [ISSUE],
} = {}) {
  const calls = { unassigned: [], comments: [], closed: [], teamLookups: 0 };
  const issues = issueNumbers.map(number => ({
    number,
    html_url: `https://github.com/${OWNER}/${REPO}/issues/${number}`,
    // Other people's comments keep the issue itself active
    updated_at: daysAgo(0),
    assignees: Object.keys(assigned).map(login => ({ login })),
  }));
  return {
    calls,
    paginate: async (fn, params) => (await fn(params)).data,
    graphql: async (query, variables) => {
      if (failing === 'activity') throw httpError(502);
      if (query.includes('issue(number')) {
        return {
          repository: {
            issue: {
              timelineItems: {
                nodes: Object.entries(assigned).flatMap(([login, days]) =>
                  [].concat(days).map(day => ({ createdAt: daysAgo(day), assignee: { login } })),
                ),
              },
              closedByPullRequestsReferences: {
                pageInfo: { hasNextPage: failing === 'pagination' },
                nodes: pullRequests,
              },
            },
          },
        };
      }
      return { repository: { pullRequest: pullRequests.find(p => p.number === variables.number) } };
    },
    rest: {
      repos: { get: async () => ({ data: { owner: { login: OWNER } } }) },
      orgs: {
        getMembershipForUser: async ({ username }) => {
          if (failing === 'membership') throw httpError(500);
          if (!members.includes(username)) throw httpError(404);
          return { data: { state: 'active' } };
        },
      },
      teams: {
        getMembershipForUserInOrg: async ({ username }) => {
          calls.teamLookups++;
          if (failing === 'team') throw httpError(500);
          if (username !== MAINTAINER) throw httpError(404);
          return { data: { state: 'active' } };
        },
      },
      issues: {
        listForRepo: async ({ labels }) => ({ data: labels ? [] : issues }),
        removeAssignees: async ({ assignees }) => calls.unassigned.push(...assignees),
        createComment: async ({ issue_number, body }) => {
          calls.comments.push({ number: issue_number, body });
          return { data: { html_url: 'https://github.com/comment' } };
        },
      },
      pulls: {
        update: async ({ pull_number, state }) => {
          if (failing === 'close') throw httpError(403);
          calls.closed.push({ number: pull_number, state });
          const closing = pullRequests.find(p => p.number === pull_number);
          Object.assign(closing, { state: 'CLOSED', closedAt: daysAgo(0) });
        },
      },
    },
  };
}

async function run(github) {
  const core = {
    outputs: {},
    warnings: [],
    failed: [],
    info() {},
    warning: message => core.warnings.push(message),
    setOutput: (name, value) => (core.outputs[name] = value),
    setFailed: message => core.failed.push(message),
  };
  const context = {
    repo: { owner: OWNER, repo: REPO },
    payload: { repository: { full_name: `${OWNER}/${REPO}` } },
  };
  await sweep({ github, context, core });
  return core;
}

const CHANGES = { state: 'CHANGES_REQUESTED', body: 'Please fix' };

const SUMMARY_FINDING = { body: 'CI passing.\n\n- **suggestion:** rename X' };

// Each case: [what it shows, the fake's options]
const REMOVED = [
  ['no pull request since the assignment', {}],
  [
    'a pull request closed long ago',
    { pullRequests: [pullRequest({ state: 'CLOSED', closed: OVERDUE })] },
  ],
  [
    "only another author's pull request",
    { pullRequests: [pullRequest({ author: 'someone-else' })] },
  ],
  ['a draft with no recent commit', { pullRequests: [pullRequest({ isDraft: true })] }],
  [
    "a draft with only a maintainer's recent commit",
    {
      pullRequests: [
        pullRequest({
          isDraft: true,
          commits: [commit('a', LONG_AGO), commit('b', 1, MAINTAINER)],
        }),
      ],
    },
  ],
  [
    'changes requested and no commit since',
    { pullRequests: [pullRequest({ reviews: [review(MAINTAINER, 'a', OVERDUE, CHANGES)] })] },
  ],
  [
    'changes requested and only an automated commit since',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE, 'pre-commit-ci[bot]')],
          reviews: [review(MAINTAINER, 'a', OVERDUE + 2, CHANGES)],
        }),
      ],
    },
  ],
  [
    'an approval with inline comments and no commit since',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(MAINTAINER, 'a', OVERDUE, { state: 'APPROVED', inline: 1 })],
        }),
      ],
    },
  ],
  [
    'a later reminder review, counting from the first feedback',
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(MAINTAINER, 'a', OVERDUE, CHANGES),
            review(MAINTAINER, 'a', 1, { body: 'Any update?' }),
          ],
        }),
      ],
    },
  ],
  [
    "a maintainer's feedback given only in the review summary",
    {
      pullRequests: [
        pullRequest({ reviews: [review(MAINTAINER, 'a', OVERDUE, { body: 'Please rename X' })] }),
      ],
    },
  ],
  [
    'a finding rtibblesbot gave only in the review summary',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, SUMMARY_FINDING)],
        }),
      ],
    },
  ],
  [
    'a finding in the summary that starts with its location',
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, {
              body: 'CI passing.\n\n- **channel.py:62** — **nitpick (open):** rename X',
            }),
          ],
        }),
      ],
    },
  ],
  [
    'changes rtibblesbot requested, then its reply in a thread',
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, CHANGES),
            review(RTIBBLESBOT_USERNAME, 'a', RECENT, { replies: 1 }),
          ],
        }),
      ],
    },
  ],
  [
    'a nitpick rtibblesbot left open',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { inline: 1 })],
          threads: [finding('a', OVERDUE)],
        }),
      ],
    },
  ],
  [
    'an approval from rtibblesbot that left a nitpick open',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { state: 'APPROVED', inline: 1 })],
          threads: [finding('a', OVERDUE)],
        }),
      ],
    },
  ],
  [
    'a finding the assignee resolved without a commit',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { inline: 1 })],
          threads: [finding('a', OVERDUE, { resolvedBy: ASSIGNEE })],
        }),
      ],
    },
  ],
  [
    'a finding still open in the review after the commit',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE + 2)],
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', LONG_AGO - 1, { inline: 1 }),
            review(RTIBBLESBOT_USERNAME, 'b', OVERDUE),
          ],
          threads: [finding('a', LONG_AGO - 1)],
        }),
      ],
    },
  ],
  [
    'two pull requests, both with unanswered feedback',
    {
      pullRequests: [20, 21].map(number =>
        pullRequest({ number, reviews: [review(MAINTAINER, 'a', OVERDUE, CHANGES)] }),
      ),
    },
  ],
  [
    "a maintainer's feedback, then a clean rtibblesbot review",
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(MAINTAINER, 'a', OVERDUE + 2, CHANGES),
            review(RTIBBLESBOT_USERNAME, 'a', OVERDUE),
          ],
        }),
      ],
    },
  ],
];

const KEPT = [
  ['a new assignment after an old one', { assigned: { [ASSIGNEE]: [LONG_AGO, RECENT] } }],
  [
    'a finding left open again in a recent review, after a commit',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE + 2)],
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', LONG_AGO - 1, { inline: 1 }),
            review(RTIBBLESBOT_USERNAME, 'b', RECENT, { body: '1 still open' }),
          ],
          threads: [finding('a', LONG_AGO - 1)],
        }),
      ],
    },
  ],
  [
    'two pull requests with unanswered feedback, one of it recent',
    {
      pullRequests: [
        pullRequest({ number: 20, reviews: [review(MAINTAINER, 'a', OVERDUE, CHANGES)] }),
        pullRequest({ number: 21, reviews: [review(MAINTAINER, 'a', RECENT, CHANGES)] }),
      ],
    },
  ],
  [
    "a maintainer's dismissed review",
    {
      pullRequests: [
        pullRequest({
          reviews: [review(MAINTAINER, 'a', OVERDUE, { state: 'DISMISSED', body: 'Please fix' })],
        }),
      ],
    },
  ],
  [
    'a finding in the summary of rtibblesbot, answered by a commit',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE)],
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE + 2, SUMMARY_FINDING)],
        }),
      ],
    },
  ],
  ...['**Blocking:** none.', 'Threads tagged `**suggestion:**` now count.'].map(body => [
    `a summary of rtibblesbot that only names a severity: ${body}`,
    {
      pullRequests: [
        pullRequest({ reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { body })] }),
      ],
    },
  ]),
  [
    'only praise in the summary of rtibblesbot',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { body: '- **praise:** tidy' })],
        }),
      ],
    },
  ],
  ['a recent assignment', { assigned: { [ASSIGNEE]: RECENT } }],
  [
    'a recent assignment, on a pull request with old feedback',
    {
      assigned: { [ASSIGNEE]: RECENT },
      pullRequests: [pullRequest({ reviews: [review(MAINTAINER, 'a', OVERDUE, CHANGES)] })],
    },
  ],
  [
    'a pull request closed recently',
    { pullRequests: [pullRequest({ state: 'MERGED', closed: RECENT })] },
  ],
  ['a pull request with no review, however old', { pullRequests: [pullRequest()] }],
  [
    'recent feedback',
    { pullRequests: [pullRequest({ reviews: [review(MAINTAINER, 'a', RECENT, CHANGES)] })] },
  ],
  [
    'a commit after the feedback, however long ago',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE)],
          reviews: [review(MAINTAINER, 'a', OVERDUE + 2, CHANGES)],
        }),
      ],
    },
  ],
  [
    'a commit GitHub cannot match to an account after the feedback',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE, null)],
          reviews: [review(MAINTAINER, 'a', OVERDUE + 2, CHANGES)],
        }),
      ],
    },
  ],
  [
    "a commit from the assignee's second account after the feedback",
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE, 'second-account')],
          reviews: [review(MAINTAINER, 'a', OVERDUE + 2, CHANGES)],
        }),
      ],
    },
  ],
  [
    'a force push that replaced the reviewed commit',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('b', OVERDUE)],
          reviews: [review(MAINTAINER, 'a', OVERDUE + 2, CHANGES)],
        }),
      ],
    },
  ],
  [
    'a clean approval, after changes were requested',
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(MAINTAINER, 'a', OVERDUE + 2, CHANGES),
            review(MAINTAINER, 'a', OVERDUE, { state: 'APPROVED', body: 'LGTM!' }),
          ],
        }),
      ],
    },
  ],
  [
    "a clean approval, over rtibblesbot's open finding",
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', OVERDUE + 2, { inline: 1 }),
            review(MAINTAINER, 'a', OVERDUE, { state: 'APPROVED' }),
          ],
          threads: [finding('a', OVERDUE + 2)],
        }),
      ],
    },
  ],
  [
    'a reply from a maintainer in an existing thread',
    {
      pullRequests: [pullRequest({ reviews: [review(MAINTAINER, 'a', OVERDUE, { replies: 1 })] })],
    },
  ],
  [
    "another contributor's review",
    { pullRequests: [pullRequest({ reviews: [review('someone-else', 'a', OVERDUE, CHANGES)] })] },
  ],
  [
    'an rtibblesbot review with no open finding',
    { pullRequests: [pullRequest({ reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE)] })] },
  ],
  [
    'an rtibblesbot review with only praise',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { inline: 1 })],
          threads: [finding('a', OVERDUE, { label: 'praise' })],
        }),
      ],
    },
  ],
  [
    'a finding rtibblesbot resolved without a commit',
    {
      pullRequests: [
        pullRequest({
          reviews: [review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { inline: 1 })],
          threads: [finding('a', OVERDUE, { resolvedBy: RTIBBLESBOT_USERNAME })],
        }),
      ],
    },
  ],
  [
    'changes rtibblesbot requested, then its clean review of the same commit',
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', OVERDUE + 2, CHANGES),
            review(RTIBBLESBOT_USERNAME, 'a', OVERDUE, { body: 'No findings.' }),
          ],
        }),
      ],
    },
  ],
  [
    'a finding the assignee fixed and resolved, then a clean review',
    {
      pullRequests: [
        pullRequest({
          commits: [commit('a', LONG_AGO), commit('b', OVERDUE + 2)],
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', LONG_AGO - 1, { inline: 1 }),
            review(RTIBBLESBOT_USERNAME, 'b', OVERDUE),
          ],
          threads: [finding('a', LONG_AGO - 1, { resolvedBy: ASSIGNEE })],
        }),
      ],
    },
  ],
  [
    'a finding raised recently, after an old clean review of the same commit',
    {
      pullRequests: [
        pullRequest({
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', OVERDUE),
            review(RTIBBLESBOT_USERNAME, 'a', RECENT, { inline: 1 }),
          ],
          threads: [finding('a', RECENT)],
        }),
      ],
    },
  ],
  [
    'a draft with a recent commit',
    { pullRequests: [pullRequest({ isDraft: true, commits: [commit('a', RECENT)] })] },
  ],
  [
    'a draft opened recently with old commits',
    { pullRequests: [pullRequest({ isDraft: true, created: RECENT })] },
  ],
  [
    'a pull request turned back into a draft recently',
    { pullRequests: [pullRequest({ isDraft: true, draftedOrReopened: RECENT })] },
  ],
  [
    'one of two pull requests waiting on review',
    {
      pullRequests: [
        pullRequest({ number: 20, reviews: [review(MAINTAINER, 'a', OVERDUE, CHANGES)] }),
        pullRequest({ number: 21 }),
      ],
    },
  ],
  ['an organization member', { assigned: { [MAINTAINER]: LONG_AGO } }],
  ['activity that cannot be read', { failing: 'activity' }],
  ['too many linked pull requests to read', { failing: 'pagination' }],
  ['a membership that cannot be read', { failing: 'membership' }],
  [
    'a reviewer whose team cannot be read',
    {
      failing: 'team',
      pullRequests: [pullRequest({ reviews: [review(MAINTAINER, 'a', OVERDUE, CHANGES)] })],
    },
  ],
];

for (const [name, options] of REMOVED) {
  test(`unassigns: ${name}`, async () => {
    const github = fakeGithub(options);
    const core = await run(github);

    assert.deepEqual(github.calls.unassigned, [ASSIGNEE]);
    assert.deepEqual(core.failed, []);
  });
}

for (const [name, options] of KEPT) {
  test(`keeps: ${name}`, async () => {
    const github = fakeGithub(options);
    const core = await run(github);

    assert.deepEqual(github.calls, { ...github.calls, unassigned: [], comments: [], closed: [] });
    assert.equal(core.outputs.unassignments, '');
    assert.equal(core.warnings.length, options.failing ? 1 : 0);
    assert.deepEqual(core.failed, []);
  });
}

test('a lookup that fails is reported', async () => {
  const core = await run(fakeGithub({ failing: 'activity' }));

  assert.match(core.warnings.join(), /contributor.*#10/);
});

test('unassigns only the inactive one of two assignees', async () => {
  const github = fakeGithub({ assigned: { [ASSIGNEE]: LONG_AGO, newcomer: RECENT } });
  await run(github);

  assert.deepEqual(github.calls.unassigned, [ASSIGNEE]);
  assert.deepEqual(github.calls.comments, [
    { number: ISSUE, body: BOT_MESSAGE_UNASSIGNED([ASSIGNEE]) },
  ]);
});

test("a removal closes only the assignee's open linked pull requests", async () => {
  const github = fakeGithub({
    pullRequests: [
      pullRequest({ number: 20, isDraft: true }),
      pullRequest({ number: 21, state: 'MERGED', closed: OVERDUE }),
      pullRequest({ number: 22, author: 'someone-else' }),
    ],
  });
  const core = await run(github);

  assert.deepEqual(github.calls.closed, [{ number: 20, state: 'closed' }]);
  assert.deepEqual(
    github.calls.comments.find(c => c.number === 20)?.body,
    BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED(ASSIGNEE, ISSUE_URL),
  );
  assert.match(core.outputs.unassignments, /@contributor from <.*kolibri#10>/);
  assert.match(core.outputs.unassignments, /closed <.*pull\/20\|kolibri#20>/);
});

test('a pull request that fails to close does not stop the sweep', async () => {
  const github = fakeGithub({
    failing: 'close',
    pullRequests: [pullRequest({ isDraft: true })],
  });
  const core = await run(github);

  assert.deepEqual(github.calls.unassigned, [ASSIGNEE]);
  assert.deepEqual(
    github.calls.comments.map(c => c.number),
    [ISSUE],
  );
  assert.match(core.outputs.unassignments, /@contributor/);
  assert.doesNotMatch(core.outputs.unassignments, /closed/);
  assert.equal(core.warnings.length, 1);
  assert.deepEqual(core.failed, []);
});

test('unassigns from both issues that one pull request is linked to, and closes it once', async () => {
  const github = fakeGithub({
    issueNumbers: [ISSUE, 11],
    pullRequests: [pullRequest({ isDraft: true })],
  });
  await run(github);

  assert.deepEqual(github.calls.unassigned, [ASSIGNEE, ASSIGNEE]);
  assert.deepEqual(github.calls.closed, [{ number: 20, state: 'closed' }]);
  assert.deepEqual(
    github.calls.comments.map(c => c.number),
    [20, ISSUE, 11],
  );
});
