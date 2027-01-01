const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const releaseContributorIssues = require('./release-contributor-issues');
const {
  COMMUNITY_REPOS,
  IN_FLIGHT_CAPS,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ISSUE_LABEL_HELP_WANTED,
} = require('./constants');
const {
  ASSIGNEE,
  CHANGES,
  OWNER,
  REPO,
  commit,
  fakeGithub: fakeActivityGithub,
  pullRequest,
  review,
} = require('./assignee-activity-fixtures');

const GFI = [ISSUE_LABEL_GOOD_FIRST_ISSUE, ISSUE_LABEL_HELP_WANTED];
const HW = [ISSUE_LABEL_HELP_WANTED];

const item = (
  number,
  {
    repo = REPO,
    status = 'Ready',
    track = 'GFI',
    state = 'OPEN',
    assignees = 0,
    blockedBy = 0,
  } = {},
) => ({
  id: `item-${number}`,
  status: { name: status },
  track: { name: track },
  content: {
    number,
    state,
    repository: { name: repo },
    assignees: { totalCount: assignees },
    issueDependenciesSummary: { blockedBy },
  },
});

const issue = (number, { repo = REPO, labels = GFI, assignee = null } = {}) => ({
  number,
  repo,
  labels: labels.map(name => ({ name })),
  assignees: assignee ? [{ login: assignee }] : [],
});

const CAP = IN_FLIGHT_CAPS[REPO];

const unassigned = (count, labels = GFI, repo = REPO) =>
  Array.from({ length: count }, (_, i) => issue(100 + i, { labels, repo }));

function fakeGithub({
  items = [],
  pageSize = Infinity,
  statuses = ['Ready', 'Open'],
  issues = [],
  ...activity
} = {}) {
  const github = fakeActivityGithub(activity);
  const calls = { labelled: [], statuses: [], graphql: 0 };
  return {
    ...github,
    calls,
    graphql: async (query, variables) => {
      calls.graphql++;
      if (query.includes('projectV2(')) {
        const start = Number(variables.after ?? 0);
        const end = start + pageSize;
        return {
          organization: {
            projectV2: {
              id: 'project',
              field: {
                id: 'status',
                options: statuses.map(name => ({ id: name.toLowerCase(), name })),
              },
              items: {
                pageInfo: { hasNextPage: end < items.length, endCursor: String(end) },
                nodes: items.slice(start, end),
              },
            },
          },
        };
      }
      if (query.includes('updateProjectV2ItemFieldValue')) {
        calls.statuses.push(variables);
        return {};
      }
      return github.graphql(query, variables);
    },
    rest: {
      ...github.rest,
      issues: {
        ...github.rest.issues,
        listForRepo: async ({ repo, labels }) => ({
          data: issues.filter(i => i.repo === repo && i.labels.some(({ name }) => name === labels)),
        }),
        addLabels: async ({ repo, issue_number, labels }) => {
          calls.labelled.push({ repo, number: issue_number, labels });
        },
      },
    },
  };
}

const context = (eventName = 'schedule') => ({
  eventName,
  repo: { owner: OWNER, repo: '.github' },
});

function fakeCore() {
  const messages = { info: [], warning: [], failed: [] };
  return {
    messages,
    info: m => messages.info.push(m),
    warning: m => messages.warning.push(m),
    setFailed: m => messages.failed.push(m),
  };
}

const always = () => 0;
const never = () => 1;

async function run(
  github,
  { random = always, dryRun = false, eventName, core = fakeCore(), failing = false } = {},
) {
  await releaseContributorIssues({ github, context: context(eventName), core }, { random, dryRun });
  if (!failing) {
    assert.deepEqual(core.messages.failed, []);
  }
  return core;
}

test('a run that draws no release reads nothing', async () => {
  const github = fakeGithub({ items: [item(1)] });
  await run(github, { random: never });

  assert.equal(github.calls.graphql, 0);
  assert.deepEqual(github.calls.labelled, []);
});

test('releases the first unblocked Ready item of the track, in project order', async () => {
  const github = fakeGithub({
    items: [
      item(1, { status: 'Candidate' }),
      item(2, { track: 'HW' }),
      item(3, { repo: 'studio' }),
      item(4, { blockedBy: 1 }),
      item(5, { assignees: 1 }),
      item(6, { state: 'CLOSED' }),
      item(7),
      item(8),
    ],
  });
  await run(github);

  const kolibri = github.calls.labelled.filter(({ repo }) => repo === REPO);
  assert.deepEqual(kolibri, [
    { repo: REPO, number: 7, labels: [ISSUE_LABEL_GOOD_FIRST_ISSUE] },
    { repo: REPO, number: 2, labels: [ISSUE_LABEL_HELP_WANTED] },
  ]);
  assert.deepEqual(github.calls.statuses.map(({ item }) => item).sort(), [
    'item-2',
    'item-3',
    'item-7',
  ]);
  assert.ok(github.calls.statuses.every(({ option }) => option === 'open'));
});

test('releases an item past the first page', async () => {
  const github = fakeGithub({
    items: [item(1, { status: 'Candidate' }), item(2)],
    pageSize: 1,
  });
  await run(github);

  assert.deepEqual(github.calls.labelled, [
    { repo: REPO, number: 2, labels: [ISSUE_LABEL_GOOD_FIRST_ISSUE] },
  ]);
});

test('a project without an Open status fails before labelling', async () => {
  const github = fakeGithub({ items: [item(1)], statuses: ['Ready'] });

  await assert.rejects(run(github), /Open/);
  assert.deepEqual(github.calls.labelled, []);
});

