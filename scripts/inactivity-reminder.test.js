const test = require('node:test');
const assert = require('node:assert/strict');

const remind = require('./inactivity-reminder');
const sweep = require('./unassign-inactive-issues');
const {
  ASSIGNEE,
  CHANGES,
  ISSUE,
  MAINTAINER,
  OWNER,
  REPO,
  commit,
  fakeGithub,
  finding,
  pullRequest,
  reminderComment,
  review,
} = require('./assignee-activity-fixtures');
const { BOT_MESSAGE_INACTIVITY_REMINDER, RTIBBLESBOT_USERNAME } = require('./constants');

const THURSDAY = Date.parse('2026-12-17T00:01:00Z');
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DUE = 10;

test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: THURSDAY }));

async function run(script, github, eventName) {
  const core = {
    warnings: [],
    failed: [],
    info() {},
    warning: message => core.warnings.push(message),
    setOutput() {},
    setFailed: message => core.failed.push(message),
  };
  const context = {
    eventName,
    repo: { owner: OWNER, repo: REPO },
    payload: { repository: { full_name: `${OWNER}/${REPO}` } },
  };
  await script({ github, context, core });
  return core;
}

const reminder = (waitingFor, login = ASSIGNEE, date = 'Monday 21 December (UTC)') => ({
  number: ISSUE,
  body: BOT_MESSAGE_INACTIVITY_REMINDER(login, waitingFor, date),
});

const PULL_REQUEST_URL = `https://github.com/${OWNER}/${REPO}/pull/20`;
const NO_PULL_REQUEST = { type: 'pullRequest', url: null };

const REMINDED = [
  ['no pull request', { assigned: { [ASSIGNEE]: DUE } }, NO_PULL_REQUEST],
  [
    'a stalled draft',
    () => ({
      pullRequests: [pullRequest({ isDraft: true, created: 30, commits: [commit('a', DUE)] })],
    }),
    { type: 'draft', url: `https://github.com/${OWNER}/${REPO}/pull/20` },
  ],
  [
    'the unanswered feedback on a draft, which marking it ready would not answer',
    () => ({
      pullRequests: [
        pullRequest({
          isDraft: true,
          reviews: [review(MAINTAINER, 'a', 20, CHANGES)],
          draftedOrReopened: DUE,
        }),
      ],
    }),
    { type: 'feedback', url: `https://github.com/review/${MAINTAINER}/20` },
  ],
  [
    'feedback, linking the first that is unanswered',
    () => ({
      pullRequests: [
        pullRequest({
          reviews: [
            review(MAINTAINER, 'a', DUE, CHANGES),
            review(MAINTAINER, 'a', 1, { body: 'Any update?' }),
          ],
        }),
      ],
    }),
    { type: 'feedback', url: `https://github.com/review/${MAINTAINER}/${DUE}` },
  ],
  [
    'feedback from rtibblesbot that came before a maintainer review',
    () => ({
      pullRequests: [
        pullRequest({
          reviews: [
            review(RTIBBLESBOT_USERNAME, 'a', DUE, { inline: 1 }),
            review(MAINTAINER, 'a', 1, CHANGES),
          ],
          threads: [finding('a', DUE)],
        }),
      ],
    }),
    { type: 'feedback', url: `https://github.com/review/${RTIBBLESBOT_USERNAME}/${DUE}` },
  ],
  [
    'the pull request that ran out last, of two',
    () => ({
      pullRequests: [
        pullRequest({ number: 20, reviews: [review(MAINTAINER, 'a', 20, CHANGES)] }),
        pullRequest({ number: 21, isDraft: true, created: 30, commits: [commit('a', DUE)] }),
      ],
    }),
    { type: 'draft', url: `https://github.com/${OWNER}/${REPO}/pull/21` },
  ],
  [
    'merge conflicts',
    () => ({ pullRequests: [pullRequest({ mergeable: 'CONFLICTING', conflictComment: DUE })] }),
    { type: 'conflicts', url: PULL_REQUEST_URL },
  ],
  [
    'feedback and the merge conflicts that came after it',
    () => ({
      pullRequests: [
        pullRequest({
          reviews: [review(MAINTAINER, 'a', DUE + 1, CHANGES)],
          mergeable: 'CONFLICTING',
          conflictComment: DUE,
        }),
      ],
    }),
    {
      type: 'feedback',
      url: `https://github.com/review/${MAINTAINER}/${DUE + 1}`,
      conflictsUrl: PULL_REQUEST_URL,
    },
  ],
  [
    'the merge conflicts of a draft, whatever was pushed since',
    () => ({
      pullRequests: [
        pullRequest({
          isDraft: true,
          commits: [commit('a', 1)],
          mergeable: 'CONFLICTING',
          conflictComment: DUE,
        }),
      ],
    }),
    { type: 'conflicts', url: PULL_REQUEST_URL },
  ],
];

