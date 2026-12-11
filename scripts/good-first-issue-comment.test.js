const test = require('node:test');
const assert = require('node:assert/strict');

const goodFirstIssueComment = require('./good-first-issue-comment');
const {
  LE_BOT_USERNAME,
  ISSUE_LABEL_HELP_WANTED,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ASSIGN_GUIDANCE_MARKER,
  MIN_MERGED_PULL_REQUESTS,
  BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE,
  BOT_MESSAGE_HELP_WANTED_GUIDANCE,
} = require('./constants');

// labels: the issue's labels now, or null to make the lookup fail.
// existing: the issue's current comments, as { id, login, body }.
function fakeGithub(labels, existing = []) {
  const calls = { addLabels: [], comments: [], deleted: [] };
  return {
    calls,
    paginate: async (fn, params) => fn(params),
    rest: {
      issues: {
        listLabelsOnIssue: async () => {
          if (labels === null) {
            throw new Error('Server Error');
          }
          return labels.map(name => ({ name }));
        },
        listComments: async () =>
          existing.map(c => ({ id: c.id, user: { login: c.login }, body: c.body })),
        deleteComment: async ({ comment_id }) => {
          calls.deleted.push(comment_id);
        },
        addLabels: async ({ labels }) => {
          calls.addLabels.push(labels);
        },
        createComment: async ({ body }) => {
          calls.comments.push(body);
          return { data: { html_url: 'https://github.com/learningequality/kolibri/issues/7#c1' } };
        },
      },
    },
  };
}

function fakeContext(labels) {
  return {
    repo: { owner: 'learningequality', repo: 'kolibri' },
    payload: { issue: { number: 7, labels: labels.map(name => ({ name })) } },
  };
}

const core = { info() {}, warning() {}, setFailed: message => assert.fail(message) };

test('good first issue without help wanted adds help wanted and posts nothing', async () => {
  const github = fakeGithub(['Good First Issue']);
  await goodFirstIssueComment({
    github,
    context: fakeContext(['Good First Issue']),
    core,
  });

  assert.deepEqual(github.calls.addLabels, [[ISSUE_LABEL_HELP_WANTED]]);
  assert.deepEqual(github.calls.comments, []);
});

test('good first issue with help wanted posts the guidance', async () => {
  const github = fakeGithub([ISSUE_LABEL_GOOD_FIRST_ISSUE, ISSUE_LABEL_HELP_WANTED]);
  await goodFirstIssueComment({
    github,
    context: fakeContext([ISSUE_LABEL_GOOD_FIRST_ISSUE, ISSUE_LABEL_HELP_WANTED]),
    core,
  });

  assert.deepEqual(github.calls.addLabels, []);
  assert.equal(github.calls.comments.length, 1);
  assert.match(github.calls.comments[0], new RegExp(ASSIGN_GUIDANCE_MARKER));
});

test('help wanted alone posts guidance stating the merge rule', async () => {
  const github = fakeGithub([ISSUE_LABEL_HELP_WANTED]);
  await goodFirstIssueComment({
    github,
    context: fakeContext([ISSUE_LABEL_HELP_WANTED]),
    core,
  });

  assert.deepEqual(github.calls.addLabels, []);
  assert.deepEqual(github.calls.comments, [BOT_MESSAGE_HELP_WANTED_GUIDANCE]);
  assert.match(
    BOT_MESSAGE_HELP_WANTED_GUIDANCE,
    new RegExp(`${MIN_MERGED_PULL_REQUESTS} or more merged pull requests`),
  );
  assert.match(BOT_MESSAGE_HELP_WANTED_GUIDANCE, new RegExp(ASSIGN_GUIDANCE_MARKER));
});

test('adding good first issue replaces the help wanted guidance', async () => {
  const github = fakeGithub(
    [ISSUE_LABEL_HELP_WANTED, ISSUE_LABEL_GOOD_FIRST_ISSUE],
    [{ id: 9, login: LE_BOT_USERNAME, body: BOT_MESSAGE_HELP_WANTED_GUIDANCE }],
  );
  await goodFirstIssueComment({
    github,
    context: fakeContext([ISSUE_LABEL_HELP_WANTED, ISSUE_LABEL_GOOD_FIRST_ISSUE]),
    core,
  });

  assert.deepEqual(github.calls.deleted, [9]);
  assert.deepEqual(github.calls.comments, [BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE]);
});

test('a run for an older label event posts guidance for the current labels', async () => {
  const github = fakeGithub([ISSUE_LABEL_HELP_WANTED, ISSUE_LABEL_GOOD_FIRST_ISSUE]);
  await goodFirstIssueComment({
    github,
    context: fakeContext([ISSUE_LABEL_HELP_WANTED]),
    core,
  });

  assert.deepEqual(github.calls.comments, [BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE]);
});

test('an issue with neither label gets no guidance', async () => {
  const github = fakeGithub(['bug']);
  await goodFirstIssueComment({ github, context: fakeContext(['bug']), core });

  assert.deepEqual(github.calls.addLabels, []);
  assert.deepEqual(github.calls.comments, []);
});

test('a failed label lookup falls back to the event labels', async () => {
  const github = fakeGithub(null);
  await goodFirstIssueComment({
    github,
    context: fakeContext([ISSUE_LABEL_HELP_WANTED]),
    core,
  });

  assert.deepEqual(github.calls.comments, [BOT_MESSAGE_HELP_WANTED_GUIDANCE]);
});