test('a labelled pull request does not count', async () => {
  const github = fakeGithub({
    items: [item(1)],
    issues: [...unassigned(CAP.GFI - 1), { ...issue(60), pull_request: {} }],
  });
  await run(github);

  assert.deepEqual(github.calls.labelled, [
    { repo: REPO, number: 1, labels: [ISSUE_LABEL_GOOD_FIRST_ISSUE] },
  ]);
});

test('releases nothing while the track is at its cap', async () => {
  const github = fakeGithub({
    items: [item(1)],
    issues: unassigned(CAP.GFI),
  });
  const core = await run(github);

  assert.deepEqual(github.calls.labelled, []);
  assert.ok(core.messages.info.some(m => m.includes('at the cap')));
});

test('releases under the cap', async () => {
  const github = fakeGithub({
    items: [item(1)],
    issues: unassigned(CAP.GFI - 1),
  });
  await run(github);

  assert.deepEqual(github.calls.labelled, [
    { repo: REPO, number: 1, labels: [ISSUE_LABEL_GOOD_FIRST_ISSUE] },
  ]);
});

test('good first issues do not count against the help wanted cap', async () => {
  const github = fakeGithub({
    items: [item(1, { track: 'HW' })],
    issues: unassigned(CAP.GFI),
  });
  await run(github);

  assert.deepEqual(github.calls.labelled, [{ repo: REPO, number: 1, labels: HW }]);
});

test('a repository without its own caps has the default', async () => {
  const github = fakeGithub({
    items: [item(1, { repo: 'studio' })],
    issues: unassigned(IN_FLIGHT_CAPS.default.GFI, GFI, 'studio'),
  });
  const core = await run(github);

  assert.ok(IN_FLIGHT_CAPS.default.GFI < CAP.GFI);
  assert.deepEqual(github.calls.labelled, []);
  assert.ok(core.messages.info.some(m => m.includes('at the cap')));
});

test('help wanted issues count against the help wanted cap', async () => {
  const github = fakeGithub({
    items: [item(1, { track: 'HW' })],
    issues: unassigned(CAP.HW, HW),
  });
  const core = await run(github);

  assert.deepEqual(github.calls.labelled, []);
  assert.ok(core.messages.info.some(m => m.includes('at the cap')));
});

async function releasesWithAssigned(activity) {
  const github = fakeGithub({
    items: [item(1)],
    issues: [...unassigned(CAP.GFI - 1), issue(50, { assignee: ASSIGNEE })],
    ...activity,
  });
  const core = await run(github);
  return { released: github.calls.labelled.length > 0, core };
}

test('an assigned issue without a pull request is in flight', async () => {
  const { released } = await releasesWithAssigned({});
  assert.equal(released, false);
});

test('an assigned issue whose pull request waits on us is in flight', async () => {
  const { released } = await releasesWithAssigned({ pullRequests: [pullRequest()] });
  assert.equal(released, false);
});

test('an assigned issue whose pull request has unanswered feedback is not in flight', async () => {
  const { released } = await releasesWithAssigned({
    pullRequests: [
      pullRequest({ commits: [commit('a', 5)], reviews: [review('rtibblesbot', 'a', 4, CHANGES)] }),
    ],
  });
  assert.equal(released, true);
});

test('an assigned issue whose pull request has unresolved conflicts is not in flight', async () => {
  const { released } = await releasesWithAssigned({
    pullRequests: [pullRequest({ mergeable: 'CONFLICTING', conflictComment: 1 })],
  });
  assert.equal(released, true);
});

test('an assigned issue whose activity cannot be read is in flight', async () => {
  const { released, core } = await releasesWithAssigned({ failing: 'activity' });
  assert.equal(released, false);
  assert.equal(core.messages.warning.length, 1);
});

test('a dry run writes nothing', async () => {
  const github = fakeGithub({ items: [item(1)] });
  const core = await run(github, { dryRun: true });

  assert.deepEqual(github.calls.labelled, []);
  assert.deepEqual(github.calls.statuses, []);
  assert.ok(core.messages.info.some(m => m.includes('#1')));
});

test('a run by hand draws every repository and track', async () => {
  const github = fakeGithub({
    items: COMMUNITY_REPOS.flatMap((repo, i) => [
      item(i * 2, { repo }),
      item(i * 2 + 1, { repo, track: 'HW' }),
    ]),
  });
  await run(github, { random: never, eventName: 'workflow_dispatch' });

  assert.equal(github.calls.labelled.length, COMMUNITY_REPOS.length * 2);
});

test('a failed release fails the run and goes on to the next', async () => {
  const github = fakeGithub({ items: [item(1), item(2, { repo: 'studio' })] });
  let attempts = 0;
  github.rest.issues.addLabels = async ({ repo, issue_number, labels }) => {
    attempts++;
    if (repo === REPO) throw new Error('HTTP 500');
    github.calls.labelled.push({ repo, number: issue_number, labels });
  };
  const core = await run(github, { failing: true });

  assert.equal(attempts, 2);
  assert.deepEqual(github.calls.labelled, [
    { repo: 'studio', number: 2, labels: [ISSUE_LABEL_GOOD_FIRST_ISSUE] },
  ]);
  assert.deepEqual(
    github.calls.statuses.map(({ item }) => item),
    ['item-2'],
  );
  assert.equal(core.messages.failed.length, 1);
});

test("the workflow's token reaches every community repository", () => {
  const workflow = yaml.load(
    fs.readFileSync(
      path.join(__dirname, '..', '.github', 'workflows', 'release-contributor-issues.yml'),
      'utf8',
    ),
  );
  const tokenStep = workflow.jobs.release.steps.find(({ uses }) =>
    uses?.startsWith('actions/create-github-app-token'),
  );

  assert.deepEqual(tokenStep.with.repositories.split(',').sort(), [...COMMUNITY_REPOS].sort());
});
