// See docs/community-automations.md

const {
  BOT_MESSAGE_INACTIVITY_REMINDER,
  INACTIVITY_REMINDER_MARKER,
  LE_BOT_USERNAME,
} = require('./constants');
const { findInactiveAssignees, sweepAfterReminder } = require('./assignee-activity');
const { hasRecentBotComment, sendBotMessage } = require('./utils');

// Less than a week, so that a reminder never hides the one due the next Thursday
const REPEAT_WINDOW_MS = 6 * 24 * 60 * 60 * 1000;

/**
 * Reminds every assignee whom the sweep would unassign unless they act: the next one, or the one
 * after when the next is too close.
 */
module.exports = async ({ github, context, core }) => {
  try {
    const { owner, repo } = context.repo;
    const sweep = sweepAfterReminder();
    const day = sweep.toLocaleDateString('en-GB', {
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    });
    // The sweep runs as the day starts in UTC, which is still Sunday in the Americas
    const date = `${day} (UTC)`;

    const found = await findInactiveAssignees(owner, repo, { github, context, core }, sweep);
    for (const { issue, inactive } of found) {
      for (const { login, waitingFor } of inactive) {
        try {
          const isReminded = await hasRecentBotComment(
            issue.number,
            LE_BOT_USERNAME,
            INACTIVITY_REMINDER_MARKER(login),
            REPEAT_WINDOW_MS,
            { github, context, core },
            { strict: true },
          );
          if (isReminded === false) {
            const message = BOT_MESSAGE_INACTIVITY_REMINDER(login, waitingFor, date);
            await sendBotMessage(issue.number, message, { github, context });
          }
        } catch (error) {
          core.warning(`Failed to remind ${login} on #${issue.number}: ${error.message}`);
        }
      }
    }
  } catch (error) {
    core.setFailed(`Action failed with error: ${error.message}`);
  }
};
