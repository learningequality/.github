const test = require('node:test');
const assert = require('node:assert/strict');

const contributionOpportunities = require('./contribution-opportunities');
const {
  COMMUNITY_REPOS,
  HELP_WANTED_ISSUES_URL,
  COMMUNITY_REVIEW_PULLS_URL,
  COMMUNITY_REVIEW_GUIDANCE_URL,
} = require('./constants');

const OWNER = 'learningequality';
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const NOW = 20800 * MS_PER_DAY;

const daysAgo = days => new Date(NOW - days * MS_PER_DAY).toISOString();

const assigned = at => ({ event: 'assigned', created_at: at });
const unassigned = at => ({ event: 'unassigned', created_at: at });

const candidate = (number, repo = 'kolibri') => ({
  number,
  repository_url: `https://api.github.com/repos/${OWNER}/${repo}`,
});

function fakeCore() {
  return {
    outputs: {},
    infos: [],
    warnings: [],
    setOutput(name, value) {
      this.outputs[name] = value;
    },
    info(message) {
      this.infos.push(message);
    },
    warning(message) {
      this.warnings.push(message);
    },
  };
}

function fakeGithub({
  openIssues = 0,
  reviews = 0,
  candidates = [],
  timelines = {},
  failingTimelines = [],
  failing = null,
} = {}) {
  const searches = [];
  const timelineCalls = [];
  const search = async params => {
    searches.push(params);
    const { q } = params;
    const kind = q.includes('is:pr') ? 'reviews' : q.includes('updated:>=') ? 'candidates' : 'open';
    if (failing === kind) {
      throw new Error('server error');
    }
    if (kind === 'candidates') {
      return candidates;
    }
    return { data: { total_count: kind === 'reviews' ? reviews : openIssues } };
  };
  return {
    searches,
    timelineCalls,
    paginate: async (fn, params) => fn(params),
    rest: {
      search: { issuesAndPullRequests: search },
      issues: {
        listEventsForTimeline: async ({ owner, repo, issue_number }) => {
          timelineCalls.push({ owner, repo, issue_number });
          const key = `${repo}#${issue_number}`;
          if (failingTimelines.includes(key)) {
            throw new Error('Not Found');
          }
          return timelines[key] || [];
        },
      },
    },
  };
}

async function run(github, { dryRun } = {}) {
  const before = process.env.DRY_RUN;
  const core = fakeCore();
  try {
    if (dryRun === undefined) delete process.env.DRY_RUN;
    else process.env.DRY_RUN = dryRun;
    await contributionOpportunities(
      { github, core, context: { repo: { owner: OWNER, repo: '.github' } } },
      NOW,
    );
  } finally {
    if (before === undefined) delete process.env.DRY_RUN;
    else process.env.DRY_RUN = before;
  }
  return core;
}

const lineWith = (message, text) => message.split('\n').find(line => line.includes(text));
const assignedCount = message =>
  Number(lineWith(message, 'assigned to volunteers').match(/(\d+) ‘help wanted’/)[1]);

const terms = q => q.match(/\([^)]*\)|"[^"]*"|[^\s"(]+(?:"[^"]*")?/g);
const scopeTerm = () => `(${COMMUNITY_REPOS.map(repo => `repo:${OWNER}/${repo}`).join(' OR ')})`;
const hasTerms = (q, expected) =>
  JSON.stringify(terms(q).sort()) === JSON.stringify([...expected].sort());

test('the queries ask for unassigned help wanted issues, open community reviews and candidates', async () => {
  const github = fakeGithub();
  await run(github);

  assert.equal(github.searches.length, 3);
  assert.ok(github.searches.every(({ advanced_search }) => advanced_search === true));
  const queries = github.searches.map(({ q }) => q);
  const scope = scopeTerm();
  assert.ok(
    queries.some(q =>
      hasTerms(q, [scope, 'is:issue', 'is:open', 'no:assignee', 'label:"help wanted"']),
    ),
    queries,
  );
  assert.ok(
    queries.some(q => hasTerms(q, [scope, 'is:pr', 'is:open', 'label:community-review'])),
    queries,
  );
  const candidates = github.searches.find(({ q }) => q.includes('updated:>='));
  assert.ok(
    hasTerms(candidates.q, [
      scope,
      'is:issue',
      'label:"help wanted"',
      `updated:>=${daysAgo(7).split('T')[0]}`,
    ]),
    candidates.q,
  );
  assert.ok(!candidates.q.includes('is:open'));
  assert.equal(candidates.per_page, 100);
});

