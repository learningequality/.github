const test = require('node:test');
const assert = require('node:assert/strict');

const contributorIssueComment = require('./contributor-issue-comment');
const constants = require('./constants');
const {
  ISSUE_LABEL_HELP_WANTED,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ASSIGN_COOLDOWN_DAYS,
  MIN_MERGED_PULL_REQUESTS,
  BOT_MESSAGE_ASSIGN_SUCCESS,
  BOT_MESSAGE_ASSIGN_CHECK_FAILED,
  BOT_MESSAGE_ASSIGN_MERGE_COUNT_UNKNOWN,
  BOT_MESSAGE_ALREADY_ASSIGNED,
  BOT_MESSAGE_ISSUE_NOT_OPEN,
  BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE,
  COMMUNITY_REPOS,
} = require('./constants');

const AUTHOR = 'outsider';
const OWNER = 'learningequality';
const REPO = COMMUNITY_REPOS[0];
const OTHER_REPO = COMMUNITY_REPOS[1];

const issueUrl = (number, repo = REPO) => `https://github.com/${OWNER}/${repo}/issues/${number}`;

const BOTH_LABELS = [ISSUE_LABEL_HELP_WANTED, ISSUE_LABEL_GOOD_FIRST_ISSUE];
const HELP_WANTED_ONLY = [ISSUE_LABEL_HELP_WANTED];

function fakeContext(body = '/assign', { assignees = [] } = {}) {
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
      comment: { id: 1, body, user: { login: AUTHOR } },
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
 * unassigned: issues the author dropped inside the cooldown, as { number, repo }.
 * failIssues / failPullRequests / failLinks: make those lookups raise.
 * labels: the labels on the issue being commented on.
 * merged: the author's merged pull request count, or 'private' for a 422, or 'error' for a 500.
 */
function fakeGithub({
  labels = BOTH_LABELS,
  merged = 0,
  assigned = [],
  pullRequests = [],
  unassigned = [],
  failIssues = false,
  failPullRequests = false,
  failLinks = false,
} = {}) {
  const calls = { comments: [], assigned: [], linkLookups: [], mergedQueries: [] };
  return {
    calls,
    paginate: async (fn, params) => fn(params),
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
        listComments: async () => ({ data: [] }),
        listForRepo: async ({ repo }) => {
          if (failIssues) {
            throw new Error('REST unavailable');
          }
          return assigned
            .filter(issue => issue.repo === repo)
            .map(issue => ({ number: issue.number, html_url: issueUrl(issue.number, repo) }));
        },
        listEventsForTimeline: async ({ repo, issue_number }) =>
          unassigned
            .filter(issue => issue.repo === repo && issue.number === issue_number)
            .map(() => ({
              event: 'unassigned',
              assignee: { login: AUTHOR },
              created_at: new Date().toISOString(),
            })),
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
          return unassigned
            .filter(issue => q.includes(`repo:${OWNER}/${issue.repo} `))
            .map(issue => ({ number: issue.number, html_url: issueUrl(issue.number, issue.repo) }));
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
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_SUCCESS);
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
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED);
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
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED);
});

test('a failed assigned issue lookup declines and asks to try again', async () => {
  const github = fakeGithub({ failIssues: true });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED);
  assert.match(core.outputs.support_dev_notifications_bot, /assignment check failed/);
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
  assert.deepEqual(github.calls.mergedQueries, [`org:${OWNER} is:pr is:merged author:${AUTHOR}`]);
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

test('a help wanted issue declines with no count when activity is private', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: 'private' });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_MERGE_COUNT_UNKNOWN);
  assert.doesNotMatch(BOT_MESSAGE_ASSIGN_MERGE_COUNT_UNKNOWN, /we can see/);
  assert.match(BOT_MESSAGE_ASSIGN_MERGE_COUNT_UNKNOWN, /maintainer/);
  assert.match(core.outputs.support_dev_notifications_bot, /merge count unknown/);
});

test('a failed merge count lookup asks to try again', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: 'error' });
  const core = await assign(github);

  assert.deepEqual(github.calls.assigned, []);
  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ASSIGN_CHECK_FAILED);
  assert.match(core.outputs.support_dev_notifications_bot, /merge count check failed/);
});

test('already assigned wins over the merge threshold', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: 0 });
  await assign(github, { assignees: ['someone-else'] });

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ALREADY_ASSIGNED);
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

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_ISSUE_NOT_OPEN);
  assert.deepEqual(github.calls.mergedQueries, []);
});

test('the not good first issue decline is gone', () => {
  assert.equal(constants.BOT_MESSAGE_ASSIGN_NOT_GOOD_FIRST_ISSUE, undefined);
});

// Asking in words to work on a help wanted issue

const ASK = 'Can I work on this?';

test('asking on a help wanted issue at the threshold points to /assign', async () => {
  const github = fakeGithub({ labels: HELP_WANTED_ONLY, merged: MIN_MERGED_PULL_REQUESTS });
  const core = await comment(github, ASK);

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE);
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

  assert.equal(github.calls.comments[0].body, BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE);
  assert.deepEqual(github.calls.mergedQueries, []);
});
