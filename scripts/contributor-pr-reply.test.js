const test = require('node:test');
const assert = require('node:assert/strict');

const contributorPrReply = require('./contributor-pr-reply');
const {
  LABEL_COMMUNITY_REVIEW,
  LABEL_UNLINKED,
  RTIBBLESBOT_USERNAME,
  CLOSE_CONTRIBUTORS,
} = require('./constants');

const AUTHOR = 'outsider';
const CLOSE_CONTRIBUTOR = CLOSE_CONTRIBUTORS[0];

function fakeContext(
  author = AUTHOR,
  title = 'Fix it',
  { action = 'opened', state = 'open', labels = [], body = '', base = 'develop' } = {},
) {
  return {
    repo: { owner: 'learningequality', repo: 'kolibri' },
    payload: {
      action,
      pull_request: {
        number: 42,
        node_id: 'PR_42',
        html_url: 'https://github.com/learningequality/kolibri/pull/42',
        title,
        body,
        state,
        labels: labels.map(name => ({ name })),
        user: { login: author },
        base: { ref: base, repo: { default_branch: 'develop' } },
      },
    },
  };
}

const describing = (body, options = {}) => fakeContext(AUTHOR, 'Fix it', { body, ...options });

const edited = (author = AUTHOR, options = {}) =>
  fakeContext(author, 'Fix it', { action: 'edited', ...options });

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

function referencedNode(number, { assignees = [], state = 'OPEN', type = 'Issue' } = {}) {
  if (type !== 'Issue') {
    return { __typename: type };
  }
  return {
    __typename: type,
    id: `I_${number}`,
    number,
    url: `https://github.com/learningequality/kolibri/issues/${number}`,
    state,
    assignees: { nodes: assignees.map(login => ({ login })) },
  };
}

function lookUpReferences(query, referenced) {
  const repository = {};
  for (const [, alias, number] of query.matchAll(/(\w+): issueOrPullRequest\(number: (\d+)\)/g)) {
    const issue = referenced[number];
    repository[alias] = issue ? referencedNode(Number(number), issue) : null;
  }
  if (Object.values(repository).includes(null)) {
    throw Object.assign(new Error('Could not resolve to an issue'), { data: { repository } });
  }
  return { repository };
}

const DAY_MS = 24 * 60 * 60 * 1000;

function searchResult(total, repos = Math.min(total, 1)) {
  const items = Array.from({ length: Math.min(total, 100) }, (_, index) => ({
    repository_url: `https://api.github.com/repos/someone/repo-${index % repos}`,
  }));
  return { data: { total_count: total, items } };
}

function fakeSearch({
  recent = 0,
  recentRepos,
  opened = 0,
  closed = 0,
  unmerged = 0,
  orgClosed = 0,
}) {
  return async ({ q }) => {
    if (q.startsWith('org:')) return searchResult(orgClosed);
    if (q.includes('is:unmerged')) return searchResult(unmerged);
    if (q.includes('is:closed')) return searchResult(closed);
    const since = Date.parse(q.match(/created:>=(\S+)/)[1]);
    return Date.now() - since < 30 * DAY_MS
      ? searchResult(recent, recentRepos)
      : searchResult(opened);
  };
}

