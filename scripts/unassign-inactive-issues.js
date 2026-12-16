const {
  BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED,
  BOT_MESSAGE_UNASSIGNED,
  INACTIVITY_REMINDER_MARKER,
  LE_BOT_USERNAME,
} = require('./constants');
const { findInactiveAssignees, sweepAfterReminder, sweepTimeOn } = require('./assignee-activity');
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

/**
 * Keeps the inactive assignees who were reminded since their last progress, and whose date in the
 * reminder has passed. The others wait for the next reminder.
 */
async function onlyReminded({ issue, inactive }, owner, repo, { github, core }, at) {
  try {
    const comments = await github.paginate(github.rest.issues.listComments, {
      owner,
      repo,
      issue_number: issue.number,
      since: new Date(Math.min(...inactive.map(({ startedAt }) => startedAt))).toISOString(),
      per_page: 100,
    });
    const isReminded = ({ login, startedAt }) =>
      comments.some(
        ({ user, body, created_at }) =>
          user?.login === LE_BOT_USERNAME &&
          body?.includes(INACTIVITY_REMINDER_MARKER(login)) &&
          new Date(created_at) >= startedAt &&
          sweepAfterReminder(created_at) <= at,
      );
    const waiting = inactive.filter(assignee => !isReminded(assignee));
    if (waiting.length > 0) {
      const logins = waiting.map(({ login }) => login).join(', ');
      core.warning(
        `Keeping ${logins} on #${issue.number}: inactive, but with no reminder whose date has passed`,
      );
    }
    return inactive.filter(isReminded);
  } catch (error) {
    core.warning(`Skipping #${issue.number}, as its reminders could not be read: ${error.message}`);
    return [];
  }
}

module.exports = async ({ github, context, core }) => {
  try {
    const unassignments = [];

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

    // Scheduled runs start late. Measure at the scheduled time, as the reminder does, so that
    // nobody it left out is unassigned.
    const at = context.eventName === 'schedule' ? sweepTimeOn(Date.now()) : Date.now();
    const found = await findInactiveAssignees(owner, repo, { github, context, core }, at);
    const inactiveByIssue = [];
    for (const { issue, inactive } of found) {
      const reminded = await onlyReminded({ issue, inactive }, owner, repo, { github, core }, at);
      if (reminded.length > 0) {
        inactiveByIssue.push({ issue, inactive: reminded });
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
