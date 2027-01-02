const test = require('node:test');
const assert = require('node:assert/strict');

const alertOnConflicts = require('./merge-conflict-alert');
const {
  ASSIGNEE,
  MAINTAINER,
  OWNER,
  REPO,
  runningTimers,
} = require('./assignee-activity-fixtures');
const {
  BOT_MESSAGE_MERGE_CONFLICT,
  LABEL_MERGE_CONFLICT,
  LE_BOT_USERNAME,
  MERGE_CONFLICT_MARKER,
} = require('./constants');

const alert = baseOid => BOT_MESSAGE_MERGE_CONFLICT(ASSIGNEE, 'develop', baseOid);

test.beforeEach(t => t.mock.timers.enable({ apis: ['setTimeout'] }));

/**
 * One pull request, whose labels and comments the runs change. mergeable: the state that each read
 * gives, or a list of what successive reads give. base: the latest commit of the base branch.
 * merged: the commits of the base branch that the pull request contains. failing: 'delete' fails
 * every deletion.
 */
function fakeRepository(
  t,
  { author = ASSIGNEE, type = 'User', draft = false, mergeable = 'CONFLICTING' } = {},
) {
  const state = {
    mergeable,
    draft,
    base: 'base1',
    merged: [],
    labels: [],
    comments: [],
    failing: null,
  };
  let nextId = 1;
  const github = {
    paginate: async (fn, params) => (await fn(params)).data,
    graphql: async () => {
      const value = Array.isArray(state.mergeable) ? state.mergeable.shift() : state.mergeable;
      return {
        repository: {
          pullRequest: {
            mergeable: value,
            headRefOid: 'head',
            baseRef: { target: { oid: state.base } },
          },
        },
      };
    },
    rest: {
      pulls: {
        list: async () => ({
          data: [
            {
              number: 20,
              draft: state.draft,
              user: { login: author, type },
              author_association: 'CONTRIBUTOR',
              base: { ref: 'develop' },
              labels: state.labels.map(name => ({ name })),
            },
          ],
        }),
      },
      repos: {
        compareCommitsWithBasehead: async ({ basehead }) => {
          const [base, head] = basehead.split('...');
          assert.equal(head, 'head');
          return { data: { behind_by: state.merged.includes(base) ? 0 : 1 } };
        },
      },
      teams: {
        getMembershipForUserInOrg: async ({ username }) => {
          if (username !== MAINTAINER) throw Object.assign(new Error('404'), { status: 404 });
          return { data: { state: 'active' } };
        },
      },
      issues: {
        addLabels: async ({ labels }) => state.labels.push(...labels),
        removeLabel: async ({ name }) => {
          state.labels = state.labels.filter(label => label !== name);
        },
        listComments: async () => ({ data: state.comments }),
        createComment: async ({ body }) => {
          state.comments.push({ id: nextId++, user: { login: LE_BOT_USERNAME }, body });
          return { data: { html_url: 'https://github.com/comment' } };
        },
        deleteComment: async ({ comment_id }) => {
          if (state.failing === 'delete') throw new Error('502');
          state.comments = state.comments.filter(({ id }) => id !== comment_id);
        },
      },
    },
  };
  const run = async (changes = {}) => {
    Object.assign(state, changes);
    const core = { failed: [], info() {}, warning() {}, setFailed: m => core.failed.push(m) };
    const context = { repo: { owner: OWNER, repo: REPO } };
    await runningTimers(t, alertOnConflicts({ github, context, core }));
    assert.deepEqual(core.failed, []);
    return { labels: state.labels, comments: state.comments.map(({ body }) => body) };
  };
  return { state, run };
}

const CLEAR = { labels: [], comments: [] };
const LABELLED = { labels: [LABEL_MERGE_CONFLICT], comments: [] };
const ALERTED = { labels: [LABEL_MERGE_CONFLICT], comments: [alert('base1')] };