function fakeGithub(
  linkedIssues = [],
  { graphqlError, relinked, referenced = {}, linkError, account = {} } = {},
) {
  const calls = {
    comments: [],
    updates: [],
    reviewers: [],
    labels: [],
    removed: [],
    links: [],
    order: [],
    searches: [],
  };
  const { ageDays = 365, profileStatus, searchError } = account;
  const search = fakeSearch(account);
  const current = new Set();
  let lookups = 0;
  return {
    calls,
    current,
    paginate: async (fn, params) => fn(params),
    graphql: async (query, variables) => {
      if (graphqlError) {
        throw new Error(graphqlError);
      }
      if (query.includes('addCloseIssueReferences')) {
        if (linkError) {
          throw new Error(linkError);
        }
        calls.links.push(variables);
        calls.order.push('link');
        return {};
      }
      if (query.includes('issueOrPullRequest')) {
        return lookUpReferences(query, referenced);
      }
      lookups += 1;
      const issues = lookups > 1 && relinked ? relinked : linkedIssues;
      return {
        repository: {
          pullRequest: {
            closingIssuesReferences: {
              nodes: issues.map(issue => ({
                number: issue.number,
                title: `Issue ${issue.number}`,
                url: `https://github.com/learningequality/kolibri/issues/${issue.number}`,
                assignees: { nodes: issue.assignees.map(login => ({ login })) },
              })),
            },
          },
        },
      };
    },
    rest: {
      users: {
        getByUsername: async () => {
          if (profileStatus) {
            throw Object.assign(new Error(`HTTP ${profileStatus}`), { status: profileStatus });
          }
          return { data: { created_at: new Date(Date.now() - ageDays * DAY_MS).toISOString() } };
        },
      },
      search: {
        issuesAndPullRequests: async params => {
          calls.searches.push(params.q);
          if (profileStatus === 404) {
            throw Object.assign(new Error('Validation Failed'), { status: 422 });
          }
          if (searchError) {
            throw new Error(searchError);
          }
          return search(params);
        },
      },
      issues: {
        createComment: async ({ issue_number, body }) => {
          calls.comments.push({ issue_number, body });
          calls.order.push('comment');
          return { data: { html_url: 'https://github.com/learningequality/kolibri/pull/42#c1' } };
        },
        addLabels: async ({ labels }) => {
          calls.labels.push(...labels);
          calls.order.push('label');
          labels.forEach(name => current.add(name));
        },
        removeLabel: async ({ name }) => {
          calls.removed.push(name);
          current.delete(name);
        },
        listLabelsOnIssue: async () => [...current].map(name => ({ name })),
      },
      pulls: {
        update: async ({ pull_number, state }) => {
          calls.updates.push({ pull_number, state });
          calls.order.push('close');
        },
        requestReviewers: async ({ reviewers }) => {
          calls.reviewers.push(...reviewers);
          calls.order.push('review');
        },
      },
    },
  };
}

async function run(github, context = fakeContext()) {
  context.payload.pull_request.labels.forEach(({ name }) => github.current.add(name));
  const core = fakeCore();
  await contributorPrReply({ github, context, core });
  return core;
}

test('a linked issue assigned to someone else closes the pull request', async () => {
  const github = fakeGithub([{ number: 7, assignees: ['someone-else'] }]);
  const core = await run(github);

  assert.deepEqual(github.calls.updates, [{ pull_number: 42, state: 'closed' }]);
  assert.equal(github.calls.comments.length, 1);
  assert.match(github.calls.comments[0].body, /issues\/7 is assigned to someone else/);
  assert.match(core.outputs.slack_notification, /Closed/);
  assert.deepEqual(github.calls.reviewers, []);
  assert.deepEqual(github.calls.labels, []);
  assert.deepEqual(core.failures, []);
});

test('the closing message replaces the standard reply', async () => {
  const github = fakeGithub([{ number: 7, assignees: ['someone-else'] }]);
  await run(github);

  assert.doesNotMatch(github.calls.comments[0].body, /For the review process to begin/);
});

test('a failed close still reports to Slack', async () => {
  const github = fakeGithub([{ number: 7, assignees: ['someone-else'] }]);
  github.rest.pulls.update = async () => {
    throw new Error('Resource not accessible');
  };
  const core = await run(github);

  assert.deepEqual(github.calls.comments, []);
  assert.match(core.outputs.slack_notification, /Failed to close/);
  assert.equal(core.failures.length, 1);
});

test('a cross-repo linked issue is named by its url', async () => {
  const github = fakeGithub([{ number: 7, assignees: ['someone-else'] }]);
  const core = await run(github);

  assert.match(github.calls.comments[0].body, /https:\/\/github\.com\/.+\/issues\/7/);
  assert.match(core.outputs.slack_notification, /issues\/7/);
});

test('a linked issue assigned to the author requests review and adds the label', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  const core = await run(github);

  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
  assert.deepEqual(github.calls.labels, [LABEL_COMMUNITY_REVIEW]);
  assert.deepEqual(github.calls.updates, []);
  assert.match(github.calls.comments[0].body, /For the review process to begin/);
  assert.match(core.outputs.slack_notification, /Reply sent/);
});

test('the reply is sent before the review request and the label', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  await run(github);

  assert.deepEqual(github.calls.order, ['comment', 'review', 'label']);
});

test('a failed review request still leaves the reply in place', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  github.rest.pulls.requestReviewers = async () => {
    throw new Error('Reviewer cannot be requested');
  };
  const core = await run(github);

  assert.equal(github.calls.comments.length, 1);
  assert.equal(core.failures.length, 1);
  assert.match(core.outputs.slack_notification, /Reply sent/);
});

