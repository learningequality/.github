const test = require('node:test');
const assert = require('node:assert/strict');

const goodFirstIssueComment = require('./good-first-issue-comment');
const {
  ISSUE_LABEL_HELP_WANTED,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ASSIGN_GUIDANCE_MARKER,
} = require('./constants');

function fakeGithub() {
  const calls = { addLabels: [], comments: [] };
  return {
    calls,
    paginate: async () => [],
    rest: {
      issues: {
        listComments: async () => ({ data: [] }),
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
  const github = fakeGithub();
  await goodFirstIssueComment({
    github,
    context: fakeContext(['Good First Issue']),
    core,
  });

  assert.deepEqual(github.calls.addLabels, [[ISSUE_LABEL_HELP_WANTED]]);
  assert.deepEqual(github.calls.comments, []);
});

test('good first issue with help wanted posts the guidance', async () => {
  const github = fakeGithub();
  await goodFirstIssueComment({
    github,
    context: fakeContext([ISSUE_LABEL_GOOD_FIRST_ISSUE, ISSUE_LABEL_HELP_WANTED]),
    core,
  });

  assert.deepEqual(github.calls.addLabels, []);
  assert.equal(github.calls.comments.length, 1);
  assert.match(github.calls.comments[0], new RegExp(ASSIGN_GUIDANCE_MARKER));
});

test('help wanted alone does nothing', async () => {
  const github = fakeGithub();
  await goodFirstIssueComment({
    github,
    context: fakeContext([ISSUE_LABEL_HELP_WANTED]),
    core,
  });

  assert.deepEqual(github.calls.addLabels, []);
  assert.deepEqual(github.calls.comments, []);
});
