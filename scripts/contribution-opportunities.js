const {
  COMMUNITY_REPOS,
  ISSUE_LABEL_HELP_WANTED,
  LABEL_COMMUNITY_REVIEW,
  SLACK_MESSAGE_CONTRIBUTION_OPPORTUNITIES,
} = require('./constants');

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ASSIGNED_WINDOW_DAYS = 7;

async function count(q, github) {
  const { data } = await github.rest.search.issuesAndPullRequests({
    q,
    per_page: 1,
    advanced_search: true,
  });
  return data.total_count;
}

async function countRecentlyAssigned(scope, owner, now, { github, core }) {
  const cutoff = new Date(now - ASSIGNED_WINDOW_DAYS * MS_PER_DAY);
  const since = cutoff.toISOString().split('T')[0];
  const candidates = await github.paginate(github.rest.search.issuesAndPullRequests, {
    q: `${scope} is:issue label:"${ISSUE_LABEL_HELP_WANTED}" updated:>=${since}`,
    per_page: 100,
    advanced_search: true,
  });

  let assigned = 0;
  let failed = false;
  for (const issue of candidates) {
    const repo = issue.repository_url.split('/').pop();
    try {
      const events = await github.paginate(github.rest.issues.listEventsForTimeline, {
        owner,
        repo,
        issue_number: issue.number,
        per_page: 100,
      });
      if (events.some(e => e.event === 'assigned' && new Date(e.created_at) >= cutoff)) {
        assigned++;
      }
    } catch (error) {
      core.warning(`Failed to fetch timeline for ${repo}#${issue.number}: ${error.message}`);
      failed = true;
    }
  }
  return failed ? null : assigned;
}

module.exports = async ({ github, context, core }, now = Date.now()) => {
  const owner = context.repo.owner;
  const scope = `(${COMMUNITY_REPOS.map(repo => `repo:${owner}/${repo}`).join(' OR ')})`;
  const [assigned, unassignedIssues, reviews] = await Promise.all([
    countRecentlyAssigned(scope, owner, now, { github, core }),
    count(`${scope} is:issue is:open no:assignee label:"${ISSUE_LABEL_HELP_WANTED}"`, github),
    count(`${scope} is:pr is:open label:${LABEL_COMMUNITY_REVIEW}`, github),
  ]);

  const message = SLACK_MESSAGE_CONTRIBUTION_OPPORTUNITIES({ assigned, unassignedIssues, reviews });
  if (process.env.DRY_RUN === 'true') {
    core.info(message);
    return;
  }
  core.setOutput('slack_message', message);
};