test('the author counts as assigned alongside other assignees', async () => {
  const github = fakeGithub([{ number: 7, assignees: ['someone-else', AUTHOR] }]);
  await run(github);

  assert.deepEqual(github.calls.updates, []);
  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
});

test('an issue assigned to the author outweighs another assigned elsewhere', async () => {
  const github = fakeGithub([
    { number: 7, assignees: ['someone-else'] },
    { number: 8, assignees: [AUTHOR] },
  ]);
  await run(github);

  assert.deepEqual(github.calls.updates, []);
  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
});

test('no linked issue leaves the pull request open and labels it unlinked', async () => {
  const github = fakeGithub([]);
  const core = await run(github);

  assert.deepEqual(github.calls.updates, []);
  assert.deepEqual(github.calls.reviewers, []);
  assert.deepEqual(github.calls.labels, [LABEL_UNLINKED]);
  assert.equal(github.calls.comments.length, 1);
  assert.match(core.outputs.slack_notification, /Reply sent/);
});

test('a linked issue with no assignee closes the pull request', async () => {
  const github = fakeGithub([{ number: 7, assignees: [] }]);
  const core = await run(github);

  assert.deepEqual(github.calls.updates, [{ pull_number: 42, state: 'closed' }]);
  assert.equal(github.calls.comments.length, 1);
  assert.match(github.calls.comments[0].body, /issues\/7 isn't assigned to you/);
  assert.match(core.outputs.slack_notification, /Closed> pull request on unassigned issue/);
  assert.deepEqual(github.calls.reviewers, []);
});

test('an unlinked pull request is asked to link an issue', async () => {
  const github = fakeGithub([]);
  await run(github);

  assert.match(github.calls.comments[0].body, /link the issue assigned to you under/);
  assert.match(github.calls.comments[0].body, /closed after 7 days/);
});

test('a linked pull request is not asked to link an issue', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  await run(github);

  assert.doesNotMatch(github.calls.comments[0].body, /link the issue/);
});

test('a close contributor is never closed', async () => {
  for (const assignees of [[], ['someone-else']]) {
    const github = fakeGithub([{ number: 7, assignees }]);
    await run(github, fakeContext(CLOSE_CONTRIBUTOR));

    assert.deepEqual(github.calls.updates, []);
    assert.match(github.calls.comments[0].body, /For the review process to begin/);
  }
});

test('a close contributor with no linked issue is not labelled unlinked', async () => {
  const github = fakeGithub([]);
  await run(github, fakeContext(CLOSE_CONTRIBUTOR));

  assert.deepEqual(github.calls.labels, []);
  assert.match(github.calls.comments[0].body, /link the issue/);
});

test('an edit linking the issue assigned to the author starts review without a reply', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  const core = await run(github, edited(AUTHOR, { labels: [LABEL_UNLINKED] }));

  assert.deepEqual(github.calls.comments, []);
  assert.deepEqual(github.calls.removed, [LABEL_UNLINKED]);
  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
  assert.deepEqual(github.calls.labels, [LABEL_COMMUNITY_REVIEW]);
  assert.equal(core.outputs.slack_notification, '');
});

test('a failed review request leaves the unlinked label for a retry', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  github.rest.pulls.requestReviewers = async () => {
    throw new Error('Reviewer cannot be requested');
  };
  const core = await run(github, edited(AUTHOR, { labels: [LABEL_UNLINKED] }));

  assert.deepEqual(github.calls.removed, []);
  assert.equal(core.failures.length, 1);
});

test('a link added while the opening run labels it unlinked still starts review', async () => {
  const github = fakeGithub([], { relinked: [{ number: 7, assignees: [AUTHOR] }] });
  await run(github);

  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
  assert.deepEqual(github.calls.removed, [LABEL_UNLINKED]);
  assert.deepEqual([...github.current], [LABEL_COMMUNITY_REVIEW]);
});

test('an edit to an assigned pull request that was never unlinked starts no review', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  await run(github, edited(AUTHOR, { labels: [] }));

  assert.deepEqual(github.calls.reviewers, []);
  assert.deepEqual(github.calls.labels, []);
});

test('an edit to a pull request already under review requests no second review', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  await run(github, edited(AUTHOR, { labels: [LABEL_COMMUNITY_REVIEW] }));

  assert.deepEqual(github.calls.reviewers, []);
  assert.deepEqual(github.calls.labels, []);
});

