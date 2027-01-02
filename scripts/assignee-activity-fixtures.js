// Fakes shared by the tests that read assignee activity or merge conflicts

const { setImmediate: nextTurn } = require('node:timers/promises');

const {
  BOT_MESSAGE_MERGE_CONFLICT,
  INACTIVITY_DAYS,
  INACTIVITY_REMINDER_MARKER,
  LE_BOT_USERNAME,
  RTIBBLESBOT_USERNAME,
} = require('./constants');

const OWNER = 'learningequality';
const REPO = 'kolibri';
const ISSUE = 10;
const ISSUE_URL = `https://github.com/${OWNER}/${REPO}/issues/${ISSUE}`;
const ASSIGNEE = 'contributor';
const MAINTAINER = 'maintainer';
const LONG_AGO = INACTIVITY_DAYS * 3;
const OVERDUE = INACTIVITY_DAYS + 1;
const RECENT = INACTIVITY_DAYS - 1;

const daysAgo = days => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

const commit = (oid, days, login = ASSIGNEE) => ({
  commit: { oid, committedDate: daysAgo(days), author: { user: login && { login } } },
});

// inline: new inline comments. replies: replies in existing threads.
const review = (
  login,
  oid,
  days,
  { state = 'COMMENTED', body = '', inline = 0, replies = 0 } = {},
) => ({
  author: { login },
  state,
  body,
  submittedAt: daysAgo(days),
  url: `https://github.com/review/${login}/${days}`,
  commit: oid && { oid },
  comments: {
    nodes: [...Array(inline).fill({ replyTo: null }), ...Array(replies).fill({ replyTo: {} })],
  },
});

// A thread rtibblesbot opened in a review of the given commit, the given days ago
const finding = (oid, days, { label = 'nitpick', resolvedBy = null } = {}) => ({
  isResolved: Boolean(resolvedBy),
  resolvedBy: resolvedBy && { login: resolvedBy },
  comments: {
    nodes: [
      {
        author: { login: RTIBBLESBOT_USERNAME },
        body: `**${label}:** something`,
        originalCommit: { oid },
        // Just before the review made for the same day, which reads the clock separately
        pullRequestReview: { submittedAt: daysAgo(days + 0.001) },
      },
    ],
  },
});

const botComment = (marker, days, login = LE_BOT_USERNAME) => ({
  user: { login },
  body: `${marker} Hi`,
  created_at: daysAgo(days),
});

const pullRequest = ({
  number = 20,
  author = ASSIGNEE,
  state = 'OPEN',
  isDraft = false,
  created = LONG_AGO,
  closed = null,
  commits = [commit('a', LONG_AGO)],
  reviews = [],
  threads = [],
  draftedOrReopened = null,
  mergeable = 'MERGEABLE',
  conflictComment = null,
  reportedBaseMerged = false,
} = {}) => ({
  number,
  url: `https://github.com/${OWNER}/${REPO}/pull/${number}`,
  state,
  isDraft,
  createdAt: daysAgo(created),
  closedAt: closed === null ? null : daysAgo(closed),
  author: { login: author },
  repository: { name: REPO, owner: { login: OWNER } },
  commits: { nodes: commits },
  reviews: { nodes: reviews },
  reviewThreads: { nodes: threads },
  mergeable,
  headRefOid: `head${number}`,
  baseRef: { target: { oid: 'latestBase' } },
  reportedBaseMerged,
  issueComments:
    conflictComment === null
      ? []
      : [
          botComment(
            BOT_MESSAGE_MERGE_CONFLICT(author, 'develop', 'reportedBase'),
            conflictComment,
          ),
        ],
  timelineItems: {
    nodes: draftedOrReopened === null ? [] : [{ createdAt: daysAgo(draftedOrReopened) }],
  },
});

const reminderComment = (days, { assignee = ASSIGNEE, login } = {}) =>
  botComment(INACTIVITY_REMINDER_MARKER(assignee), days, login);

async function runningTimers(t, promise) {
  let isSettled = false;
  const settled = promise.finally(() => (isSettled = true));
  while (!isSettled) {
    await nextTurn();
    t.mock.timers.runAll();
  }
  return settled;
}

