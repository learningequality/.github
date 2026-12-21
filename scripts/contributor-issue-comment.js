// See docs/community-automations.md

const {
  LE_BOT_USERNAME,
  KEYWORDS_DETECT_ASSIGNMENT_REQUEST,
  ISSUE_LABEL_HELP_WANTED,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  MAX_ASSIGNED_ISSUES,
  ASSIGN_COOLDOWN_DAYS,
  MIN_MERGED_PULL_REQUESTS,
  GSOC_NOTE,
  GREETING,
  BOT_MESSAGE_ISSUE_NOT_OPEN,
  BOT_MESSAGE_ALREADY_ASSIGNED,
  BOT_MESSAGE_ASSIGN_SUCCESS,
  BOT_MESSAGE_ASSIGN_CHECK_FAILED,
  ASSIGN_HISTORY_UNKNOWN_MARKER,
  BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN,
  BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN,
  BOT_MESSAGE_ASSIGN_BLOCKED,
  BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD,
  BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE,
  BOT_MESSAGE_KEYWORD_HELP_WANTED,
  COMMUNITY_REPOS,
} = require('./constants');
const {
  isCloseContributor,
  sendBotMessage,
  escapeIssueTitleForSlackMessage,
  hasRecentBotComment,
  getLabels,
  getAssignees,
  getIssues,
  getPullRequests,
  getLinkedIssues,
  getMergedPullRequestCount,
  getRecentUnassignments,
} = require('./utils');

// Format information about author's assigned open issues
// as '(Issues #1 #2 | PRs #3)' and PRs for Slack message
function formatAuthorActivity(issues, pullRequests) {
  const parts = [];

  if (issues.length > 0) {
    const issueLinks = issues.map(issue => `<${issue.html_url}|#${issue.number}>`).join(' ');
    parts.push(`Issues ${issueLinks}`);
  } else {
    parts.push(`Issues none`);
  }

  if (pullRequests.length > 0) {
    const prLinks = pullRequests.map(pr => `<${pr.html_url}|#${pr.number}>`).join(' ');
    parts.push(`PRs ${prLinks}`);
  } else {
    parts.push(`PRs none`);
  }

  return `(${parts.join(' | ')})`;
}

function cooldownDaysRemaining(unassignment) {
  const msPerDay = 24 * 60 * 60 * 1000;
  const elapsedMs = Date.now() - new Date(unassignment.unassignedAt).getTime();
  // The cooldown can end while the history is being read, so never say 0 days
  return Math.max(1, Math.ceil((ASSIGN_COOLDOWN_DAYS * msPerDay - elapsedMs) / msPerDay));
}

/**
 * The reply for a contributor the inactivity sweep removed within the cooldown, or null.
 * The sweep is the only automation that unassigns, so the bot's removals are the sweep's.
 * Expects the unassignments newest first.
 */
function selfAssignBlockReply(author, recentUnassignments) {
  const removal = recentUnassignments.find(u => u.unassignedBy === LE_BOT_USERNAME);
  return removal
    ? BOT_MESSAGE_ASSIGN_BLOCKED(author, removal.issueUrl, cooldownDaysRemaining(removal))
    : null;
}

// pendingIssue is the one assigned issue that has no pull request in review yet.
function formatNoPullRequestMessage(author, pendingIssue) {
  return (
    GREETING(author) +
    `You can't be assigned to this issue right now because ` +
    `**${pendingIssue.html_url} doesn't have a pull request in review yet.** ` +
    `You can take a second issue once it has a pull request in review.\n\n` +
    `Open a pull request that links it with a closing keyword, ` +
    `such as \`Closes #${pendingIssue.number}\`, and mark it ready for review. ` +
    `Then comment \`/assign\` here again.\n\n` +
    `If you no longer plan to work on it, ask to be unassigned so others can pick it up, ` +
    `but dropping it starts a **${ASSIGN_COOLDOWN_DAYS}-day cooldown** ` +
    `before its slot opens up. 😊${GSOC_NOTE}`
  );
}