test('an edit linking an unassigned issue closes the pull request', async () => {
  const github = fakeGithub([{ number: 7, assignees: [] }]);
  await run(github, edited());

  assert.deepEqual(github.calls.updates, [{ pull_number: 42, state: 'closed' }]);
  assert.match(github.calls.comments[0].body, /isn't assigned to you/);
});

test('an edit that leaves the pull request unlinked labels it without a reply', async () => {
  const github = fakeGithub([]);
  await run(github, edited());

  assert.deepEqual(github.calls.comments, []);
  assert.deepEqual(github.calls.labels, [LABEL_UNLINKED]);
});

test('an edit to a closed pull request does nothing', async () => {
  const github = fakeGithub([{ number: 7, assignees: [] }]);
  await run(github, edited(AUTHOR, { state: 'closed' }));

  assert.deepEqual(github.calls.comments, []);
  assert.deepEqual(github.calls.updates, []);
});

test('a failed lookup falls back to the standard reply', async () => {
  const github = fakeGithub([], { graphqlError: 'API down' });
  const core = await run(github);

  assert.deepEqual(github.calls.updates, []);
  assert.deepEqual(github.calls.reviewers, []);
  assert.equal(github.calls.comments.length, 1);
  assert.equal(core.warnings.length, 1);
  assert.match(core.warnings[0], /API down/);
  assert.deepEqual(core.failures, []);
});

test('a title holding a quote and a backslash reaches Slack escaped', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  const core = await run(github, fakeContext(AUTHOR, 'Treat "done" as C:\\full'));

  const line = core.outputs.slack_notification;
  assert.match(line, /Treat \\"done\\" as C:\\\\full/);
  assert.doesNotThrow(() => JSON.parse(`{"text": "${line}"}`));
});

test('a title holding angle brackets cannot end the Slack link early', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }]);
  const core = await run(github, fakeContext(AUTHOR, 'Remove <KButton>'));

  assert.match(core.outputs.slack_notification, /Remove &lt;KButton&gt;/);
});

test('a failed lookup does not ask the author to link an issue', async () => {
  const github = fakeGithub([], { graphqlError: 'API down' });
  await run(github);

  assert.doesNotMatch(github.calls.comments[0].body, /link the issue/);
});

