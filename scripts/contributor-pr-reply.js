const {
  BOT_MESSAGE_PULL_REQUEST,
  BOT_MESSAGE_LINK_ISSUE,
  BOT_MESSAGE_LINKED_ISSUE,
  BOT_MESSAGE_LINK_WHICH_ISSUE,
  ACCOUNT_RECENT_DAYS,
  ACCOUNT_CLOSED_DAYS,
  ACCOUNT_SIGNALS_MARKER,
  BOT_MESSAGE_ACCOUNT_SPAM_FLAGGED,
  BOT_MESSAGE_ACCOUNT_AGE,
  BOT_MESSAGE_ACCOUNT_RECENT,
  BOT_MESSAGE_ACCOUNT_UNMERGED,
  BOT_MESSAGE_ACCOUNT_ORG_CLOSED,
} = require('./constants');
const { sendBotMessage, getLinkedIssues, escapeIssueTitleForSlackMessage } = require('./utils');
const { linkReferences, linkStatus, planLink, applyLink } = require('./pull-request-link');

const DAY_MS = 24 * 60 * 60 * 1000;

function slackLine(context, text) {
  const { repo } = context.repo;
  const { html_url: url, title } = context.payload.pull_request;
  return `*[${repo}] ${text}: <${url}|${escapeIssueTitleForSlackMessage(title)}>*`;
}

function linkNote(link, { named, ambiguous }) {
  if (named) return BOT_MESSAGE_LINKED_ISSUE(named.number);
  if (link.status !== 'unlinked') return null;
  if (ambiguous.length) return BOT_MESSAGE_LINK_WHICH_ISSUE(ambiguous.map(issue => issue.number));
  return BOT_MESSAGE_LINK_ISSUE;
}