test('labels on the first conflicted run, and comments once from the second', async t => {
  const { run } = fakeRepository(t);

  assert.deepEqual(await run(), LABELLED);
  assert.deepEqual(await run(), ALERTED);
  assert.deepEqual(await run(), ALERTED);
});

test('conflicts resolved before the second run lose the label without a comment', async t => {
  const { run } = fakeRepository(t);

  assert.deepEqual(await run(), LABELLED);
  assert.deepEqual(await run({ mergeable: 'MERGEABLE' }), CLEAR);
});

test('conflicts that come back after being resolved send a new comment', async t => {
  const { state, run } = fakeRepository(t);
  await run();
  await run();
  const [{ id }] = state.comments;

  assert.deepEqual(await run({ mergeable: 'MERGEABLE' }), CLEAR);
  assert.deepEqual(await run({ mergeable: 'CONFLICTING' }), LABELLED);
  assert.deepEqual(await run(), ALERTED);
  assert.notEqual(state.comments[0].id, id);
});

test('conflicts resolved and back between two runs count as new ones', async t => {
  const { run } = fakeRepository(t);
  await run();
  await run();

  assert.deepEqual(await run({ base: 'base2', merged: ['base1'] }), LABELLED);
  const alertedAgain = { ...LABELLED, comments: [alert('base2')] };
  assert.deepEqual(await run(), alertedAgain);
  assert.deepEqual(await run(), alertedAgain);
  assert.deepEqual(await run({ draft: true, base: 'base3', merged: ['base1', 'base2'] }), CLEAR);
});

test('a state that stays UNKNOWN changes nothing', async t => {
  const { run } = fakeRepository(t);

  assert.deepEqual(await run({ mergeable: 'UNKNOWN' }), CLEAR);
  await run({ mergeable: 'CONFLICTING' });
  assert.deepEqual(await run({ mergeable: 'UNKNOWN' }), LABELLED);
  await run({ mergeable: 'CONFLICTING' });
  assert.deepEqual(await run({ mergeable: 'UNKNOWN' }), ALERTED);
});

test('a state that is UNKNOWN at first is read again', async t => {
  const { run } = fakeRepository(t, { mergeable: ['UNKNOWN', 'CONFLICTING'] });

  assert.deepEqual(await run(), LABELLED);
});

test('drafts, maintainers and bots get neither label nor comment', async t => {
  for (const options of [
    { draft: true },
    { author: MAINTAINER },
    { author: 'some-app[bot]', type: 'Bot' },
  ]) {
    const { run } = fakeRepository(t, options);
    await run();

    assert.deepEqual(await run(), CLEAR, JSON.stringify(options));
  }
});

test('an alerted pull request turned into a draft is cleared once resolved', async t => {
  const { run } = fakeRepository(t);
  await run();
  await run();

  assert.deepEqual(await run({ draft: true }), ALERTED);
  assert.deepEqual(await run({ mergeable: 'MERGEABLE' }), CLEAR);
});

test('a comment that fails to delete keeps the label, so the next run tries again', async t => {
  const { run } = fakeRepository(t);
  await run();
  await run();

  assert.deepEqual(await run({ mergeable: 'MERGEABLE', failing: 'delete' }), ALERTED);
  assert.deepEqual(await run({ failing: null }), CLEAR);
});

test('a comment left behind when someone removed the label does not hide new conflicts', async t => {
  const { state, run } = fakeRepository(t);
  state.comments.push({ id: 0, user: { login: LE_BOT_USERNAME }, body: MERGE_CONFLICT_MARKER });

  assert.deepEqual(await run(), LABELLED);
});

test('a comment left behind when someone removed the label goes once resolved', async t => {
  for (const draft of [false, true]) {
    const { state, run } = fakeRepository(t, { draft, mergeable: 'MERGEABLE' });
    state.comments.push({ id: 0, user: { login: LE_BOT_USERNAME }, body: MERGE_CONFLICT_MARKER });

    assert.deepEqual(await run(), CLEAR, `draft: ${draft}`);
  }
});
