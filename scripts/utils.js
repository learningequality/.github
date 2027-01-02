const { BOT_USERNAMES, MAINTAINER_TEAMS, MERGE_CONFLICT_BASE } = require('./constants');
// const { CLOSE_CONTRIBUTORS, TEAMS_WITH_CLOSE_CONTRIBUTORS } = require('./constants');
const { CLOSE_CONTRIBUTORS } = require('./constants');

/**
 * Checks if username belongs to one of our bots.
 */
async function isBot(username, { core }) {
  if (!username) {
    core.setFailed('Missing username');
    return false;
  }
  return BOT_USERNAMES.includes(username);
}

/**
 * Checks if a user is a contributor (= not a core team member or bot).
 */
async function isContributor(username, authorAssociation, { github, context, core }) {
  if (!username) {
    core.setFailed('Missing username');
    return false;
  }

  if (!authorAssociation) {
    core.setFailed('Missing authorAssociation');
    return false;
  }

  if (authorAssociation === 'OWNER') {
    return false;
  }

  if (await isBot(username, { core })) {
    return false;
  }

  if (await isCloseContributor(username, { github, context, core })) {
    return true;
  }

  return !(await isMaintainer(username, { github, context }));
}

// Webhook payloads report a private org member's author_association as NONE or CONTRIBUTOR,
// and community guides are org members too, so maintainers are known by team.
async function isMaintainer(username, { github, context }) {
  const memberships = await Promise.all(
    MAINTAINER_TEAMS.map(async team_slug => {
      try {
        const { data } = await github.rest.teams.getMembershipForUserInOrg({
          org: context.repo.owner,
          team_slug,
          username,
        });
        return data.state === 'active';
      } catch (error) {
        if (error.status === 404) return false;
        throw new Error(`Could not check whether ${username} is in ${team_slug}: ${error.message}`);
      }
    }),
  );
  return memberships.includes(true);
}

/**
 * Checks if a user is a close contributor by checking
 * both the constants list and team membership in monitored teams.
 */
async function isCloseContributor(username, { core }) {
  if (!username) {
    core.setFailed('Missing username');
    return false;
  }

  if (CLOSE_CONTRIBUTORS.map(c => c.toLowerCase().trim()).includes(username.toLowerCase().trim())) {
    return true;
  } else {
    return false;
  }

  // Detection on GitHub teams below is disabled until we re-think
  // how close contributors are managed (see Notion tracker):
  // - it was only fallback as explained lower
  // - it causes the problem when we receive undesired notification
  // to #support-dev when Richard posts issue comment since he is a member
  // of GSoC and other GitHub teams with close contributors (they require moderator).

  /* const org = context.repo.owner;

  // Even though we check on team members here, it's best
  // to add everyone to CLOSE_CONTRIBUTORS constant anyway
  // for reliable results (e.g. check below won't work
  // for people who have their membership set to private,
  // and we don't have control over that)
  const promises = TEAMS_WITH_CLOSE_CONTRIBUTORS.map(team_slug =>
    github.rest.teams.getMembershipForUserInOrg({
      org,
      team_slug,
      username,
    })
  );

  try {
    const results = await Promise.allSettled(promises);
    let isMember = false;

    for (const result of results) {
      if (result.status === 'fulfilled' && result.value.data.state === 'active') {
        isMember = true;
        break;
      }

      if (result.status === 'rejected' && result.reason.status !== 404) {
        throw new Error(`API Error: ${result.reason.message}`);
      }
    }

    return isMember;
  } catch (error) {
    core.setFailed(error.message);
    return false;
  } */
}

/**
 * Sends a bot message as a comment on an issue. Returns message URL if successful.
 */
async function sendBotMessage(issueNumber, message, { github, context }) {
  try {
    if (!issueNumber) {
      throw new Error('Issue number is required');
    }
    if (!message) {
      throw new Error('Message content is required');
    }

    const response = await github.rest.issues.createComment({
      owner: context.repo.owner,
      repo: context.repo.repo,
      issue_number: issueNumber,
      body: message,
    });

    if (!response?.data?.html_url) {
      throw new Error('Comment created but no URL returned');
    }

    return response.data.html_url;
  } catch (error) {
    throw new Error(error.message);
  }
}