test('a mentioned issue assigned to the author is linked and named', async () => {
  const github = fakeGithub([], { referenced: { 7: { assignees: [AUTHOR] } } });
  await run(
    github,
    describing('Fix for [the bug](https://github.com/learningequality/kolibri/issues/7)'),
  );

  assert.deepEqual(github.calls.links, [{ issueId: 'I_7', pullRequestIds: ['PR_42'] }]);
  assert.match(github.calls.comments[0].body, /We linked this pull request to #7/);
  assert.match(github.calls.comments[0].body, /`Closes #7`/);
  assert.doesNotMatch(github.calls.comments[0].body, /couldn't find an issue/);
  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
  assert.deepEqual(github.calls.labels, [LABEL_COMMUNITY_REVIEW]);
});

test('a mentioned issue the author cannot claim is not linked', async () => {
  const cases = [
    { assignees: ['someone-else'] },
    { assignees: [] },
    { assignees: [AUTHOR], state: 'CLOSED' },
    { type: 'PullRequest' },
  ];
  for (const issue of cases) {
    const github = fakeGithub([], { referenced: { 7: issue } });
    await run(github, describing('See #7'));

    assert.deepEqual(github.calls.links, []);
    assert.deepEqual(github.calls.updates, []);
    assert.deepEqual(github.calls.labels, [LABEL_UNLINKED]);
    assert.match(github.calls.comments[0].body, /couldn't find an issue/);
  }
});

test('two mentioned issues assigned to the author are named and neither is linked', async () => {
  const github = fakeGithub([], {
    referenced: { 7: { assignees: [AUTHOR] }, 8: { assignees: [AUTHOR] } },
  });
  await run(github, describing('See #7 and #8'));

  assert.deepEqual(github.calls.links, []);
  assert.deepEqual(github.calls.labels, [LABEL_UNLINKED]);
  assert.match(github.calls.comments[0].body, /#7, #8/);
  assert.match(github.calls.comments[0].body, /which one this pull request closes/);
});

test('a missing issue number does not hide the other mentions', async () => {
  const github = fakeGithub([], { referenced: { 7: { assignees: [AUTHOR] } } });
  const core = await run(github, describing('See #7 and #9999'));

  assert.equal(github.calls.links.length, 1);
  assert.deepEqual(core.failures, []);
});

test('an unlinked pull request is told the issue comes first', async () => {
  const github = fakeGithub([]);
  await run(github, describing('A drive-by fix'));

  assert.match(github.calls.comments[0].body, /Open an issue and get assigned to it/);
});

test('a closing keyword on another base links the issue the way the default branch would', async () => {
  const github = fakeGithub([], { referenced: { 7: { assignees: ['someone-else'] } } });
  await run(github, describing('Fixes #7', { base: 'release-v0.20.x' }));

  assert.deepEqual(github.calls.links, [{ issueId: 'I_7', pullRequestIds: ['PR_42'] }]);
  assert.deepEqual(github.calls.updates, [{ pull_number: 42, state: 'closed' }]);
  assert.match(github.calls.comments[0].body, /issues\/7 is assigned to someone else/);
});

test('a closing keyword on another base starts review without naming the link', async () => {
  const github = fakeGithub([], { referenced: { 7: { assignees: [AUTHOR] } } });
  await run(github, describing('Fixes #7', { base: 'release-v0.20.x' }));

  assert.equal(github.calls.links.length, 1);
  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
  assert.doesNotMatch(github.calls.comments[0].body, /We linked/);
});

test('a closing keyword on the default branch is left to GitHub', async () => {
  const github = fakeGithub([], { referenced: { 7: { assignees: ['someone-else'] } } });
  await run(github, describing('Fixes #7'));

  assert.deepEqual(github.calls.links, []);
  assert.deepEqual(github.calls.updates, []);
});

test('a pull request that already links an issue reads no mentions', async () => {
  const github = fakeGithub([{ number: 7, assignees: [AUTHOR] }], {
    referenced: { 8: { assignees: [AUTHOR] } },
  });
  await run(github, describing('Fixes #7, see #8'));

  assert.deepEqual(github.calls.links, []);
});

test('a refused link falls back to asking', async () => {
  const github = fakeGithub([], {
    referenced: { 7: { assignees: [AUTHOR] } },
    linkError: 'Resource not accessible',
  });
  const core = await run(github, describing('See #7'));

  assert.match(github.calls.comments[0].body, /couldn't find an issue/);
  assert.doesNotMatch(github.calls.comments[0].body, /We linked/);
  assert.deepEqual(github.calls.labels, [LABEL_UNLINKED]);
  assert.match(core.warnings.join('\n'), /Resource not accessible/);
  assert.deepEqual(core.failures, []);
});

test('an edit mentioning the issue assigned to the author links it and starts review', async () => {
  const github = fakeGithub([], { referenced: { 7: { assignees: [AUTHOR] } } });
  await run(github, edited(AUTHOR, { labels: [LABEL_UNLINKED], body: 'See #7' }));

  assert.equal(github.calls.links.length, 1);
  assert.deepEqual(github.calls.comments, []);
  assert.deepEqual(github.calls.removed, [LABEL_UNLINKED]);
  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
});

const ASSIGNED_TO_AUTHOR = [{ number: 7, assignees: [AUTHOR] }];
const signalsOf = body => body.match(/<!-- ACCOUNT_SIGNALS: (.+) -->$/)?.[1];

test('every account gets each fact stated and its numbers in the marker', async () => {
  const github = fakeGithub(ASSIGNED_TO_AUTHOR, {
    account: {
      ageDays: 400,
      recent: 2,
      recentRepos: 1,
      opened: 12,
      closed: 10,
      unmerged: 6,
      orgClosed: 1,
    },
  });
  const core = await run(github);

  const { body } = github.calls.comments[0];
  assert.equal(
    signalsOf(body),
    'age=400 recent=2 repos=1 opened=12 closed=10 unmerged=6 org_unmerged=1',
  );
  for (const line of [
    /^- This GitHub account is 1 year old\.$/m,
    /^- In the past 7 days it opened 2 pull requests in 1 repository\.$/m,
    /^- In the past 90 days it opened 12 pull requests; 10 were closed, 6 of them not merged\.$/m,
    /^- 1 of its earlier pull requests to Learning Equality was closed without merging\.$/m,
  ]) {
    assert.match(body, line);
  }
  assert.deepEqual(core.warnings, []);
});

test('a search capped at 100 results says the repository count is a minimum', async () => {
  const github = fakeGithub(ASSIGNED_TO_AUTHOR, {
    account: { ageDays: 1, recent: 150, recentRepos: 40 },
  });
  await run(github);

  const { body } = github.calls.comments[0];
  assert.match(signalsOf(body), /^age=1 recent=150 repos=40\+ /);
  assert.match(body, /opened 150 pull requests in at least 40 repositories/);
});

test('pull requests opened but none closed says none were closed', async () => {
  const github = fakeGithub(ASSIGNED_TO_AUTHOR, { account: { opened: 100 } });
  await run(github);

  const { body } = github.calls.comments[0];
  assert.match(body, /^- In the past 90 days it opened 100 pull requests; none were closed\.$/m);
  assert.match(
    body,
    /^- None of its earlier pull requests to Learning Equality were closed without merging\.$/m,
  );
});

test('account age reads in days under a year and in whole years from 365 days', async () => {
  const cases = [
    [1, '1 day'],
    [364, '364 days'],
    [365, '1 year'],
    [729, '1 year'],
    [730, '2 years'],
  ];
  for (const [ageDays, text] of cases) {
    const github = fakeGithub(ASSIGNED_TO_AUTHOR, { account: { ageDays } });
    await run(github);

    const { body } = github.calls.comments[0];
    assert.match(body, new RegExp(`^- This GitHub account is ${text} old\\.$`, 'm'));
    assert.match(signalsOf(body), new RegExp(`^age=${ageDays} `));
  }
});

test('a failed read marks the account unread and still replies and starts review', async () => {
  const github = fakeGithub(ASSIGNED_TO_AUTHOR, {
    account: { ageDays: 2, searchError: 'rate limited' },
  });
  const core = await run(github);

  assert.equal(signalsOf(github.calls.comments[0].body), 'age=2 unread');
  assert.match(core.warnings.join('\n'), /rate limited/);
  assert.deepEqual(core.failures, []);
  assert.deepEqual(github.calls.reviewers, [RTIBBLESBOT_USERNAME]);
});

test('a spam-flagged account is not searched, since search refuses its login', async () => {
  const github = fakeGithub(ASSIGNED_TO_AUTHOR, { account: { profileStatus: 404 } });
  const core = await run(github);

  assert.equal(signalsOf(github.calls.comments[0].body), 'hidden');
  assert.match(github.calls.comments[0].body, /^- GitHub has hidden this account's profile/m);
  assert.deepEqual(github.calls.searches, []);
  assert.deepEqual(core.warnings, []);
});

test('the search windows start at the moment the reply says, not the start of that day', async () => {
  const github = fakeGithub(ASSIGNED_TO_AUTHOR);
  await run(github);

  const windowed = github.calls.searches.filter(q => /created:>=/.test(q));
  assert.equal(windowed.length, 4);
  for (const q of windowed) {
    assert.match(q, /:>=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
  }
});

test('a profile read failing with other than 404 is unread, not spam-flagged', async () => {
  const github = fakeGithub(ASSIGNED_TO_AUTHOR, { account: { profileStatus: 502 } });
  await run(github);

  assert.equal(
    signalsOf(github.calls.comments[0].body),
    'recent=0 repos=0 opened=0 closed=0 unmerged=0 org_unmerged=0 unread',
  );
  assert.doesNotMatch(github.calls.comments[0].body, /hidden this account/);
});

test('every reply on a pull request left open carries the marker', async () => {
  const cases = [
    [fakeGithub(ASSIGNED_TO_AUTHOR), fakeContext()],
    [fakeGithub([]), fakeContext()],
    [fakeGithub([], { referenced: { 7: { assignees: [AUTHOR] } } }), describing('See #7')],
    [
      fakeGithub([], { referenced: { 7: { assignees: [AUTHOR] }, 8: { assignees: [AUTHOR] } } }),
      describing('See #7 and #8'),
    ],
    [fakeGithub([], { graphqlError: 'API down' }), fakeContext()],
    [fakeGithub([{ number: 7, assignees: ['someone-else'] }]), fakeContext(CLOSE_CONTRIBUTOR)],
  ];
  for (const [github, context] of cases) {
    await run(github, context);

    assert.equal(github.calls.comments.length, 1);
    assert.equal(
      signalsOf(github.calls.comments[0].body),
      'age=365 recent=0 repos=0 opened=0 closed=0 unmerged=0 org_unmerged=0',
    );
  }
});