for (const [name, options, waitingFor] of REMINDED) {
  test(`reminds about ${name}`, async () => {
    const github = fakeGithub(typeof options === 'function' ? options() : options);
    const core = await run(remind, github);

    assert.deepEqual(github.calls.comments, [reminder(waitingFor)]);
    assert.deepEqual(github.calls.unassigned, []);
    assert.deepEqual(core.failed, []);
  });
}

test('a reminder that mentions conflicts names them and links the pull request', () => {
  for (const waitingFor of [
    { type: 'conflicts', url: PULL_REQUEST_URL },
    { type: 'feedback', url: 'https://github.com/review', conflictsUrl: PULL_REQUEST_URL },
  ]) {
    const { body } = reminder(waitingFor);
    assert.match(body, /merge conflicts/);
    assert.ok(body.includes(PULL_REQUEST_URL));
  }
});

test('sends nothing to an assignee the next sweep would keep', async () => {
  const github = fakeGithub({ assigned: { [ASSIGNEE]: DUE - 1 } });
  await run(remind, github);

  assert.deepEqual(github.calls.comments, []);
});

test('sends nothing to an assignee waiting on review, or to a member', async () => {
  for (const options of [
    { pullRequests: [pullRequest()] },
    { pullRequests: [pullRequest({ mergeable: 'MERGEABLE', conflictComment: DUE })] },
    { assigned: { [MAINTAINER]: DUE } },
    { assigned: { [ASSIGNEE]: DUE }, failing: 'membership' },
  ]) {
    const github = fakeGithub(options);
    await run(remind, github);

    assert.deepEqual(github.calls.comments, []);
  }
});

test('reminds each of two inactive assignees', async () => {
  const github = fakeGithub({ assigned: { [ASSIGNEE]: DUE, another: DUE } });
  await run(remind, github);

  assert.deepEqual(github.calls.comments, [
    reminder(NO_PULL_REQUEST),
    reminder(NO_PULL_REQUEST, 'another'),
  ]);
});

test('a second run reminds only the assignee who has no reminder yet', async () => {
  const github = fakeGithub({
    assigned: { [ASSIGNEE]: DUE, another: DUE },
    issueComments: [reminderComment(5)],
  });
  await run(remind, github);

  assert.deepEqual(github.calls.comments, [reminder(NO_PULL_REQUEST, 'another')]);
});

test("last week's reminder does not hide this week's", async () => {
  const github = fakeGithub({
    assigned: { [ASSIGNEE]: DUE },
    issueComments: [reminderComment(7)],
  });
  await run(remind, github);

  assert.deepEqual(github.calls.comments, [reminder(NO_PULL_REQUEST)]);
});

test('sends nothing when the earlier reminders cannot be read', async () => {
  const github = fakeGithub({ assigned: { [ASSIGNEE]: DUE }, failing: 'comments' });
  const core = await run(remind, github);

  assert.deepEqual(github.calls.comments, []);
  assert.equal(core.warnings.length, 1);
});

test('a scheduled run that starts late still names the coming Monday', async t => {
  t.mock.timers.setTime(Date.parse('2026-12-17T20:00:00Z'));
  const github = fakeGithub({ assigned: { [ASSIGNEE]: DUE + 1 } });
  await run(remind, github);

  assert.deepEqual(github.calls.comments, [reminder(NO_PULL_REQUEST)]);
});