function daysAgo(days) {
  return new Date(Date.now() - days * DAY_MS).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

async function accountSignals(login, owner, { github, core }) {
  const [user] = await Promise.allSettled([github.rest.users.getByUsername({ username: login })]);
  // GitHub answers 404 for an account it flags as spam, and search refuses its login with 422.
  if (user.status === 'rejected' && user.reason.status === 404) {
    return { fields: ['hidden'], lines: [BOT_MESSAGE_ACCOUNT_SPAM_FLAGGED] };
  }

  const pulls = `type:pr author:${login}`;
  const window = `${pulls} created:>=${daysAgo(ACCOUNT_CLOSED_DAYS)}`;
  const search = async (q, per_page = 1) =>
    (await github.rest.search.issuesAndPullRequests({ q, per_page })).data;
  const [recent, windowOpened, closed, unmerged, orgClosed] = await Promise.allSettled([
    search(`${pulls} created:>=${daysAgo(ACCOUNT_RECENT_DAYS)}`, 100),
    search(window),
    search(`${window} is:closed`),
    search(`${window} is:closed is:unmerged`),
    search(`org:${owner} ${pulls} is:closed is:unmerged`),
  ]);

  const failures = [];
  const settled = result => {
    if (result.status === 'fulfilled') return result.value;
    failures.push(result.reason);
    return null;
  };
  const fields = [];
  const lines = [];

  const account = settled(user)?.data;
  if (account) {
    const age = Math.floor((Date.now() - Date.parse(account.created_at)) / DAY_MS);
    fields.push(`age=${age}`);
    lines.push(BOT_MESSAGE_ACCOUNT_AGE(age));
  }

  const opened = settled(recent);
  if (opened) {
    const repos = new Set(opened.items.map(item => item.repository_url)).size;
    const partial = opened.total_count > opened.items.length;
    fields.push(`recent=${opened.total_count}`, `repos=${repos}${partial ? '+' : ''}`);
    lines.push(BOT_MESSAGE_ACCOUNT_RECENT(opened.total_count, repos, partial));
  }

  const [openedCount, closedCount, unmergedCount] = [windowOpened, closed, unmerged].map(
    result => settled(result)?.total_count,
  );
  if ([openedCount, closedCount, unmergedCount].every(count => count !== undefined)) {
    fields.push(`opened=${openedCount}`, `closed=${closedCount}`, `unmerged=${unmergedCount}`);
    lines.push(BOT_MESSAGE_ACCOUNT_UNMERGED(openedCount, closedCount, unmergedCount));
  }

  const orgClosedCount = settled(orgClosed)?.total_count;
  if (orgClosedCount !== undefined) {
    fields.push(`org_unmerged=${orgClosedCount}`);
    lines.push(BOT_MESSAGE_ACCOUNT_ORG_CLOSED(orgClosedCount));
  }

  if (failures.length) {
    fields.push('unread');
    failures.forEach(error =>
      core.warning(`Failed to read the account of ${login}: ${error.message}`),
    );
  }
  return { fields, lines };
}

async function sendReply({ github, context, core }, note) {
  const { number, user } = context.payload.pull_request;
  const signals = await accountSignals(user.login, context.repo.owner, { github, core });
  const body = [
    BOT_MESSAGE_PULL_REQUEST(user.login),
    note,
    signals.lines.map(line => `- ${line}`).join('\n'),
    ACCOUNT_SIGNALS_MARKER(signals.fields),
  ]
    .filter(Boolean)
    .join('\n\n');
  const botMessageUrl = await sendBotMessage(number, body, { github, context, core });
  core.setOutput(
    'slack_notification',
    slackLine(context, `<${botMessageUrl}|Reply sent> on pull request`),
  );
}

async function act({ github, context, core }, plan, link) {
  const { owner, repo } = context.repo;
  const { number } = context.payload.pull_request;
  try {
    const closingUrl = await applyLink(owner, repo, number, plan, { github, core });
    if (plan.action === 'close') {
      const reason = link.status === 'unassigned' ? 'unassigned' : 'assigned';
      core.setOutput(
        'slack_notification',
        slackLine(
          context,
          `<${closingUrl}|Closed> pull request on ${reason} issue <${link.issue.url}|#${link.issue.number}>`,
        ),
      );
    }
  } catch (error) {
    if (plan.action === 'close') {
      core.setOutput('slack_notification', slackLine(context, 'Failed to close pull request'));
    }
    core.setFailed(`Failed to ${plan.action} the pull request: ${error.message}`);
  }
}

module.exports = async ({ github, context, core }) => {
  try {
    const { owner, repo } = context.repo;
    const pullRequest = context.payload.pull_request;
    const { number } = pullRequest;
    const author = pullRequest.user.login;
    const opening = context.payload.action !== 'edited';
    core.setOutput('slack_notification', '');

    if (!opening && pullRequest.state !== 'open') {
      core.info(`Pull request #${number} is ${pullRequest.state}.`);
      return;
    }

    const plan = async link =>
      planLink(owner, repo, pullRequest, link, { github, core }, { opening });

    const lookup = await getLinkedIssues(number, { github, context, core });
    if (lookup === null) {
      if (opening) {
        await sendReply({ github, context, core }, null);
      }
      return;
    }

    const found = lookup.length
      ? { linked: lookup, named: null, ambiguous: [] }
      : await linkReferences(owner, repo, pullRequest, { github, core });
    const link = linkStatus(found.linked, author);
    const first = await plan(link);
    if (opening && first.action !== 'close') {
      await sendReply({ github, context, core }, linkNote(link, found));
    }
    await act({ github, context, core }, first, link);

    if (opening && first.action === 'label') {
      const relookup = await getLinkedIssues(number, { github, context, core });
      if (relookup?.length) {
        const relink = linkStatus(relookup, author);
        await act({ github, context, core }, await plan(relink), relink);
      }
    }
  } catch (error) {
    core.setOutput('slack_notification', '');
    core.setFailed(`Action failed with error: ${error.message}`);
  }
};