function formatAssignAtLimitMessage(author, assignedIssues, recentUnassignments) {
  let message =
    GREETING(author) +
    `You can't be assigned to this issue right now because ` +
    `you've reached the **${MAX_ASSIGNED_ISSUES}-issue limit**.`;

  if (assignedIssues.length > 0) {
    message += '\n\n**Your current assignments:**\n';
    message += assignedIssues.map(i => `- ${i.html_url}`).join('\n');
  }

  if (recentUnassignments.length > 0) {
    message += '\n\n**Recently dropped issues (cooldown):**\n';
    message += recentUnassignments
      .map(u => {
        const daysRemaining = cooldownDaysRemaining(u);
        return `- ${u.issueUrl} (${daysRemaining} day${daysRemaining !== 1 ? 's' : ''} remaining)`;
      })
      .join('\n');
  }

  message += `\n\nOnce a slot opens up, come back and comment \`/assign\` again. 😊${GSOC_NOTE}`;
  return message;
}

/**
 * Whether one of the author's open pull requests that is in review, not a draft,
 * links the issue with a closing keyword. Null when that cannot be established.
 */
async function hasOpenPullRequest(issue, author, owner, { github, context, core }) {
  const pullRequests = await getPullRequests(author, 'open', owner, COMMUNITY_REPOS, github, core, {
    strict: true,
  });
  if (!pullRequests) {
    return null;
  }

  const lookups = await Promise.all(
    pullRequests
      .filter(pr => !pr.draft)
      .map(pr =>
        getLinkedIssues(pr.number, { github, context, core, owner, repo: pr.base.repo.name }),
      ),
  );
  const issueUrl = issue.html_url.toLowerCase();
  if (lookups.some(linked => linked?.some(i => i.url.toLowerCase() === issueUrl))) {
    return true;
  }
  return lookups.includes(null) ? null : false;
}

async function sendAssignReplyAndNotify(issueNumber, message, slackSuffix, ctx) {
  const { repo, issueUrl, issueTitle, github, context, core } = ctx;
  const url = await sendBotMessage(issueNumber, message, { github, context, core });
  if (url) {
    core.setOutput(
      'support_dev_notifications_bot',
      `*[${repo}] <${url}|${slackSuffix}> on issue: <${issueUrl}|${issueTitle}>*`,
    );
  }
}

