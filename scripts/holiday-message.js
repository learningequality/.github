// See docs/community-automations.md

const { HOLIDAY_MESSAGE, LE_BOT_USERNAME } = require('./constants');
const { sendBotMessage, escapeIssueTitleForSlackMessage, hasRecentBotComment } = require('./utils');

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * The time a YYYY-MM-DD date starts in UTC, or null if it is not a real date in that format.
 */
function parseDate(value = '') {
  const date = new Date(`${value.trim()}T00:00:00Z`);
  const isValid = !isNaN(date) && date.toISOString().startsWith(`${value.trim()}T`);
  return isValid ? date : null;
}

const formatDate = date =>
  date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' });

module.exports = async ({ github, context, core }) => {
  try {
    const repo = context.repo.repo;

    // Organization variables, passed on by holiday-message.yml
    const start = parseDate(process.env.HOLIDAY_MESSAGE_START_DATE);
    const end = parseDate(process.env.HOLIDAY_MESSAGE_END_DATE);
    if (!start || !end || end < start) {
      core.warning(
        'No holiday message sent: HOLIDAY_MESSAGE_START_DATE and HOLIDAY_MESSAGE_END_DATE must be ' +
          'dates such as 2026-12-21, with the start first.',
      );
      return;
    }
    // Both days count in full
    if (Date.now() < start.getTime() || Date.now() >= end.getTime() + MS_PER_DAY) {
      return;
    }
    const message = HOLIDAY_MESSAGE(formatDate(start), formatDate(end));

    const isPullRequest = !!context.payload.pull_request;
    const number = isPullRequest
      ? context.payload.pull_request.number
      : context.payload.issue.number;
    const url = isPullRequest
      ? context.payload.pull_request.html_url
      : context.payload.issue.html_url;
    const title = escapeIssueTitleForSlackMessage(
      isPullRequest ? context.payload.pull_request.title : context.payload.issue.title,
    );

    // post bot reply only when there are no same bot comments
    // in the past hour to prevent overwhelming issue comment section
    const skipBot = await hasRecentBotComment(number, LE_BOT_USERNAME, message, 3600000, {
      github,
      context,
      core,
    });
    if (skipBot) {
      const itemType = isPullRequest ? 'pull request' : 'issue';
      const slackBotSkippedMessage = `*[${repo}] Holiday message skipped on ${itemType}: <${url}|${title}> (less than 1 hour since last holiday message)*`;
      core.setOutput('slack_notification', slackBotSkippedMessage);
      return;
    }

    const botMessageUrl = await sendBotMessage(number, message, { github, context, core });

    if (botMessageUrl) {
      const itemType = isPullRequest ? 'pull request' : 'issue';
      const slackMessage = `*[${repo}] <${botMessageUrl}|Holiday message sent> on ${itemType}: <${url}|${title}>*`;
      core.setOutput('slack_notification', slackMessage);
    }
  } catch (error) {
    core.setFailed(`Action failed with error: ${error.message}`);
  }
};