test('a reminder sent by hand just before a sweep names the one after, which waits', async t => {
  t.mock.timers.setTime(Date.parse('2026-12-20T23:00:00Z'));
  const reminded = fakeGithub({ assigned: { [ASSIGNEE]: 20 } });
  await run(remind, reminded);
  assert.deepEqual(reminded.calls.comments, [
    reminder(NO_PULL_REQUEST, ASSIGNEE, 'Monday 28 December (UTC)'),
  ]);

  for (const [now, unassigned] of [
    ['2026-12-21T00:01:00Z', []],
    ['2026-12-28T00:01:00Z', [ASSIGNEE]],
  ]) {
    t.mock.timers.setTime(Date.parse(now));
    const sentDaysAgo = (Date.parse(now) - Date.parse('2026-12-20T23:00:00Z')) / MS_PER_DAY;
    const swept = fakeGithub({
      assigned: { [ASSIGNEE]: 20 + sentDaysAgo },
      issueComments: [reminderComment(sentDaysAgo)],
    });
    await run(sweep, swept, 'schedule');
    assert.deepEqual(swept.calls.unassigned, unassigned, now);
  }
});

test('a reminder that fails to post does not stop the others', async () => {
  const github = fakeGithub({
    assigned: { [ASSIGNEE]: DUE },
    issueNumbers: [ISSUE, 11],
    failing: 'comment',
  });
  const core = await run(remind, github);

  assert.deepEqual(
    github.calls.comments.map(c => c.number),
    [11],
  );
  assert.equal(core.warnings.length, 1);
});

test('whenever the clock starts, one reminder goes out on the Thursday before the removal', async t => {
  const HOUR = 60 * 60 * 1000;
  for (let hours = 0; hours < 7 * 24; hours += 5) {
    const assignedAt = THURSDAY + hours * HOUR;
    const reminders = [];
    let removedAt = null;
    for (let week = 0; week < 5 && !removedAt; week++) {
      for (const [script, offset] of [
        [remind, 0],
        [sweep, 4],
      ]) {
        const now = THURSDAY + (week * 7 + offset) * MS_PER_DAY;
        if (now < assignedAt || removedAt) continue;
        t.mock.timers.setTime(now);
        const github = fakeGithub({
          assigned: { [ASSIGNEE]: (now - assignedAt) / MS_PER_DAY },
          issueComments: reminders.map(at => reminderComment((now - at) / MS_PER_DAY)),
        });
        await run(script, github);
        if (script === remind && github.calls.comments.length) reminders.push(now);
        if (github.calls.unassigned.length) removedAt = now;
      }
    }
    assert.deepEqual(reminders, [removedAt - 4 * MS_PER_DAY], `assigned ${hours} hours in`);
  }
});

test('a scheduled sweep that starts late keeps an assignee the reminder left out', async t => {
  const HOUR = 1 / 24;
  const reminded = fakeGithub({ assigned: { [ASSIGNEE]: DUE - HOUR } });
  await run(remind, reminded);
  assert.deepEqual(reminded.calls.comments, []);

  t.mock.timers.setTime(THURSDAY + (4 + 2 * HOUR) * MS_PER_DAY);
  const swept = fakeGithub({
    assigned: { [ASSIGNEE]: DUE + 4 + HOUR },
    issueComments: [reminderComment(DUE)],
  });
  await run(sweep, swept, 'schedule');
  assert.deepEqual(swept.calls.unassigned, []);
});

test('reads the issues on every page, past the pull requests listed with them', async () => {
  const github = fakeGithub({ assigned: { [ASSIGNEE]: DUE } });
  const { data } = await github.rest.issues.listForRepo({});
  const pages = [[{ number: 1, pull_request: {}, assignees: [{ login: ASSIGNEE }] }], data];
  github.rest.issues.listForRepo = async ({ page = 1 }) => ({ data: pages[page - 1] ?? [] });
  const { paginate } = github;
  github.paginate = async (fn, params) =>
    fn === github.rest.issues.listForRepo ? pages.flat() : paginate(fn, params);
  await run(remind, github);

  assert.deepEqual(github.calls.comments, [reminder(NO_PULL_REQUEST)]);
});

test('fails when the issues cannot be listed', async () => {
  const github = fakeGithub();
  github.rest.issues.listForRepo = async () => {
    throw new Error('HTTP 502');
  };
  const core = await run(remind, github);

  assert.equal(core.failed.length, 1);
});
