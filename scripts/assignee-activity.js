// See docs/community-automations.md

const { BOT_USERNAMES, INACTIVITY_DAYS, RTIBBLESBOT_USERNAME } = require('./constants');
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
            url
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

async function getAllIssues(github, owner, repo) {
  const allIssues = [];
  let page = 1;
  const perPage = 100;

  // eslint-disable-next-line no-constant-condition
  while (true) {
    //console.log(`Fetching page ${page} of issues...`);

    try {
      const response = await github.rest.issues.listForRepo({
        owner,
        repo,
        state: 'open',
        per_page: perPage,
        page: page,
        filter: 'all',
        pulls: false,
      });

      const issues = response.data.filter(issue => !issue.pull_request);

      if (issues.length === 0) {
        break; // No more issues to fetch
      }

      allIssues.push(...issues);
      //console.log(`Fetched ${issues.length} issues (excluding PRs) from page ${page}`);

      if (issues.length < perPage) {
        break; // Last page has fewer items than perPage
      }

      page++;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error(`Error fetching issues page ${page}:`, error);
      break;
    }
  }

  //console.log(`Total issues fetched (excluding PRs): ${allIssues.length}`);
  return allIssues;
}

/**
 * Whether the user is the repository owner or an organization member. Throws when that cannot be
 * established, so that a failed lookup never unassigns a member.
 */
async function isMember(owner, username, github) {
  if (username === owner) {
    return true;
  }
  try {
    await github.rest.orgs.getMembershipForUser({ org: owner, username });
    return true;
  } catch (error) {
    if (error.status === 404) {
      return false;
    }
    throw error;
  }
}

/**
 * Reads how long assignees have gone without progress. The measure is their commits: comments,
 * theirs or anyone else's, change nothing.
 */
function activityReader({ github, context }) {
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
   * The first review with feedback the assignee has not answered, or null when they are waiting
   * on us.
   */
  async function firstUnansweredReview(pullRequest, assignee) {
    const findings = openFindings(pullRequest, assignee);
    let maintainerReview = null;
    let botReview = null;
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
          findings.some(raisedAt => raisedAt <= submittedAt);
        // A review that leaves nothing open answers the bot's earlier ones, not a maintainer's
        botReview = asksForChanges ? (botReview ?? review) : null;
      } else if (review.author && (await isKnownMaintainer(review.author.login))) {
        const hasNewComments = review.comments.nodes.some(({ replyTo }) => !replyTo);
        if (review.state === 'APPROVED' && !hasNewComments) {
          maintainerReview = null;
          botReview = null;
          continue;
        }
        // A review with neither a body nor a new comment is a reply in an existing thread
        if (review.state === 'CHANGES_REQUESTED' || hasNewComments || review.body) {
          maintainerReview = maintainerReview ?? review;
        }
      }
    }
    const [first = null] = [maintainerReview, botReview]
      .filter(Boolean)
      .sort((a, b) => new Date(a.submittedAt) - new Date(b.submittedAt));
    return first;
  }

  async function pullRequestClock({ number, url, isDraft, repository }, assignee) {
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
      const review = await firstUnansweredReview(pullRequest, assignee);
      return (
        review && {
          startedAt: new Date(review.submittedAt),
          waitingFor: { type: 'feedback', url: review.url },
        }
      );
    }
    const startedAt = latest([
      pullRequest.createdAt,
      ...pullRequest.timelineItems.nodes.map(({ createdAt }) => createdAt),
      ...pullRequest.assigneeCommits.map(({ committedDate }) => committedDate),
    ]);
    return { startedAt, waitingFor: { type: 'draft', url } };
  }

  /**
   * Returns { startedAt, waitingFor, openPullRequests } for an assignee of an issue. startedAt is
   * when their inactivity clock started, or null while they are waiting on us. waitingFor is what
   * they have to act on: a type, 'feedback', 'draft' or 'pullRequest', and its URL.
   * openPullRequests are their own open pull requests that close the issue. Throws when the
   * activity cannot be read.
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
      return {
        startedAt: latest([assignedAt, ...closed]),
        waitingFor: { type: 'pullRequest', url: null },
        openPullRequests,
      };
    }

    const clocks = [];
    for (const pullRequest of openPullRequests) {
      clocks.push(await pullRequestClock(pullRequest, assignee));
    }
    if (clocks.includes(null)) {
      return { startedAt: null, waitingFor: null, openPullRequests };
    }
    const last = clocks.reduce((a, b) => (b.startedAt > a.startedAt ? b : a));
    return {
      startedAt: latest([assignedAt, last.startedAt]),
      waitingFor: last.waitingFor,
      openPullRequests,
    };
  }

  return { getClock };
}

/**
 * Finds the assignees who will have gone INACTIVITY_DAYS without progress at the given time, now
 * unless told otherwise. Returns a list of { issue, inactive }, where inactive holds the login and
 * the clock of each. Members are exempt, and an assignee whose clock cannot be read is skipped.
 *
 * It reads every clock before the caller acts: closing a pull request restarts the clock of any
 * other issue it is linked to.
 */
async function findInactiveAssignees(owner, repo, { github, context, core }, at = Date.now()) {
  const thresholdMs = INACTIVITY_DAYS * 24 * 60 * 60 * 1000;
  const { getClock } = activityReader({ github, context });
  const found = [];
  for (const issue of await getAllIssues(github, owner, repo)) {
    const inactive = [];
    for (const { login, site_admin } of issue.assignees || []) {
      try {
        if (site_admin || (await isMember(owner, login, github))) {
          continue;
        }
        const clock = await getClock(owner, repo, issue.number, login);
        if (clock.startedAt && at - clock.startedAt >= thresholdMs) {
          inactive.push({ login, ...clock });
        }
      } catch (error) {
        core.warning(
          `Skipping ${login} on #${issue.number}, as their activity could not be read: ` +
            error.message,
        );
      }
    }
    if (inactive.length > 0) {
      found.push({ issue, inactive });
    }
  }
  return found;
}

module.exports = { findInactiveAssignees };
