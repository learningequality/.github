// See docs/community-automations.md

const { BOT_USERNAMES, RTIBBLESBOT_USERNAME } = require('./constants');
const { isMaintainer } = require('./utils');

const ISSUE_QUERY = `
  query ($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      issue(number: $number) {
        timelineItems(itemTypes: [ASSIGNED_EVENT], last: 100) {
          nodes {
            ... on AssignedEvent {
              createdAt
              assignee {
                ... on Actor {
                  login
                }
              }
            }
          }
        }
        closedByPullRequestsReferences(first: 100, includeClosedPrs: true) {
          pageInfo {
            hasNextPage
          }
          nodes {
            number
            url
            state
            isDraft
            closedAt
            author {
              login
            }
            repository {
              name
              owner {
                login
              }
            }
          }
        }
      }
    }
  }`;

const PULL_REQUEST_QUERY = `
  query ($owner: String!, $repo: String!, $number: Int!) {
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        createdAt
        timelineItems(itemTypes: [CONVERT_TO_DRAFT_EVENT, REOPENED_EVENT], last: 1) {
          nodes {
            ... on ConvertToDraftEvent {
              createdAt
            }
            ... on ReopenedEvent {
              createdAt
            }
          }
        }
        commits(last: 100) {
          nodes {
            commit {
              oid
              committedDate
              author {
                user {
                  login
                }
              }
            }
          }
        }
        reviews(last: 100) {
          nodes {
            author {
              login
            }
            state
            body
            submittedAt
            commit {
              oid
            }
            comments(first: 50) {
              nodes {
                replyTo {
                  id
                }
              }
            }
          }
        }
        reviewThreads(last: 100) {
          nodes {
            isResolved
            resolvedBy {
              login
            }
            comments(first: 1) {
              nodes {
                author {
                  login
                }
                body
                originalCommit {
                  oid
                }
                pullRequestReview {
                  submittedAt
                }
              }
            }
          }
        }
      }
    }
  }`;

const PRAISE = /^\s*\*\*praise\b/i;

