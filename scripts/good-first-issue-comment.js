// See docs/community-automations.md

const {
  LE_BOT_USERNAME,
  ISSUE_LABEL_HELP_WANTED,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ASSIGN_GUIDANCE_MARKER,
  BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE,
  BOT_MESSAGE_HELP_WANTED_GUIDANCE,
} = require('./constants');
const { sendBotMessage, deleteBotComments, getLabels } = require('./utils');

module.exports = async ({ github, context, core }) => {
  try {
    const owner = context.repo.owner;
    const repo = context.repo.repo;
    const issueNumber = context.payload.issue.number;

    // The issue's labels now, not the event's: a run can start after a later label event.
    // If they cannot be read, the event's labels are the best available.
    const currentLabels = await getLabels(owner, repo, issueNumber, github, core, {
      strict: true,
    });
    const labelNames =
      currentLabels ?? (context.payload.issue.labels || []).map(l => l.name.toLowerCase());
    const isHelpWanted = labelNames.includes(ISSUE_LABEL_HELP_WANTED);
    const isGoodFirstIssue = labelNames.includes(ISSUE_LABEL_GOOD_FIRST_ISSUE);

    if (!isGoodFirstIssue && !isHelpWanted) {
      core.info(`Issue #${issueNumber} has neither 'good first issue' nor 'help wanted'`);
      return;
    }

    if (isGoodFirstIssue && !isHelpWanted) {
      await github.rest.issues.addLabels({
        owner,
        repo,
        issue_number: issueNumber,
        labels: [ISSUE_LABEL_HELP_WANTED],
      });
      core.info(`Added 'help wanted' to issue #${issueNumber}`);
      return;
    }

    // Delete any previous guidance comments
    await deleteBotComments(
      issueNumber,
      LE_BOT_USERNAME,
      ASSIGN_GUIDANCE_MARKER,
      owner,
      repo,
      github,
      core,
    );

    // Post new guidance comment; good first issue wins, as the more permissive
    const guidance = isGoodFirstIssue
      ? BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE
      : BOT_MESSAGE_HELP_WANTED_GUIDANCE;
    await sendBotMessage(issueNumber, guidance, {
      github,
      context,
      core,
    });

    core.info(`Posted guidance comment on issue #${issueNumber}`);
  } catch (error) {
    core.setFailed(`Error: ${error.message}`);
  }
};