async function handleAssignCommand({
  issueNumber,
  issueUrl,
  issueTitle,
  commentAuthor,
  commentId,
  issueAssignees,
  isHelpWanted,
  isGoodFirstIssue,
  repo,
  owner,
  github,
  context,
  core,
}) {
  const ctx = { repo, issueUrl, issueTitle, github, context, core };
  const slackRequest =
    `*[${repo}] ` +
    `<${issueUrl}#issuecomment-${commentId}|/assign comment> ` +
    `on issue: <${issueUrl}|${issueTitle}> ` +
    `by _${commentAuthor}_*`;

  // Not help wanted
  if (!isHelpWanted) {
    core.setOutput('support_dev_notifications_message', slackRequest);
    await sendAssignReplyAndNotify(
      issueNumber,
      BOT_MESSAGE_ISSUE_NOT_OPEN(commentAuthor),
      '/assign rejected - not open',
      ctx,
    );
    return;
  }

  // Already assigned to commenter — silent no-op, no Slack
  if (issueAssignees.includes(commentAuthor)) {
    core.info(`${commentAuthor} already assigned to #${issueNumber}`);
    return;
  }

  // Slack notification: /assign requested (after no-op checks)
  core.setOutput('support_dev_notifications_message', slackRequest);

  // Assigned to someone else
  if (issueAssignees.length > 0) {
    await sendAssignReplyAndNotify(
      issueNumber,
      BOT_MESSAGE_ALREADY_ASSIGNED(commentAuthor),
      '/assign rejected - already assigned',
      ctx,
    );
    return;
  }

  // Removed by the inactivity sweep: no self-assignment anywhere until the cooldown ends
  const { status: historyStatus, unassignments: recentUnassignments } =
    await getRecentUnassignments(
      commentAuthor,
      ASSIGN_COOLDOWN_DAYS,
      owner,
      COMMUNITY_REPOS,
      github,
      core,
    );
  if (historyStatus === 'failed') {
    await sendAssignReplyAndNotify(
      issueNumber,
      BOT_MESSAGE_ASSIGN_CHECK_FAILED(commentAuthor),
      '/assign rejected - unassignment history check failed',
      ctx,
    );
    return;
  }
  if (historyStatus === 'unknown') {
    const cooldownMs = ASSIGN_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
    const isRepeat = await hasRecentBotComment(
      issueNumber,
      LE_BOT_USERNAME,
      ASSIGN_HISTORY_UNKNOWN_MARKER(commentAuthor),
      cooldownMs,
      { github, context, core },
    );
    // Checking their profile visibility didn't help: a maintainer needs to have a look
    if (isRepeat) {
      core.setOutput(
        'support_dev_message',
        `${slackRequest} *was declined again because their GitHub activity is not visible. ` +
          `Please have a look.*`,
      );
    }
    await sendAssignReplyAndNotify(
      issueNumber,
      isRepeat
        ? BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN(commentAuthor)
        : BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN(commentAuthor),
      '/assign rejected - history not visible',
      ctx,
    );
    return;
  }
  const blockReply = selfAssignBlockReply(commentAuthor, recentUnassignments);
  if (blockReply) {
    await sendAssignReplyAndNotify(
      issueNumber,
      blockReply,
      '/assign rejected - removed for inactivity',
      ctx,
    );
    return;
  }

  // Without good first issue, self-assignment needs enough merged pull requests
  if (!isGoodFirstIssue) {
    const merged = await getMergedPullRequestCount(commentAuthor, owner, { github, core });
    // Hidden activity is already declined by the history check above
    if (merged.status !== 'counted') {
      await sendAssignReplyAndNotify(
        issueNumber,
        BOT_MESSAGE_ASSIGN_CHECK_FAILED(commentAuthor),
        '/assign rejected - merge count check failed',
        ctx,
      );
      return;
    }
    if (merged.count < MIN_MERGED_PULL_REQUESTS) {
      await sendAssignReplyAndNotify(
        issueNumber,
        BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD(commentAuthor, merged.count),
        '/assign rejected - below merge threshold',
        ctx,
      );
      return;
    }
  }

  // --- Limit check and assignment ---

  // Check cross-repo limits and cooldown
  const assignedIssues = await getIssues(
    commentAuthor,
    'open',
    owner,
    COMMUNITY_REPOS,
    github,
    core,
    { strict: true },
  );

  // Without the assigned issues, neither the limit nor the pull request gate can be checked
  if (!assignedIssues) {
    await sendAssignReplyAndNotify(
      issueNumber,
      BOT_MESSAGE_ASSIGN_CHECK_FAILED(commentAuthor),
      '/assign rejected - assignment check failed',
      ctx,
    );
    return;
  }

  // An issue counts once, however often it was dropped, and not if it is assigned again
  const countedUrls = new Set(assignedIssues.map(i => i.html_url));
  const filteredUnassignments = recentUnassignments.filter(u => {
    const isCounted = countedUrls.has(u.issueUrl);
    countedUrls.add(u.issueUrl);
    return !isCounted;
  });

  const totalSlots = assignedIssues.length + filteredUnassignments.length;

  if (totalSlots >= MAX_ASSIGNED_ISSUES) {
    const message = formatAssignAtLimitMessage(
      commentAuthor,
      assignedIssues,
      filteredUnassignments,
    );
    await sendAssignReplyAndNotify(issueNumber, message, '/assign rejected - at limit', ctx);
    return;
  }

  // A second issue only once the first has a pull request in review
  if (assignedIssues.length === 1) {
    const [pendingIssue] = assignedIssues;
    const hasPullRequest = await hasOpenPullRequest(pendingIssue, commentAuthor, owner, {
      github,
      context,
      core,
    });
    if (hasPullRequest === null) {
      await sendAssignReplyAndNotify(
        issueNumber,
        BOT_MESSAGE_ASSIGN_CHECK_FAILED(commentAuthor),
        '/assign rejected - pull request check failed',
        ctx,
      );
      return;
    }
    if (!hasPullRequest) {
      const message = formatNoPullRequestMessage(commentAuthor, pendingIssue);
      await sendAssignReplyAndNotify(
        issueNumber,
        message,
        '/assign rejected - no pull request',
        ctx,
      );
      return;
    }
  }

  // The event payload's assignees date from the comment, not from now
  const assigneesNow = await getAssignees(owner, repo, issueNumber, github, core);
  if (!assigneesNow) {
    await sendAssignReplyAndNotify(
      issueNumber,
      BOT_MESSAGE_ASSIGN_CHECK_FAILED(commentAuthor),
      '/assign rejected - assignee check failed',
      ctx,
    );
    return;
  }
  if (assigneesNow.some(login => login !== commentAuthor)) {
    await sendAssignReplyAndNotify(
      issueNumber,
      BOT_MESSAGE_ALREADY_ASSIGNED(commentAuthor),
      '/assign rejected - already assigned',
      ctx,
    );
    return;
  }

  await github.rest.issues.addAssignees({
    owner,
    repo,
    issue_number: issueNumber,
    assignees: [commentAuthor],
  });

  await sendAssignReplyAndNotify(
    issueNumber,
    BOT_MESSAGE_ASSIGN_SUCCESS(commentAuthor),
    `/assign approved - assigned _${commentAuthor}_`,
    ctx,
  );
}

