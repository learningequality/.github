const {
  BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED,
  BOT_MESSAGE_UNASSIGNED,
  INACTIVITY_DAYS,
} = require('./constants');
const assigneeActivity = require('./assignee-activity');
const { applyLink } = require('./pull-request-link');
const {
  sweepIssueReviewLabels,
  closeIssuesMissingTemplate,
  closeUnlinkedPullRequests,
} = require('./issue-review-sweep');

const formatUnassignments = unassignments => {
  if (unassignments.length === 0) return '';

  // Group unassignments by issue
  const groupedByIssue = unassignments.reduce((acc, curr) => {
    const key = `${curr.repo}#${curr.issueNumber}`;
    if (!acc[key]) {
      acc[key] = {
        repo: curr.repo,
        owner: curr.owner,
        issueNumber: curr.issueNumber,
        issueUrl: curr.issueUrl,
        users: [],
        closedPullRequests: [],
      };
    }
    acc[key].users.push(curr.user);
    acc[key].closedPullRequests.push(...curr.closedPullRequests);
    return acc;
  }, {});

  // Format the grouped unassignments
  return Object.values(groupedByIssue)
    .map(({ users, repo, issueNumber, issueUrl, closedPullRequests }) => {
      const closed = closedPullRequests
        .map(pr => `<${pr.url}|${pr.repository.name}#${pr.number}>`)
        .join(', ');
      return (
        `${users.map(u => `@${u}`).join(', ')} from <${issueUrl}|${repo}#${issueNumber}>` +
        (closed ? ` (closed ${closed})` : '')
      );
    })
    .join(', ');
};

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
 * Closes the pull requests of an unassigned contributor. Returns the ones it closed.
 */
async function closePullRequests(pullRequests, assignee, issueUrl, { github, core }) {
  const closed = [];
  for (const pullRequest of pullRequests) {
    const { number, url, repository } = pullRequest;
    const message = BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED(assignee, issueUrl);
    try {
      await applyLink(
        repository.owner.login,
        repository.name,
        number,
        { action: 'close', message },
        { github, core },
      );
      closed.push(pullRequest);
    } catch (error) {
      core.warning(`Failed to close ${url}: ${error.message}`);
    }
  }
  return closed;
}

module.exports = async ({ github, context, core }) => {
  try {
    const unassignments = [];
    const inactivityThresholdMs = INACTIVITY_DAYS * 24 * 60 * 60 * 1000;
    const { getClock } = assigneeActivity({ github, context });

    const [owner, repo] = context.payload.repository.full_name.split('/');
    //console.log(`Processing repository: ${owner}/${repo}`);

    try {
      // Test API access by getting repository details
      await github.rest.repos.get({
        owner,
        repo,
      });
      // console.log('Successfully authenticated with GitHub App and verified repository access');
      // console.log(`Repository: ${repository.full_name}`);
    } catch (authError) {
      // eslint-disable-next-line no-console
      console.error('Authentication error details:', {
        message: authError.message,
        status: authError.status,
        documentation_url: authError.documentation_url,
      });
      throw new Error(
        `Repository access failed. Please check your GitHub App permissions for repository access. Error: ${authError.message}`,
      );
    }

    await sweepIssueReviewLabels(owner, repo, { github, core });
    await closeIssuesMissingTemplate(owner, repo, { github, core });
    await closeUnlinkedPullRequests(owner, repo, { github, context, core });

    const issues = await getAllIssues(github, owner, repo);
    //console.log(`Processing ${issues.length} open issues`);

    // Read every clock before acting: closing a pull request restarts the clock of any other
    // issue it is linked to.
    const inactiveByIssue = [];
    for (const issue of issues) {
      if (!issue || !issue.number) {
        // eslint-disable-next-line no-console
        console.error('Skipping invalid issue:', issue);
        continue;
      }

      //console.log(`\nProcessing issue #${issue.number}`);
      // console.log('Issue data:', {
      //   number: issue.number,
      //   title: issue.title,
      //   assignees: issue.assignees ? issue.assignees.length : 0,
      //   updated_at: issue.updated_at
      // });

      const assignees = issue.assignees || [];
      if (assignees.length === 0) {
        //console.log(`Issue #${issue.number} has no assignees, skipping`);
        continue;
      }

      const inactive = [];
      for (const { login, site_admin } of assignees) {
        try {
          if (site_admin || (await isMember(owner, login, github))) {
            continue;
          }
          const { startedAt, openPullRequests } = await getClock(owner, repo, issue.number, login);
          if (startedAt && Date.now() - startedAt >= inactivityThresholdMs) {
            inactive.push({ login, openPullRequests });
          }
        } catch (error) {
          core.warning(
            `Skipping ${login} on #${issue.number}, as their activity or membership could not be read: ` +
              error.message,
          );
        }
      }

      if (inactive.length > 0) {
        inactiveByIssue.push({ issue, inactive });
      }
    }

    const handledPullRequests = new Set();
    for (const { issue, inactive } of inactiveByIssue) {
      try {
        const logins = inactive.map(({ login }) => login);
        await github.rest.issues.removeAssignees({
          owner,
          repo,
          issue_number: issue.number,
          assignees: logins,
        });

        for (const { login, openPullRequests } of inactive) {
          const toClose = openPullRequests.filter(({ url }) => !handledPullRequests.has(url));
          toClose.forEach(({ url }) => handledPullRequests.add(url));
          unassignments.push({
            user: login,
            repo,
            owner,
            issueNumber: issue.number,
            issueUrl: issue.html_url,
            closedPullRequests: await closePullRequests(toClose, login, issue.html_url, {
              github,
              core,
            }),
          });
        }

        await github.rest.issues.createComment({
          owner,
          repo,
          issue_number: issue.number,
          body: BOT_MESSAGE_UNASSIGNED(logins),
        });
      } catch (issueError) {
        // eslint-disable-next-line no-console
        console.error(`Error processing issue #${issue.number}:`, {
          message: issueError.message,
          status: issueError.status,
        });
        if (issueError.status === 403) {
          throw new Error(
            'Token lacks necessary permissions. Ensure it has "issues" and "write" access.',
          );
        }
      }
    }

    const formattedUnassignments = formatUnassignments(unassignments);
    //console.log('Unassignments completed:', unassignments.length);

    try {
      core.setOutput('unassignments', formattedUnassignments);
      return formattedUnassignments;
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Error setting output:', error);
      core.setFailed(error.message);
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Action failed:', error);
    // eslint-disable-next-line no-console
    console.error('Full error details:', error);
    core.setFailed(error.message);
    return '';
  }
};
