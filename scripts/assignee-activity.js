// See docs/community-automations.md

const { RTIBBLESBOT_USERNAME } = require('./constants');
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

const isSame = (login, other) => login?.toLowerCase() === other.toLowerCase();

const latest = dates => new Date(Math.max(...dates.map(date => new Date(date).getTime())));

// A commit whose email matches no GitHub account has no user: count it for the assignee.
function assigneeCommits(pullRequest, assignee) {
  return pullRequest.commits.nodes
    .map(({ commit }) => commit)
    .filter(({ author }) => !author?.user || isSame(author.user.login, assignee));
}

/**
 * Whether the assignee pushed a commit after the given one. If that one is no longer in the
 * pull request, a later push replaced it, and every commit counts.
 */
function hasLaterCommit(pullRequest, oid, assignee) {
  const oids = pullRequest.commits.nodes.map(({ commit }) => commit.oid);
  const index = oids.indexOf(oid);
  return assigneeCommits(pullRequest, assignee).some(commit => oids.indexOf(commit.oid) > index);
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
          !hasLaterCommit(pullRequest, comment.originalCommit?.oid, assignee))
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

  // rtibblesbot is in a maintainer team too, but its reviews are read differently
  const isMaintainerReview = async ({ author }) => {
    const login = author?.login;
    if (!login || isSame(login, RTIBBLESBOT_USERNAME)) {
      return false;
    }
    if (!maintainers.has(login)) {
      maintainers.set(login, await isMaintainer(login, { github, context }));
    }
    return maintainers.get(login);
  };

  /**
   * When the first feedback the assignee has not answered was given, or null when they are
   * waiting on us.
   */
  async function unansweredSince(pullRequest, assignee) {
    const findings = openFindings(pullRequest, assignee);
    let since = null;
    for (const review of pullRequest.reviews.nodes) {
      const submittedAt = new Date(review.submittedAt);
      const isBot = isSame(review.author?.login, RTIBBLESBOT_USERNAME);
      if (
        (!isBot && review.state === 'DISMISSED') ||
        hasLaterCommit(pullRequest, review.commit?.oid, assignee)
      ) {
        continue;
      }

      let asksForChanges;
      if (isBot) {
        asksForChanges =
          review.state === 'CHANGES_REQUESTED' ||
          findings.some(raisedAt => raisedAt <= submittedAt);
      } else if (await isMaintainerReview(review)) {
        const hasNewComments = review.comments.nodes.some(({ replyTo }) => !replyTo);
        if (review.state === 'APPROVED' && !hasNewComments) {
          since = null;
          continue;
        }
        // A review with neither a body nor a new comment is a reply in an existing thread
        asksForChanges =
          review.state === 'CHANGES_REQUESTED' || hasNewComments || Boolean(review.body);
      }
      if (asksForChanges) {
        since = since ?? submittedAt;
      }
    }
    return since;
  }

  async function pullRequestClock({ number, isDraft, repository }, assignee) {
    const data = await github.graphql(PULL_REQUEST_QUERY, {
      owner: repository.owner.login,
      repo: repository.name,
      number,
    });
    const { pullRequest } = data.repository;
    if (!isDraft) {
      return unansweredSince(pullRequest, assignee);
    }
    return latest([
      pullRequest.createdAt,
      ...pullRequest.timelineItems.nodes.map(({ createdAt }) => createdAt),
      ...assigneeCommits(pullRequest, assignee).map(({ committedDate }) => committedDate),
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
