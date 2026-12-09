// See docs/community-automations.md

const {
  COMMUNITY_REPOS,
  DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED,
  DEV_COMMUNITY_MESSAGE_COMMUNITY_REVIEW,
  DEV_COMMUNITY_MESSAGE_HELP_WANTED,
  ISSUE_LABEL_HELP_WANTED,
  LABEL_COMMUNITY_REVIEW,
} = require('./constants');

function escapeForSlack(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function isHelpWanted(name) {
  return name?.toLowerCase() === ISSUE_LABEL_HELP_WANTED;
}

function communityReviewMessage({ repo, payload }) {
  const pr = payload.pull_request;
  if (payload.label?.name !== LABEL_COMMUNITY_REVIEW || pr.state !== 'open') {
    return null;
  }
  return DEV_COMMUNITY_MESSAGE_COMMUNITY_REVIEW(repo.repo, pr.html_url, escapeForSlack(pr.title));
}

function availableMessage(repo, issue) {
  return DEV_COMMUNITY_MESSAGE_HELP_WANTED(repo, issue.html_url, escapeForSlack(issue.title));
}

function isOpenHelpWantedIssue(issue) {
  return issue.state === 'open' && issue.labels.some(label => isHelpWanted(label.name));
}

function labeledMessage({ repo, payload }) {
  const issue = payload.issue;
  if (!isHelpWanted(payload.label?.name) || issue.state !== 'open' || issue.assignees.length) {
    return null;
  }
  return availableMessage(repo.repo, issue);
}

function reopenedMessage({ repo, payload }) {
  const issue = payload.issue;
  if (!isOpenHelpWantedIssue(issue) || issue.assignees.length) {
    return null;
  }
  return availableMessage(repo.repo, issue);
}

// openobserve/openobserve#17211's three-user sidebar assignment spans two seconds.
const MAX_SECONDS_BETWEEN_EVENTS_OF_ONE_ACTION = 2;
const ASSIGNMENT_EVENTS = ['assigned', 'unassigned'];

function login(user) {
  return user.login.toLowerCase();
}

function replay(events) {
  const assignees = new Set();
  for (const event of events) {
    if (event.event === 'assigned') {
      assignees.add(login(event.assignee));
    } else {
      assignees.delete(login(event.assignee));
    }
  }
  return [...assignees].sort();
}

function withinOneAction(earlierAt, laterAt) {
  return new Date(laterAt) - new Date(earlierAt) <= MAX_SECONDS_BETWEEN_EVENTS_OF_ONE_ACTION * 1000;
}

function sameAction(earlier, later) {
  return (
    login(earlier.actor) === login(later.actor) &&
    withinOneAction(earlier.created_at, later.created_at)
  );
}

/**
 * The issue's assignees before and after the action the delivery belongs to, or
 * null when the timeline cannot be read or does not yet show the whole action.
 */
async function assigneesAroundAction({ github, core, repo, payload }) {
  const issue = payload.issue;
  let events;
  try {
    const timeline = await github.paginate(github.rest.issues.listEventsForTimeline, {
      ...repo,
      issue_number: issue.number,
      per_page: 100,
    });
    // GitHub returns `assignee: null` once the assigned account is deleted.
    events = timeline.filter(event => ASSIGNMENT_EVENTS.includes(event.event) && event.assignee);
  } catch (error) {
    core.warning(`Failed to read the timeline of issue #${issue.number}: ${error.message}`);
    return null;
  }

  const own = events.findLastIndex(
    event =>
      event.event === payload.action &&
      login(event.assignee) === login(payload.assignee) &&
      login(event.actor) === login(payload.sender),
  );
  const behind = () => {
    core.warning(`The timeline of issue #${issue.number} does not show this assignment yet.`);
    return null;
  };
  if (own === -1) {
    return behind();
  }
  let first = own;
  while (first > 0 && sameAction(events[first - 1], events[first])) {
    first--;
  }
  let last = own;
  while (last < events.length - 1 && sameAction(events[last], events[last + 1])) {
    last++;
  }

  const after = replay(events.slice(0, last + 1));
  if (after.join() !== issue.assignees.map(login).sort().join()) {
    return behind();
  }
  return {
    before: replay(events.slice(0, first)),
    after,
    partOfCreation: withinOneAction(issue.created_at, events[first].created_at),
  };
}

async function hasFreeHelpWantedIssue({ github, core, repo, payload }) {
  const listings = COMMUNITY_REPOS.map(async name => {
    const issues = await github.paginate(github.rest.issues.listForRepo, {
      owner: repo.owner,
      repo: name,
      state: 'open',
      labels: ISSUE_LABEL_HELP_WANTED,
      assignee: 'none',
      per_page: 100,
    });
    return issues.some(
      issue =>
        !issue.pull_request && !(name === repo.repo && issue.number === payload.issue.number),
    );
  });
  try {
    return (await Promise.all(listings)).some(Boolean);
  } catch (error) {
    core.warning(`Failed to list free help wanted issues: ${error.message}`);
    return null;
  }
}

async function isPostingDeliveryOfAssignmentChange(event) {
  if (!isOpenHelpWantedIssue(event.payload.issue)) {
    return false;
  }
  const action = await assigneesAroundAction(event);
  if (!action || action.partOfCreation) {
    return false;
  }
  const [emptySide, filledSide] =
    event.payload.action === 'assigned'
      ? [action.before, action.after]
      : [action.after, action.before];
  return !emptySide.length && login(event.payload.assignee) === filledSide[0];
}

async function assignmentMessage(event) {
  if (!(await isPostingDeliveryOfAssignmentChange(event))) {
    return null;
  }
  if (event.payload.action === 'unassigned') {
    return availableMessage(event.repo.repo, event.payload.issue);
  }
  const free = await hasFreeHelpWantedIssue(event);
  return free === false ? DEV_COMMUNITY_MESSAGE_ALL_ASSIGNED : null;
}

const MESSAGE_BUILDERS = {
  'pull_request_target.labeled': communityReviewMessage,
  'issues.labeled': labeledMessage,
  'issues.assigned': assignmentMessage,
  'issues.unassigned': assignmentMessage,
  'issues.reopened': reopenedMessage,
};

async function buildMessage({ github, context, core }) {
  const { eventName, payload, repo } = context;
  const builder = MESSAGE_BUILDERS[`${eventName}.${payload.action}`];
  return builder?.({ github, core, repo, payload });
}

module.exports = async ({ github, context, core }) => {
  try {
    if (!COMMUNITY_REPOS.includes(context.repo.repo)) {
      core.info(`${context.repo.repo} is not in COMMUNITY_REPOS, so nothing is posted.`);
      return;
    }
    const message = await buildMessage({ github, context, core });
    if (message) {
      core.setOutput('dev_community_message', message);
    }
  } catch (error) {
    core.setFailed(`Action failed with error: ${error.message}`);
  }
};