test('counts each issue assigned in the past 7 days once', async () => {
  const github = fakeGithub({
    candidates: [candidate(1), candidate(2), candidate(3), candidate(4), candidate(5)],
    timelines: {
      'kolibri#1': [assigned(daysAgo(2))],
      'kolibri#2': [assigned(daysAgo(8))],
      'kolibri#3': [assigned(daysAgo(6)), unassigned(daysAgo(5)), assigned(daysAgo(1))],
      'kolibri#4': [unassigned(daysAgo(1))],
      'kolibri#5': [assigned(daysAgo(3)), { event: 'closed', created_at: daysAgo(1) }],
    },
  });
  const core = await run(github);

  assert.equal(assignedCount(core.outputs.slack_message), 3);
});

test('reads each candidate timeline from its own repo', async () => {
  const github = fakeGithub({
    candidates: [candidate(7, 'studio')],
    timelines: { 'studio#7': [assigned(daysAgo(1))] },
  });
  const core = await run(github);

  assert.deepEqual(github.timelineCalls, [{ owner: OWNER, repo: 'studio', issue_number: 7 }]);
  assert.equal(assignedCount(core.outputs.slack_message), 1);
});

test('a failed timeline drops the assigned line and keeps the rest', async () => {
  const github = fakeGithub({
    openIssues: 4,
    reviews: 22,
    candidates: [candidate(1), candidate(2)],
    timelines: { 'kolibri#2': [assigned(daysAgo(1))] },
    failingTimelines: ['kolibri#1'],
  });
  const core = await run(github);
  const message = core.outputs.slack_message;

  assert.equal(core.warnings.length, 1);
  assert.ok(core.warnings[0].includes('kolibri#1'));
  assert.equal(lineWith(message, 'assigned to volunteers'), undefined, message);
  assert.match(
    lineWith(message, HELP_WANTED_ISSUES_URL),
    /There are 4 <.*\|unassigned ‘help wanted’ issues>/,
  );
  assert.match(
    lineWith(message, COMMUNITY_REVIEW_PULLS_URL),
    /There are 22 <.*\|community reviews>/,
  );
});

test('the message ends with the section for when there are no help wanted issues', async () => {
  const core = await run(fakeGithub());
  const message = core.outputs.slack_message;

  const section = message.slice(message.indexOf('What to do when there are no ‘help wanted’'));
  assert.equal(section.split('\n').filter(line => line.startsWith('• ')).length, 3, message);
  assert.ok(section.trimEnd().endsWith('Thank you!_'), message);
});

for (const failing of ['open', 'reviews', 'candidates']) {
  test(`a failed ${failing} search fails the run`, async () => {
    await assert.rejects(run(fakeGithub({ failing })));
  });
}

test('a dry run logs the message and posts nothing', async () => {
  const core = await run(fakeGithub({ openIssues: 5 }), { dryRun: 'true' });

  assert.equal(core.outputs.slack_message, undefined);
  assert.ok(core.infos.some(info => info.includes(HELP_WANTED_ISSUES_URL)));
});

test('a count of one reads in the singular', async () => {
  const github = fakeGithub({
    openIssues: 1,
    reviews: 1,
    candidates: [candidate(1)],
    timelines: { 'kolibri#1': [assigned(daysAgo(1))] },
  });
  const core = await run(github);
  const message = core.outputs.slack_message;

  assert.match(lineWith(message, 'assigned to volunteers'), /\b1 ‘help wanted’ issue was assigned/);
  assert.match(
    lineWith(message, HELP_WANTED_ISSUES_URL),
    /There is 1 .*unassigned ‘help wanted’ issue>/,
  );
  assert.match(lineWith(message, COMMUNITY_REVIEW_PULLS_URL), /There is 1 .*community review>/);
});

test('counts above one read in the plural', async () => {
  const core = await run(fakeGithub({ openIssues: 2, reviews: 3 }));
  const message = core.outputs.slack_message;

  assert.match(
    lineWith(message, 'assigned to volunteers'),
    /\b0 ‘help wanted’ issues were assigned/,
  );
  assert.match(
    lineWith(message, HELP_WANTED_ISSUES_URL),
    /There are 2 .*unassigned ‘help wanted’ issues>/,
  );
  assert.match(lineWith(message, COMMUNITY_REVIEW_PULLS_URL), /There are 3 .*community reviews>/);
  assert.ok(message.includes(COMMUNITY_REVIEW_GUIDANCE_URL));
});