async function shouldSendBotReply(
  issueCreator,
  commentAuthor,
  commentAuthorIsCloseContributor,
  isHelpWanted,
  isAssignmentRequest,
  isIssueAssignedToSomeoneElse,
  isGoodFirstIssue,
  isUnassigned,
  { owner, github, core },
) {
  if (commentAuthorIsCloseContributor) {
    return [false, null];
  }

  if (issueCreator === commentAuthor) {
    return [false, null];
  }

  if (isHelpWanted && isIssueAssignedToSomeoneElse && isAssignmentRequest) {
    return [true, BOT_MESSAGE_ALREADY_ASSIGNED(commentAuthor)];
  }

  if (!isHelpWanted && isAssignmentRequest) {
    return [true, BOT_MESSAGE_ISSUE_NOT_OPEN(commentAuthor)];
  }

  // Keyword while blocked → say so instead of guiding to /assign. If the history can't be
  // read, the usual reply stands: /assign checks it again.
  if (isHelpWanted && isUnassigned && isAssignmentRequest) {
    const { unassignments } = await getRecentUnassignments(
      commentAuthor,
      ASSIGN_COOLDOWN_DAYS,
      owner,
      COMMUNITY_REPOS,
      github,
      core,
    );
    const blockReply = selfAssignBlockReply(commentAuthor, unassignments);
    if (blockReply) {
      return [true, blockReply];
    }
  }

  // Keyword on unassigned GFI → guide to /assign
  if (isHelpWanted && isGoodFirstIssue && isUnassigned && isAssignmentRequest) {
    return [true, BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE(commentAuthor)];
  }

  // Keyword on unassigned help wanted → reply by merged pull request count
  if (isHelpWanted && isUnassigned && isAssignmentRequest) {
    return [true, await helpWantedKeywordReply(commentAuthor, owner, { github, core })];
  }

  return [false, null];
}

async function helpWantedKeywordReply(commentAuthor, owner, { github, core }) {
  const merged = await getMergedPullRequestCount(commentAuthor, owner, { github, core });
  if (merged.status !== 'counted') {
    return BOT_MESSAGE_KEYWORD_HELP_WANTED(commentAuthor, null);
  }
  if (merged.count >= MIN_MERGED_PULL_REQUESTS) {
    return BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE(commentAuthor);
  }
  return BOT_MESSAGE_KEYWORD_HELP_WANTED(commentAuthor, merged.count);
}

function shouldContactSupport(
  commentAuthorIsCloseContributor,
  isHelpWanted,
  isIssueAssignedToSomeoneElse,
) {
  if (commentAuthorIsCloseContributor) {
    return true;
  }

  if (!isHelpWanted) {
    return false;
  }

  if (isHelpWanted && isIssueAssignedToSomeoneElse) {
    return false;
  }

  return true;
}

