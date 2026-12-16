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
  review,
} = require('./assignee-activity-fixtures');
const {
  BOT_MESSAGE_INACTIVITY_REMINDER,
  INACTIVITY_REMINDER_MARKER,
  LE_BOT_USERNAME,
  RTIBBLESBOT_USERNAME,
} = require('./constants');

const THURSDAY = Date.parse('2026-12-17T00:01:00Z');
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DUE = 10;

test.beforeEach(t => t.mock.timers.enable({ apis: ['Date'], now: THURSDAY }));

async function run(script, github) {
  const core = {
    warnings: [],
    failed: [],
    info() {},
    warning: message => core.warnings.push(message),
    setOutput() {},
    setFailed: message => core.failed.push(message),
  };
  const context = {
    repo: { owner: OWNER, repo: REPO },
    payload: { repository: { full_name: `${OWNER}/${REPO}` } },
  };
  await script({ github, context, core });
  return core;
}

const reminder = (waitingFor, login = ASSIGNEE) => ({
  number: ISSUE,
  body: BOT_MESSAGE_INACTIVITY_REMINDER(login, waitingFor, 'Monday 21 December'),
});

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

test('sends nothing to an assignee the next sweep would keep', async () => {
  const github = fakeGithub({ assigned: { [ASSIGNEE]: DUE - 1 } });
  await run(remind, github);

  assert.deepEqual(github.calls.comments, []);
});

test('sends nothing to an assignee waiting on review, or to a member', async () => {
  for (const options of [
    { pullRequests: [pullRequest()] },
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
    issueComments: [
      { user: { login: LE_BOT_USERNAME }, body: INACTIVITY_REMINDER_MARKER(ASSIGNEE) },
    ],
  });
  await run(remind, github);

  assert.deepEqual(github.calls.comments, [reminder(NO_PULL_REQUEST, 'another')]);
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
        const github = fakeGithub({ assigned: { [ASSIGNEE]: (now - assignedAt) / MS_PER_DAY } });
        await run(script, github);
        if (script === remind && github.calls.comments.length) reminders.push(now);
        if (github.calls.unassigned.length) removedAt = now;
      }
    }
    assert.deepEqual(reminders, [removedAt - 4 * MS_PER_DAY], `assigned ${hours} hours in`);
  }
});