const httpError = status => Object.assign(new Error(`HTTP ${status}`), { status });

/**
 * assigned: days since each login was assigned, or a list of them. members: organization members.
 * failing: what to fail, of 'activity', 'pagination', 'membership', 'team', 'close', 'comment' and
 * 'comments'.
 */
function fakeGithub({
  assigned = { [ASSIGNEE]: LONG_AGO },
  pullRequests = [],
  members = [MAINTAINER],
  failing = null,
  issueNumbers = [ISSUE],
  issueComments = [],
} = {}) {
  const calls = { unassigned: [], comments: [], closed: [], teamLookups: 0 };
  const issues = issueNumbers.map(number => ({
    number,
    html_url: `https://github.com/${OWNER}/${REPO}/issues/${number}`,
    // Other people's comments keep the issue itself active
    updated_at: daysAgo(0),
    assignees: Object.keys(assigned).map(login => ({ login })),
  }));
  return {
    calls,
    paginate: async (fn, params) => (await fn(params)).data,
    graphql: async (query, variables) => {
      if (failing === 'activity') throw httpError(502);
      if (query.includes('issue(number')) {
        return {
          repository: {
            issue: {
              timelineItems: {
                nodes: Object.entries(assigned).flatMap(([login, days]) =>
                  [].concat(days).map(day => ({ createdAt: daysAgo(day), assignee: { login } })),
                ),
              },
              closedByPullRequestsReferences: {
                pageInfo: { hasNextPage: failing === 'pagination' },
                nodes: pullRequests,
              },
            },
          },
        };
      }
      return { repository: { pullRequest: pullRequests.find(p => p.number === variables.number) } };
    },
    rest: {
      repos: {
        get: async () => ({ data: { owner: { login: OWNER } } }),
        compareCommitsWithBasehead: async ({ basehead }) => {
          const { reportedBaseMerged } = pullRequests.find(
            ({ headRefOid }) => basehead === `reportedBase...${headRefOid}`,
          );
          return { data: { behind_by: reportedBaseMerged ? 0 : 1 } };
        },
      },
      orgs: {
        getMembershipForUser: async ({ username }) => {
          if (failing === 'membership') throw httpError(500);
          if (!members.includes(username)) throw httpError(404);
          return { data: { state: 'active' } };
        },
      },
      teams: {
        getMembershipForUserInOrg: async ({ username }) => {
          calls.teamLookups++;
          if (failing === 'team') throw httpError(500);
          if (username !== MAINTAINER) throw httpError(404);
          return { data: { state: 'active' } };
        },
      },
      issues: {
        listForRepo: async ({ labels }) => ({ data: labels ? [] : issues }),
        removeAssignees: async ({ assignees }) => calls.unassigned.push(...assignees),
        listComments: async ({ issue_number, since }) => {
          if (failing === 'comments') throw httpError(500);
          const comments =
            pullRequests.find(p => p.number === issue_number)?.issueComments ?? issueComments;
          return { data: comments.filter(c => !since || c.created_at >= since) };
        },
        createComment: async ({ issue_number, body }) => {
          if (failing === 'comment' && issue_number === ISSUE) throw httpError(500);
          calls.comments.push({ number: issue_number, body });
          return { data: { html_url: 'https://github.com/comment' } };
        },
      },
      pulls: {
        update: async ({ pull_number, state }) => {
          if (failing === 'close') throw httpError(403);
          calls.closed.push({ number: pull_number, state });
          const closing = pullRequests.find(p => p.number === pull_number);
          Object.assign(closing, { state: 'CLOSED', closedAt: daysAgo(0) });
        },
      },
    },
  };
}

const CHANGES = { state: 'CHANGES_REQUESTED', body: 'Please fix' };

module.exports = {
  ASSIGNEE,
  CHANGES,
  ISSUE,
  ISSUE_URL,
  LONG_AGO,
  MAINTAINER,
  OVERDUE,
  OWNER,
  RECENT,
  REPO,
  commit,
  daysAgo,
  fakeGithub,
  finding,
  pullRequest,
  reminderComment,
  review,
  runningTimers,
};
