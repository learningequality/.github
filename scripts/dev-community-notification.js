// See docs/community-automations.md

const {
  COMMUNITY_REPOS,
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

function communityReviewMessage(repo, payload) {
  const pr = payload.pull_request;
  if (payload.label?.name !== LABEL_COMMUNITY_REVIEW || pr.state !== 'open') {
    return null;
  }
  return DEV_COMMUNITY_MESSAGE_COMMUNITY_REVIEW(repo, pr.html_url, escapeForSlack(pr.title));
}

function helpWantedMessage(repo, payload) {
  const issue = payload.issue;
  if (!isHelpWanted(payload.label?.name) || issue.state !== 'open' || issue.assignees.length) {
    return null;
  }
  return DEV_COMMUNITY_MESSAGE_HELP_WANTED(repo, issue.html_url, escapeForSlack(issue.title));
}

const MESSAGE_BUILDERS = {
  'pull_request_target.labeled': communityReviewMessage,
  'issues.labeled': helpWantedMessage,
};

function buildMessage({ eventName, payload, repo }) {
  return MESSAGE_BUILDERS[`${eventName}.${payload.action}`]?.(repo.repo, payload) ?? null;
}

module.exports = async ({ context, core }) => {
  try {
    if (!COMMUNITY_REPOS.includes(context.repo.repo)) {
      core.info(`${context.repo.repo} is not in COMMUNITY_REPOS, so nothing is posted.`);
      return;
    }
    const message = buildMessage(context);
    if (message) {
      core.setOutput('dev_community_message', message);
    }
  } catch (error) {
    core.setFailed(`Action failed with error: ${error.message}`);
  }
};