module.exports = async ({ github, context, core }) => {
  try {
    const issueNumber = context.payload.issue.number;
    const issueUrl = context.payload.issue.html_url;
    const issueTitle = escapeIssueTitleForSlackMessage(context.payload.issue.title);
    const issueCreator = context.payload.issue.user.login;
    const issueAssignees = context.payload.issue.assignees?.map(assignee => assignee.login) || [];
    const commentId = context.payload.comment.id;
    const commentAuthor = context.payload.comment.user.login;
    const commentBody = context.payload.comment.body;
    const repo = context.repo.repo;
    const owner = context.repo.owner;
    const keywordRegexes = KEYWORDS_DETECT_ASSIGNMENT_REQUEST.map(k => k.trim().toLowerCase())
      .filter(Boolean)
      .map(keyword => new RegExp(`\\b${keyword}\\b`, 'i'));
    const isAssignmentRequest = keywordRegexes.find(regex => regex.test(commentBody));
    const isIssueAssignedToSomeoneElse =
      issueAssignees && issueAssignees.length > 0 && !issueAssignees.includes(commentAuthor);
    const [labels, commentAuthorIsCloseContributor] = await Promise.all([
      getLabels(owner, repo, issueNumber, github, core),
      isCloseContributor(commentAuthor, { github, context, core }),
    ]);
    const isHelpWanted = labels.includes(ISSUE_LABEL_HELP_WANTED.toLowerCase());
    const isGoodFirstIssue = labels.includes(ISSUE_LABEL_GOOD_FIRST_ISSUE.toLowerCase());

    // Handle /assign command — early return skips normal flow.
    // This intentionally bypasses shouldContactSupport so
    // /assign activity reaches #support-dev only when a maintainer
    // is needed, otherwise #support-dev-notifications.
    // See docs/community-automations.md.
    const isAssignCommand = /\/assign\b/i.test(commentBody);
    if (isAssignCommand) {
      await handleAssignCommand({
        issueNumber,
        issueUrl,
        issueTitle,
        commentAuthor,
        commentId,
        issueAssignees,
        isHelpWanted,
        isGoodFirstIssue,
        repo,
        owner,
        github,
        context,
        core,
      });
      return;
    }

    const isUnassigned = issueAssignees.length === 0;
    const [shouldPostBot, botMessage] = await shouldSendBotReply(
      issueCreator,
      commentAuthor,
      commentAuthorIsCloseContributor,
      isHelpWanted,
      isAssignmentRequest,
      isIssueAssignedToSomeoneElse,
      isGoodFirstIssue,
      isUnassigned,
      { owner, github, core },
    );
    if (shouldPostBot) {
      // post bot reply only when there are no same bot comments
      // in the past hour to prevent overwhelming issue comment section
      const skipBot = await hasRecentBotComment(issueNumber, LE_BOT_USERNAME, botMessage, 3600000, {
        github,
        context,
        core,
      });
      if (skipBot) {
        const slackMessage = `*[${repo}] Bot response skipped on issue: <${issueUrl}|${issueTitle}> (less than 1 hour since last bot message)*`;
        core.setOutput('support_dev_notifications_bot', slackMessage);
      } else {
        const botMessageUrl = await sendBotMessage(issueNumber, botMessage, {
          github,
          context,
          core,
        });
        if (botMessageUrl) {
          const slackMessage = `*[${repo}] <${botMessageUrl}|Bot response sent> on issue: <${issueUrl}|${issueTitle}>*`;
          core.setOutput('support_dev_notifications_bot', slackMessage);
        }
      }
    }

    const contactSupport = shouldContactSupport(
      commentAuthorIsCloseContributor,
      isHelpWanted,
      isIssueAssignedToSomeoneElse,
    );
    let slackMessage = `*[${repo}] <${issueUrl}#issuecomment-${commentId}|New comment> on issue: <${issueUrl}|${issueTitle}> by _${commentAuthor}_*`;

    if (contactSupport) {
      const [assignedOpenIssues, openPRs] = await Promise.all([
        getIssues(commentAuthor, 'open', owner, COMMUNITY_REPOS, github, core),
        getPullRequests(commentAuthor, 'open', owner, COMMUNITY_REPOS, github, core),
      ]);
      const authorActivity = formatAuthorActivity(assignedOpenIssues, openPRs);
      slackMessage += ` _${authorActivity}_`;
      core.setOutput('support_dev_message', slackMessage);
    } else {
      core.setOutput('support_dev_notifications_message', slackMessage);
    }
  } catch (error) {
    core.setFailed(`Action failed with error: ${error.message}`);
  }
};