/**
 * Every caller's message is interpolated into a JSON string literal in the
 * leaf's Slack payload, so a backslash has to be escaped before the quote.
 */
function escapeIssueTitleForSlackMessage(issueTitle) {
  return issueTitle
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Checks if a bot sent a message with a given text on an issue
 * in the past specified milliseconds.
 * A failed lookup gives false, unless strict is set: then the result is null.
 */
async function hasRecentBotComment(
  issueNumber,
  botUsername,
  commentText,
  msAgo,
  { github, context, core },
  { strict = false } = {},
) {
  const oneHourAgo = new Date(Date.now() - msAgo);
  const owner = context.repo.owner;
  const repo = context.repo.repo;

  try {
    const response = await github.rest.issues.listComments({
      owner,
      repo,
      issue_number: issueNumber,
      since: oneHourAgo.toISOString(),
      per_page: 100,
    });
    return (response.data || []).some(
      comment =>
        comment.user && comment.user.login === botUsername && comment.body.includes(commentText),
    );
  } catch (error) {
    core.warning(`Failed to fetch comments on issue #${issueNumber}: ${error.message}`);
    return strict ? null : false;
  }
}

/**
 * Fetches all label names for an issue. Returns an array of lowercase label strings.
 * A failed lookup gives an empty array, unless strict is set: then the result is null.
 */
async function getLabels(owner, repo, issueNumber, github, core, { strict = false } = {}) {
  try {
    const allLabels = await github.paginate(github.rest.issues.listLabelsOnIssue, {
      owner,
      repo,
      issue_number: issueNumber,
    });
    return allLabels.map(label => label.name.toLowerCase());
  } catch (error) {
    core.warning(`Failed to fetch labels on issue #${issueNumber}: ${error.message}`);
    return strict ? null : [];
  }
}

/**
 * Checks if an issue has a label with the given name (case-insensitive).
 */
async function hasLabel(name, owner, repo, issueNumber, github, core) {
  const labels = await getLabels(owner, repo, issueNumber, github, core);
  return labels.includes(name.toLowerCase());
}

/**
 * Adds a label to an issue, and returns whether the call succeeded. The call
 * creates the label in a repository that does not define it.
 */
async function addLabel(name, owner, repo, issueNumber, github, core) {
  try {
    await github.rest.issues.addLabels({
      owner,
      repo,
      issue_number: issueNumber,
      labels: [name],
    });
    return true;
  } catch (error) {
    core.warning(`Failed to add ${name} to issue #${issueNumber}: ${error.message}`);
    return false;
  }
}

/**
 * Removes a label from an issue, and returns whether the call succeeded. GitHub
 * answers 404 when the label is not on the issue, which counts as removed.
 */
async function removeLabel(name, owner, repo, issueNumber, github, core) {
  try {
    await github.rest.issues.removeLabel({
      owner,
      repo,
      issue_number: issueNumber,
      name,
    });
    return true;
  } catch (error) {
    if (error.status === 404) {
      core.info(`${name} is not on issue #${issueNumber}.`);
      return true;
    }
    core.warning(`Failed to remove ${name} from issue #${issueNumber}: ${error.message}`);
    return false;
  }
}

/**
 * Fetches the issues a pull request is linked to, or null when the lookup fails.
 * GitHub records a link from a closing keyword in the description, or from the
 * Development sidebar. A bare '#123' is not one.
 */
async function getLinkedIssues(
  prNumber,
  { github, context, core, owner = context.repo.owner, repo = context.repo.repo },
) {
  const query = `
    query ($owner: String!, $repo: String!, $number: Int!) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
          closingIssuesReferences(first: 10) {
            nodes {
              number
              url
              assignees(first: 10) {
                nodes {
                  login
                }
              }
            }
          }
        }
      }
    }`;

  try {
    const { repository } = await github.graphql(query, {
      owner,
      repo,
      number: prNumber,
    });
    const nodes = repository?.pullRequest?.closingIssuesReferences?.nodes || [];
    return nodes.map(issue => ({
      number: issue.number,
      url: issue.url,
      assignees: (issue.assignees?.nodes || []).map(assignee => assignee.login),
    }));
  } catch (error) {
    core.warning(`Failed to fetch linked issues for ${repo}#${prNumber}: ${error.message}`);
    return null;
  }
}

const UNREAD_MARKDOWN = /<!--[\s\S]*?-->|(`{3,}|~{3,})[\s\S]*?(?:\1|$)|`[^`\n]*`/g;
const ISSUE_REFERENCE = new RegExp(
  String.raw`https?://github\.com/([\w.-]+)/([\w.-]+)/issues/(\d+)` +
    String.raw`|(?<![\w/&#])(?:([\w.-]+)/([\w.-]+))?#(\d+)\b`,
  'gi',
);
const CLOSING_KEYWORD = /\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?):?\s+\[?$/i;
const GRAPHQL_INT_MAX = 2147483647;

function findIssueReferences(body, owner, repo) {
  const text = (body || '').replace(UNREAD_MARKDOWN, ' ');
  const found = new Map();
  for (const match of text.matchAll(ISSUE_REFERENCE)) {
    const [, urlOwner, urlRepo, urlNumber, refOwner, refRepo, refNumber] = match;
    const refersOwner = urlOwner ?? refOwner ?? owner;
    const refersRepo = urlRepo ?? refRepo ?? repo;
    if (`${refersOwner}/${refersRepo}`.toLowerCase() !== `${owner}/${repo}`.toLowerCase()) {
      continue;
    }
    const number = Number(urlNumber ?? refNumber);
    if (number > GRAPHQL_INT_MAX) {
      continue;
    }
    const keyword = CLOSING_KEYWORD.test(text.slice(0, match.index));
    found.set(number, { number, keyword: keyword || Boolean(found.get(number)?.keyword) });
  }
  return [...found.values()];
}

/**
 * GitHub answers a number with no issue or pull request by raising an error that still
 * carries the data for the other numbers.
 */
async function getReferencedIssues(owner, repo, references, { github, core }) {
  const fields = references
    .map(
      ({ number }) => `
        issue${number}: issueOrPullRequest(number: ${number}) {
          __typename
          ... on Issue {
            id
            number
            url
            state
            assignees(first: 10) {
              nodes {
                login
              }
            }
          }
        }`,
    )
    .join('');
  const query = `
    query ($owner: String!, $repo: String!) {
      repository(owner: $owner, name: $repo) {${fields}
      }
    }`;

  let repository;
  try {
    ({ repository } = await github.graphql(query, { owner, repo }));
  } catch (error) {
    repository = error.data?.repository;
    if (!repository) {
      core.warning(`Failed to fetch referenced issues: ${error.message}`);
      return [];
    }
  }
  return references
    .map(({ number, keyword }) => ({ issue: repository[`issue${number}`], keyword }))
    .filter(({ issue }) => issue?.__typename === 'Issue' && issue.state === 'OPEN')
    .map(({ issue, keyword }) => ({
      id: issue.id,
      number: issue.number,
      url: issue.url,
      keyword,
      assignees: issue.assignees.nodes.map(assignee => assignee.login),
    }));
}

async function addClosingIssueReference(issueId, pullRequestId, github) {
  await github.graphql(
    `mutation ($issueId: ID!, $pullRequestIds: [ID!]!) {
      addCloseIssueReferences(input: { issueId: $issueId, pullRequestIds: $pullRequestIds }) {
        clientMutationId
      }
    }`,
    { issueId, pullRequestIds: [pullRequestId] },
  );
}

/**
 * Fetches issues assigned to an assignee in given repositories. A repository that fails
 * is skipped, unless strict is set: then the result is null.
 */
async function getIssues(assignee, state, owner, repos, github, core, { strict = false } = {}) {
  const promises = repos.map(repo =>
    github
      .paginate(github.rest.issues.listForRepo, {
        owner,
        repo,
        assignee,
        state,
      })
      .then(issues => issues.filter(issue => !issue.pull_request))
      .catch(error => {
        core.warning(`Failed to fetch issues from ${repo}: ${error.message}`);
        return strict ? null : [];
      }),
  );

  const results = await Promise.all(promises);
  return results.includes(null) ? null : results.flat();
}

/**
 * Fetches pull requests by an author in given repositories. A repository that fails
 * is skipped, unless strict is set: then the result is null.
 */
async function getPullRequests(author, state, owner, repos, github, core, { strict = false } = {}) {
  const promises = repos.map(repo =>
    github
      .paginate(github.rest.pulls.list, {
        owner,
        repo,
        state,
      })
      .then(prs => prs.filter(pr => pr.user.login === author))
      .catch(error => {
        core.warning(`Failed to fetch pull requests from ${repo}: ${error.message}`);
        return strict ? null : [];
      }),
  );

  const results = await Promise.all(promises);
  return results.includes(null) ? null : results.flat();
}

/**
 * Counts the pull requests an author has merged anywhere in the organization, public only.
 * Search answers 422 for an author whose activity is private, or whose login no longer
 * resolves: the count is then unknown, never zero. Any other failure gives failed.
 */
async function getMergedPullRequestCount(author, owner, { github, core }) {
  try {
    const { data } = await github.rest.search.issuesAndPullRequests({
      q: `org:${owner} is:public is:pr is:merged author:${author}`,
      per_page: 1,
    });
    return { status: 'counted', count: data.total_count };
  } catch (error) {
    core.warning(`Failed to count merged pull requests by ${author}: ${error.message}`);
    return { status: error.status === 422 ? 'unknown' : 'failed' };
  }
}

/**
 * Finds bot comments on an issue that contain a specific marker string, oldest first.
 */
async function findBotComments(issueNumber, botUsername, marker, owner, repo, github) {
  const comments = await github.paginate(github.rest.issues.listComments, {
    owner,
    repo,
    issue_number: issueNumber,
    per_page: 100,
  });
  return comments.filter(c => c.user?.login === botUsername && c.body?.includes(marker));
}

/**
 * Deletes bot comments on an issue that contain a specific marker string, and returns
 * whether every call succeeded.
 */
async function deleteBotComments(issueNumber, botUsername, marker, owner, repo, github, core) {
  try {
    const toDelete = await findBotComments(issueNumber, botUsername, marker, owner, repo, github);
    await Promise.all(
      toDelete.map(async comment => {
        await github.rest.issues.deleteComment({ owner, repo, comment_id: comment.id });
        core.info(`Deleted bot comment ${comment.id} on issue #${issueNumber}`);
      }),
    );
    return true;
  } catch (error) {
    core.warning(`Failed to delete bot comments on #${issueNumber}: ` + error.message);
    return false;
  }
}

// GitHub starts computing the state when it is first read. Across our repositories on
// 1 January 2027, nearly every one was ready 5 seconds later.
const MERGEABLE_RETRIES = 5;
const MERGEABLE_RETRY_MS = 5000;

/**
 * Returns { mergeable, headOid, baseOid }. mergeable is 'CONFLICTING', 'MERGEABLE', or 'UNKNOWN'
 * when GitHub still has not computed it after every retry. baseOid is the base branch's latest
 * commit: GitHub's own baseRefOid stays at an older one.
 */
async function getMergeState(owner, repo, number, github) {
  const query = `
    query ($owner: String!, $repo: String!, $number: Int!) {
      repository(owner: $owner, name: $repo) {
        pullRequest(number: $number) {
          mergeable
          headRefOid
          baseRef {
            target {
              oid
            }
          }
        }
      }
    }`;

  for (let retries = 0; ; retries++) {
    const { repository } = await github.graphql(query, { owner, repo, number });
    const { mergeable, headRefOid, baseRef } = repository.pullRequest;
    if (mergeable !== 'UNKNOWN' || retries === MERGEABLE_RETRIES) {
      return { mergeable, headOid: headRefOid, baseOid: baseRef.target.oid };
    }
    await new Promise(resolve => setTimeout(resolve, MERGEABLE_RETRY_MS));
  }
}

async function areReportedConflictsResolved(comment, headOid, owner, repo, github) {
  const [, reportedOid] = comment.body.match(MERGE_CONFLICT_BASE);
  const { data } = await github.rest.repos.compareCommitsWithBasehead({
    owner,
    repo,
    basehead: `${reportedOid}...${headOid}`,
    per_page: 1,
  });
  return data.behind_by === 0;
}

/**
 * Finds recent unassignment events for a user across repos, newest first.
 * Uses the search API to find candidate issues, then checks
 * timeline events for unassigned events within the cutoff.
 *
 * Returns { status, unassignments }. Search answers 422 for a user it cannot see: the status
 * is then unknown. Any other failure gives failed. Otherwise it is read. Unless it is read,
 * unassignments holds only what could be found.
 */
async function getRecentUnassignments(username, daysAgo, owner, repos, github, core) {
  const usernameLower = username.toLowerCase();
  const cutoff = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
  const since = cutoff.toISOString().split('T')[0];

  let failed = false;
  let unknown = false;

  const unassignments = [];
  try {
    // One search across the organization: a search per repository would soon use up the
    // search rate limit, which all runs share.
    const q = `involves:${username} org:${owner} is:issue updated:>=${since}`;
    const found = await github.paginate(
      github.rest.search.issuesAndPullRequests,
      { q, per_page: 100 },
      response => {
        if (response.data.incomplete_results) {
          failed = true;
          core.warning(`Search for issues involving ${username} timed out with partial results`);
        }
        return response.data;
      },
    );

    const lookups = found.map(async issue => {
      const repo = issue.repository_url.split('/').pop();
      if (!repos.includes(repo)) {
        return;
      }
      try {
        const events = await github.paginate(github.rest.issues.listEventsForTimeline, {
          owner,
          repo,
          issue_number: issue.number,
          per_page: 100,
        });

        for (const event of events) {
          if (
            event.event === 'unassigned' &&
            event.assignee?.login?.toLowerCase() === usernameLower &&
            new Date(event.created_at) >= cutoff
          ) {
            unassignments.push({
              repo,
              issueNumber: issue.number,
              issueUrl: issue.html_url,
              issueTitle: issue.title,
              unassignedAt: event.created_at,
              unassignedBy: event.actor?.login,
            });
          }
        }
      } catch (tlError) {
        failed = true;
        core.warning(`Failed to fetch timeline for ${repo}#${issue.number}: ${tlError.message}`);
      }
    });
    await Promise.all(lookups);
  } catch (error) {
    if (error.status === 422) {
      unknown = true;
    } else {
      failed = true;
    }
    core.warning(`Failed to search issues involving ${username}: ${error.message}`);
  }
  unassignments.sort((a, b) => new Date(b.unassignedAt) - new Date(a.unassignedAt));

  let status = 'read';
  if (failed) {
    status = 'failed';
  } else if (unknown) {
    status = 'unknown';
  }
  return { status, unassignments };
}

module.exports = {
  isContributor,
  isMaintainer,
  isCloseContributor,
  isBot,
  sendBotMessage,
  escapeIssueTitleForSlackMessage,
  hasRecentBotComment,
  getLabels,
  hasLabel,
  addLabel,
  removeLabel,
  getLinkedIssues,
  findIssueReferences,
  getReferencedIssues,
  addClosingIssueReference,
  getIssues,
  getPullRequests,
  getMergedPullRequestCount,
  findBotComments,
  deleteBotComments,
  getMergeState,
  areReportedConflictsResolved,
  getRecentUnassignments,
};