// A finding rtibblesbot could not tie to a line of the diff is only in the body of its review. Its
// label opens the line, or follows the location: "- **file.js:12** — **nitpick (open):** …"
const FINDING_IN_BODY = new RegExp(
  [
    /^[ \t]*(?:[-*] +|\d+\. +)?/,
    /(?:(?:\*\*[^*\n]+\*\*|`[^`\n]+`) +[—–-] +)?/,
    /\*\*(?:blocking|suggestion|nitpick|pre-existing)(?=:|\*\*| [(/—–-])/,
    /(?![ \t:*—–-]*none\b)/,
  ]
    .map(({ source }) => source)
    .join(''),
  'im',
);

const isSame = (login, other) => login?.toLowerCase() === other.toLowerCase();

const latest = dates => new Date(Math.max(...dates.map(date => new Date(date).getTime())));

const isBotLogin = login => login.endsWith('[bot]') || BOT_USERNAMES.includes(login);

/**
 * Whether the assignee pushed a commit after the given one. If that one is no longer in the
 * pull request, a later push replaced it, and every commit counts.
 */
function hasLaterCommit(pullRequest, oid) {
  const oids = pullRequest.commits.nodes.map(({ commit }) => commit.oid);
  const index = oids.indexOf(oid);
  return pullRequest.assigneeCommits.some(commit => oids.indexOf(commit.oid) > index);
}

/**
 * When rtibblesbot raised each finding that is still open, praise aside. A finding the assignee
 * resolved themselves stays open until they push a commit.
 */
function openFindings(pullRequest, assignee) {
  return pullRequest.reviewThreads.nodes
    .filter(({ isResolved, resolvedBy, comments }) => {
      const [comment] = comments.nodes;
      if (!isSame(comment?.author?.login, RTIBBLESBOT_USERNAME) || PRAISE.test(comment.body)) {
        return false;
      }
      return (
        !isResolved ||
        (isSame(resolvedBy?.login, assignee) &&
          !hasLaterCommit(pullRequest, comment.originalCommit?.oid))
      );
    })
    .map(({ comments }) => new Date(comments.nodes[0].pullRequestReview.submittedAt));
}

/**
 * Reads how long assignees have gone without progress. The measure is their commits: comments,
 * theirs or anyone else's, change nothing.
 */
module.exports = ({ github, context }) => {
  const maintainers = new Map();

  const isKnownMaintainer = async login => {
    if (!maintainers.has(login)) {
      maintainers.set(login, await isMaintainer(login, { github, context }));
    }
    return maintainers.get(login);
  };

  /**
   * The commits that count as the assignee's progress: all but those of maintainers and bots.
   * Contributors also commit from a second account, or with an email that matches no account.
   */
  async function getAssigneeCommits(pullRequest, assignee) {
    const commits = [];
    for (const { commit } of pullRequest.commits.nodes) {
      const login = commit.author?.user?.login;
      if (
        !login ||
        isSame(login, assignee) ||
        !(isBotLogin(login) || (await isKnownMaintainer(login)))
      ) {
        commits.push(commit);
      }
    }
    return commits;
  }

  /**
   * When the first feedback the assignee has not answered was given, or null when they are
   * waiting on us.
   */
  async function unansweredSince(pullRequest, assignee) {
    const findings = openFindings(pullRequest, assignee);
    let maintainerSince = null;
    let botSince = null;
    for (const review of pullRequest.reviews.nodes) {
      const submittedAt = new Date(review.submittedAt);
      const isBot = isSame(review.author?.login, RTIBBLESBOT_USERNAME);
      if (
        (!isBot && review.state === 'DISMISSED') ||
        hasLaterCommit(pullRequest, review.commit?.oid)
      ) {
        continue;
      }

      if (isBot) {
        const asksForChanges =
          review.state === 'CHANGES_REQUESTED' ||
          FINDING_IN_BODY.test(review.body) ||
          findings.some(raisedAt => raisedAt <= submittedAt);
        if (asksForChanges) {
          botSince = botSince ?? submittedAt;
        } else if (review.body) {
          // A review that leaves nothing open answers the bot's earlier ones, not a maintainer's.
          // One without a body is only a reply in a thread.
          botSince = null;
        }
      } else if (review.author && (await isKnownMaintainer(review.author.login))) {
        const hasNewComments = review.comments.nodes.some(({ replyTo }) => !replyTo);
        if (review.state === 'APPROVED' && !hasNewComments) {
          maintainerSince = null;
          botSince = null;
          continue;
        }
        // A review with neither a body nor a new comment is a reply in an existing thread
        if (review.state === 'CHANGES_REQUESTED' || hasNewComments || review.body) {
          maintainerSince = maintainerSince ?? submittedAt;
        }
      }
    }
    if (maintainerSince && botSince) {
      return maintainerSince < botSince ? maintainerSince : botSince;
    }
    return maintainerSince ?? botSince;
  }

  async function pullRequestClock({ number, isDraft, repository }, assignee) {
    const data = await github.graphql(PULL_REQUEST_QUERY, {
      owner: repository.owner.login,
      repo: repository.name,
      number,
    });
    const pullRequest = {
      ...data.repository.pullRequest,
      assigneeCommits: await getAssigneeCommits(data.repository.pullRequest, assignee),
    };
    if (!isDraft) {
      return unansweredSince(pullRequest, assignee);
    }
    return latest([
      pullRequest.createdAt,
      ...pullRequest.timelineItems.nodes.map(({ createdAt }) => createdAt),
      ...pullRequest.assigneeCommits.map(({ committedDate }) => committedDate),
    ]);
  }

  /**
   * Returns { startedAt, openPullRequests } for an assignee of an issue. startedAt is when their
   * inactivity clock started, or null while they are waiting on us. openPullRequests are their own
   * open pull requests that close the issue. Throws when the activity cannot be read.
   */
  async function getClock(owner, repo, issueNumber, assignee) {
    const { repository } = await github.graphql(ISSUE_QUERY, { owner, repo, number: issueNumber });
    const { timelineItems, closedByPullRequestsReferences: linked } = repository.issue;
    const assignments = timelineItems.nodes.filter(event =>
      isSame(event.assignee?.login, assignee),
    );
    if (!assignments.length) {
      throw new Error('the assignment date is not in the timeline');
    }
    if (linked.pageInfo.hasNextPage) {
      throw new Error('too many linked pull requests');
    }
    const assignedAt = latest(assignments.map(({ createdAt }) => createdAt));

    const pullRequests = linked.nodes.filter(({ author }) => isSame(author?.login, assignee));
    const openPullRequests = pullRequests.filter(({ state }) => state === 'OPEN');
    if (!openPullRequests.length) {
      const closed = pullRequests.map(({ closedAt }) => closedAt);
      return { startedAt: latest([assignedAt, ...closed]), openPullRequests };
    }

    const clocks = [];
    for (const pullRequest of openPullRequests) {
      clocks.push(await pullRequestClock(pullRequest, assignee));
    }
    const startedAt = clocks.includes(null) ? null : latest([assignedAt, ...clocks]);
    return { startedAt, openPullRequests };
  }

  return { getClock };
};
