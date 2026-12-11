const test = require('node:test');
const assert = require('node:assert/strict');

const contributorIssueComment = require('./contributor-issue-comment');
const {
  ISSUE_LABEL_HELP_WANTED,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ASSIGN_COOLDOWN_DAYS,
  BOT_MESSAGE_ASSIGN_SUCCESS,
  BOT_MESSAGE_ASSIGN_CHECK_FAILED,
  COMMUNITY_REPOS,
} = require('./constants');

const AUTHOR = 'outsider';
const OWNER = 'learningequality';
const REPO = COMMUNITY_REPOS[0];
const OTHER_REPO = COMMUNITY_REPOS[1];

const issueUrl = (number, repo = REPO) => `https://github.com/${OWNER}/${repo}/issues/${number}`;

function fakeContext(body = '/assign') {
  return {
    repo: { owner: OWNER, repo: REPO },
    payload: {
      issue: {
        number: 50,
        html_url: issueUrl(50),
        title: 'An issue',
        user: { login: 'maintainer' },
        assignees: [],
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
 */
function fakeGithub({
  assigned = [],
  pullRequests = [],
  unassigned = [],
  failIssues = false,
  failPullRequests = false,
  failLinks = false,
} = {}) {
  const calls = { comments: [], assigned: [], linkLookups: [] };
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
        listLabelsOnIssue: async () =>
          [ISSUE_LABEL_HELP_WANTED, ISSUE_LABEL_GOOD_FIRST_ISSUE].map(name => ({ name })),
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
        issuesAndPullRequests: async ({ q }) =>
          unassigned
            .filter(issue => q.includes(`repo:${OWNER}/${issue.repo} `))
            .map(issue => ({ number: issue.number, html_url: issueUrl(issue.number, issue.repo) })),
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

async function assign(github) {
  const core = fakeCore();
  await contributorIssueComment({ github, context: fakeContext(), core });
  assert.deepEqual(core.failures, []);
  return core;
}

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
