// See docs/community-automations.md

const BOTS = require('./bot-usernames.json');

const LE_BOT_USERNAME = BOTS.le_bot;
const RTIBBLESBOT_USERNAME = BOTS.rtibblesbot;
const BOT_USERNAMES = Object.values(BOTS);

const MAINTAINER_TEAMS = [
  'le-admins-team',
  'read-only-coding-agents',
  'triaging-coding-agents',
  'learning-equality-code-reviewers',
];

// close contributors are treated a bit special in some workflows,
// for example, we receive a high priority notification about their
// comments on all issues rather than just on 'help wanted' issues
const CLOSE_CONTRIBUTORS = [
  'AadarshM07',
  'Abhishek-Punhani',
  'BabyElias',
  'Dimi20cen',
  'EshaanAgg',
  'GarvitSinghal47',
  'habibayman',
  'iamshobhraj',
  'indirectlylit',
  'Jakoma02',
  'KshitijThareja',
  'muditchoudhary',
  'nathanaelg16',
  'nikkuAg',
  'Prashant-thakur77',
  'Sahil-Sinha-11',
  'shivam-daksh',
  'shruti862',
  'thesujai',
  'vtushar06',
  'WinnyChang',
  'yeshwanth235',
];

const TEAMS_WITH_CLOSE_CONTRIBUTORS = ['gsoc-contributors', 'learning-equality-community-guide'];

const KEYWORDS_DETECT_ASSIGNMENT_REQUEST = [
  'assign',
  'assigned',
  'work',
  'working',
  'contribute',
  'contributing',
  'request',
  'requested',
  'pick',
  'picked',
  'picking',
  'address',
  'addressing',
  'handle',
  'handling',
  'solve',
  'solving',
  'resolve',
  'resolving',
  'try',
  'trying',
  'grab',
  'grabbing',
  'claim',
  'claimed',
  'interest',
  'interested',
  'do',
  'doing',
  'help',
  'take',
  'want',
  'would like',
  'own',
  'on it',
  'available',
  'got this',
];

const ISSUE_LABEL_HELP_WANTED = 'help wanted';
const ISSUE_LABEL_GOOD_FIRST_ISSUE = 'good first issue';
const MAX_ASSIGNED_ISSUES = 2;
const ASSIGN_COOLDOWN_DAYS = 7;
// Merged pull requests anywhere in the organization a contributor needs to self-assign
// an issue labelled 'help wanted' without 'good first issue'.
const MIN_MERGED_PULL_REQUESTS = 3;
const ASSIGN_GUIDANCE_MARKER = '<!-- ASSIGN_GUIDANCE -->';
const LABEL_COMMUNITY_REVIEW = 'community-review';
const LABEL_COMMUNITY_ISSUE_REVIEW = 'community-issue-review';
// rtibblesbot opens its validation comment with this marker. The contract is
// stated from the agent's side in learningequality/coding-agent#1229.
const ISSUE_VALIDATION_MARKER = '<!-- ISSUE_VALIDATION -->';
const ISSUE_REVIEW_MAX_DAYS = 3;

// The same contract fixes these six verdicts, one per validation comment.
const ISSUE_VALIDATION_DUPLICATE_VERDICT = 'duplicate of #N';
const ISSUE_VALIDATION_FOLLOW_UPS = {
  'claim holds': 'ready for triage',
  'claim does not hold': 'consider closing',
  [ISSUE_VALIDATION_DUPLICATE_VERDICT]: 'consider closing as duplicate',
  'already fixed': 'consider closing as fixed',
  'not enough information': 'needs more from the reporter',
  'out of scope': 'consider closing',
};
const ISSUE_VALIDATION_NO_VERDICT = 'no verdict read';
const ISSUE_VALIDATION_NO_VERDICT_FOLLOW_UP = 'check the agent run';

// Will be attached to bot messages when not empty
// const GSOC_NOTE = '';
const GSOC_NOTE = `\n\n**Are you preparing for Google Summer of Code? See our [GSoC guidelines.](https://learningequality.org/contributing-to-our-open-code-base/#google-summer-of-code)**`;

const COMMUNITY_REVIEW_GUIDANCE_URL =
  'https://github.com/learningequality/.github/blob/main/docs/community-review.md';

const BOT_MESSAGE_ISSUE_NOT_OPEN = `Hi! 👋 \n\n Thanks so much for your interest! **This issue is not open for contribution. Visit [Contributing guidelines](https://learningequality.org/contributing-to-our-open-code-base) to learn about the contributing process and how to find suitable issues. If there are no unassigned 'help wanted' issues available, please wait until new ones are added.** \n\n We really appreciate your willingness to help. 😊${GSOC_NOTE}`;

const BOT_MESSAGE_ALREADY_ASSIGNED = `Hi! 👋 \n\n Thanks so much for your interest! **This issue is already assigned. Visit [Contributing guidelines](https://learningequality.org/contributing-to-our-open-code-base) to learn about the contributing process and how to find suitable issues. If there are no unassigned 'help wanted' issues available, please wait until new ones are added.** \n\n We really appreciate your willingness to help. 😊${GSOC_NOTE}`;

const GOOD_FIRST_ISSUES_URL =
  'https://github.com/issues?q=is%3Aopen+is%3Aissue+org%3Alearningequality' +
  '+label%3A%22good+first+issue%22+no%3Aassignee';

const HELP_WANTED_ISSUES_URL =
  'https://github.com/search?q=org%3Alearningequality+is%3Aopen+is%3Aissue' +
  '+label%3A%22help+wanted%22+no%3Aassignee&type=issues';

const COMMUNITY_REVIEW_PULLS_URL =
  'https://github.com/pulls/search?q=is%3Aopen+is%3Apr+org%3Alearningequality' +
  '+label%3Acommunity-review';

const ASSIGN_RULES_AND_GUIDELINES =
  `- You can have up to **${MAX_ASSIGNED_ISSUES} issues** assigned ` +
  `at a time across all community repos, as long as one of them ` +
  `has a pull request in review\n` +
  `- Dropping an issue has a **${ASSIGN_COOLDOWN_DAYS}-day cooldown** ` +
  `before the slot opens up\n` +
  `- **Link your pull request** to this issue when you submit it` +
  `\n\n📖 **Read the [Contributing guidelines]` +
  `(https://learningequality.org/contributing-to-our-open-code-base/)` +
  ` before starting.**${GSOC_NOTE}`;

const BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE =
  `${ASSIGN_GUIDANCE_MARKER}\n\n` +
  `Hi! 👋\n\n` +
  `This issue is available for contribution and supports ` +
  `**self-assignment**. Here's how to get started:\n\n` +
  `- **Comment \`/assign\` to assign yourself** to this issue\n` +
  ASSIGN_RULES_AND_GUIDELINES;

const BOT_MESSAGE_HELP_WANTED_GUIDANCE =
  `${ASSIGN_GUIDANCE_MARKER}\n\n` +
  `Hi! 👋\n\n` +
  `This issue is available for contribution. Here's how to get started:\n\n` +
  `- **With ${MIN_MERGED_PULL_REQUESTS} or more merged pull requests** in Learning Equality ` +
  `repositories, **comment \`/assign\` to assign yourself**\n` +
  `- Otherwise, **comment to say you'd like to work on it**, and a maintainer will follow up. ` +
  `[Good first issues](${GOOD_FIRST_ISSUES_URL}) are open to self-assignment for everyone\n` +
  ASSIGN_RULES_AND_GUIDELINES;

const BOT_MESSAGE_ASSIGN_SUCCESS =
  `Hi! 👋\n\n` +
  `You've been assigned to this issue. Here's what to do next:\n\n` +
  `- **Read the issue description** carefully and make sure ` +
  `you understand the requirements\n` +
  `- **Link your pull request** to this issue when you submit it\n` +
  `- If you can no longer work on this, **ask to be unassigned** ` +
  `so others can pick it up\n\n` +
  `Good luck! 😊${GSOC_NOTE}`;

const BOT_MESSAGE_ASSIGN_CHECK_FAILED =
  `Hi! 👋\n\n` +
  `We couldn't check your current assignments and pull requests, ` +
  `so **we haven't assigned you to this issue.** ` +
  `Please comment \`/assign\` again in a few minutes. 😊${GSOC_NOTE}`;

const PROFILE_VISIBILITY_URL =
  'https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-github-profile/' +
  'customizing-your-profile/setting-your-profile-to-private';

// Says the author has already been asked to check their profile visibility on an issue.
const ASSIGN_HISTORY_UNKNOWN_MARKER = author => `<!-- ASSIGN_HISTORY_UNKNOWN: ${author} -->`;

const BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN = author =>
  `${ASSIGN_HISTORY_UNKNOWN_MARKER(author)}\n\n` +
  `Hi! 👋\n\n` +
  `We couldn't see your GitHub activity, so **we haven't assigned you to this issue.** ` +
  `This can happen when your profile is private. ` +
  `[Check your profile visibility](${PROFILE_VISIBILITY_URL}), make your profile public, ` +
  `then comment \`/assign\` again. 😊${GSOC_NOTE}`;

const BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN =
  `Hi! 👋\n\n` +
  `We still couldn't see your GitHub activity, so **we haven't assigned you to this issue.** ` +
  `We've let our team know, and a maintainer will have a look. 😊${GSOC_NOTE}`;

const BOT_MESSAGE_ASSIGN_BLOCKED = (issueUrl, daysRemaining) =>
  `Hi! 👋\n\n` +
  `You were unassigned from ${issueUrl} for inactivity, so **you can't self-assign issues for ` +
  `${daysRemaining} more day${daysRemaining !== 1 ? 's' : ''}.** ` +
  `Once that ends, you can self-assign again.\n\n` +
  `Visit [Contributing guidelines]` +
  `(https://learningequality.org/contributing-to-our-open-code-base/)` +
  ` to learn about the contributing process. 😊${GSOC_NOTE}`;

const MERGE_THRESHOLD =
  `Self-assignment on this issue needs **${MIN_MERGED_PULL_REQUESTS} merged pull requests** ` +
  `in Learning Equality repositories`;

const BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD = count =>
  `Hi! 👋\n\n` +
  `${MERGE_THRESHOLD}, and we can see **${count}** of yours. ` +
  `**Comment to say you'd like to work on it**, and a maintainer will follow up.\n\n` +
  `To build up merged pull requests, look for [good first issues](${GOOD_FIRST_ISSUES_URL}), ` +
  `which anyone can self-assign. 😊${GSOC_NOTE}`;

// count is null when the merged pull request count could not be read.
const BOT_MESSAGE_KEYWORD_HELP_WANTED = count =>
  `Hi! 👋\n\n` +
  `Thanks for your interest! **A maintainer will follow up on your request.**\n\n` +
  (count === null ? '' : `${MERGE_THRESHOLD}, and we can see **${count}** of yours. `) +
  `Meanwhile, [good first issues](${GOOD_FIRST_ISSUES_URL}) are open to ` +
  `self-assignment for everyone. 😊${GSOC_NOTE}`;

const BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE =
  `Hi! 👋\n\n` +
  `Thanks for your interest! This issue supports ` +
  `**self-assignment**. **Comment \`/assign\` to assign ` +
  `yourself.**\n\n` +
  `Visit [Contributing guidelines]` +
  `(https://learningequality.org/contributing-to-our-open-code-base/)` +
  ` to learn about the contributing process. 😊${GSOC_NOTE}`;

const BOT_MESSAGE_PULL_REQUEST = author =>
  `👋 Hi @${author}, thanks for contributing! \n\n **For the review process to begin, please verify that the following is satisfied:**\n\n- [ ] **Contribution is aligned with our [contributing guidelines](https://learningequality.org/contributing-to-our-open-code-base)**\n- [ ] **Pull request description has correctly filled _AI usage_ section & follows our AI guidance:**\n\n    <details>\n    <summary><b><i>AI guidance</i></b></summary>\n\n    <br>\n\n    **State explicitly whether you didn't use or used AI & how.**\n\n    If you used it, ensure that the PR is aligned with [Using AI](https://learningequality.org/contributing-to-our-open-code-base/#using-generative-ai) as well as our DEEP framework. DEEP asks you:\n\n    - **Disclose** — Be open about when you've used AI for support.\n    - **Engage critically** — Question what is generated. Review code for correctness and unnecessary complexity.\n    - **Edit** — Review and refine AI output. Remove unnecessary code and verify it still works after your edits.\n    - **Process sharing** — Explain how you used the AI so others can learn.\n\n    <br>\n\n    Examples of good disclosures:\n\n    > "I used Claude Code to implement the component, prompting it to follow the pattern in ComponentX. I reviewed the generated code, removed unnecessary error handling, and verified the tests pass."\n\n    > "I brainstormed the approach with Gemini, then had it write failing tests for the feature. After reviewing the tests, I used Claude Code to generate the implementation. I refactored the output to reduce verbosity and ran the full test suite."\n\n    </details>\n\n**📢✨ Before we assign a reviewer:**\n\n- **\`@rtibblesbot\` will pre-review this pull request.** Its comments are generated by an LLM, and should be evaluated accordingly.\n- **We'll also invite community pre-review.** See the [community review guidance](${COMMUNITY_REVIEW_GUIDANCE_URL}) for both authors and reviewers.\n\nAlso check that issue requirements are satisfied & you ran \`pre-commit\` locally.\n\n**Pull requests that don't follow the guidelines will be closed.**\n\n**Reviewer assignment can take up to 2 weeks.**`;

const LABEL_UNLINKED = 'unlinked';
const PR_UNLINKED_MAX_DAYS = 7;

const BOT_MESSAGE_UNLINKED_DEADLINE = `**Pull requests with no linked issue are closed after ${PR_UNLINKED_MAX_DAYS} days.**`;

const BOT_MESSAGE_LINK_ISSUE = `**📎 We couldn't find an issue linked to this pull request.** Please edit the description and link the issue assigned to you under **References**, for example \`Fixes #123\` or \`Closes #123\`. A plain \`#123\` mention doesn't link the PR to the issue. ${BOT_MESSAGE_UNLINKED_DEADLINE}\n\n**Open an issue and get assigned to it before you open a pull request.** Visit [Contributing guidelines](https://learningequality.org/contributing-to-our-open-code-base) to learn about the contributing process.`;

const BOT_MESSAGE_LINKED_ISSUE = number =>
  `**📎 We linked this pull request to #${number}, the issue assigned to you.** Next time, link it yourself with \`Closes #${number}\` under **References**.`;

const BOT_MESSAGE_LINK_WHICH_ISSUE = numbers =>
  `**📎 This pull request mentions more than one issue assigned to you: ${numbers.map(number => `#${number}`).join(', ')}.** Please edit the description and add \`Closes #123\` under **References** to say which one this pull request closes. ${BOT_MESSAGE_UNLINKED_DEADLINE}`;

const ACCOUNT_RECENT_DAYS = 7;
const ACCOUNT_CLOSED_DAYS = 90;

// learningequality/coding-agent parses this marker, and trusts it only in comments
// by learning-equality-bot[bot].
const ACCOUNT_SIGNALS_MARKER = fields => `<!-- ACCOUNT_SIGNALS: ${fields.join(' ')} -->`;

const BOT_MESSAGE_ACCOUNT_SPAM_FLAGGED = `GitHub has hidden this account's profile, which it does for accounts it flags as spam. If that's a mistake, GitHub Support can review it.`;

const plural = (count, unit) => `${count} ${count === 1 ? unit : `${unit}s`}`;

const BOT_MESSAGE_ACCOUNT_AGE = days =>
  `This GitHub account is ${days < 365 ? plural(days, 'day') : plural(Math.floor(days / 365), 'year')} old.`;

const BOT_MESSAGE_ACCOUNT_RECENT = (count, repos, partial) =>
  `In the past ${ACCOUNT_RECENT_DAYS} days it opened ${plural(count, 'pull request')} in ${partial ? 'at least ' : ''}${repos} ${repos === 1 ? 'repository' : 'repositories'}.`;

const BOT_MESSAGE_ACCOUNT_UNMERGED = (opened, closed, unmerged) =>
  `In the past ${ACCOUNT_CLOSED_DAYS} days it opened ${plural(opened, 'pull request')}; ${
    closed === 0
      ? 'none were closed'
      : `${closed} ${closed === 1 ? 'was' : 'were'} closed, ${unmerged} of them not merged`
  }.`;

const BOT_MESSAGE_ACCOUNT_ORG_CLOSED = count =>
  `${count === 0 ? 'None' : count} of its earlier pull requests to Learning Equality ${count === 1 ? 'was' : 'were'} closed without merging.`;

const BOT_MESSAGE_PULL_REQUEST_UNASSIGNED = (author, issueUrl) =>
  `👋 Hi @${author}, thanks for your interest! \n\n **We're closing this pull request because ${issueUrl} isn't assigned to you.** We check and assign issues before work on them starts. Comment on the issue to ask to be assigned, and open a new pull request once you are. Visit [Contributing guidelines](https://learningequality.org/contributing-to-our-open-code-base) to learn about the contributing process.${GSOC_NOTE}`;

const BOT_MESSAGE_PULL_REQUEST_UNLINKED_CLOSED =
  `**Closing this pull request because no issue has been linked to it after ${PR_UNLINKED_MAX_DAYS} days.** ` +
  `Pull requests must close an issue assigned to their author. Once you're assigned to one, ` +
  `open a new pull request that links it.`;

const BOT_MESSAGE_PULL_REQUEST_CLOSED = (author, issueUrl) =>
  `👋 Hi @${author}, thanks for your interest! \n\n **We're closing this pull request because ${issueUrl} is assigned to someone else.** Visit [Contributing guidelines](https://learningequality.org/contributing-to-our-open-code-base) to learn about the contributing process and how to find suitable issues. If there are no unassigned 'help wanted' issues available, please wait until new ones are added. \n\n We really appreciate your willingness to help. 😊${GSOC_NOTE}`;

// How long an assignee can go without progress, unless they are waiting on us
const INACTIVITY_DAYS = 14;

const BOT_MESSAGE_UNASSIGNED = assignees =>
  `Automatically unassigning ${assignees.map(login => `@${login}`).join(', ')} due to inactivity ` +
  `(no progress for ${INACTIVITY_DAYS} days). ` +
  `**You can't self-assign issues for the next ${ASSIGN_COOLDOWN_DAYS} days.** ` +
  `After that, you're welcome to pick up this or another issue. Thank you!`;

const BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED = (author, issueUrl) =>
  `Hi @${author}! 👋\n\n` +
  `**We're closing this pull request because you were unassigned from ${issueUrl} for inactivity ` +
  `(no progress for ${INACTIVITY_DAYS} days).** ` +
  `If you're assigned to the issue again, a maintainer can reopen it.\n\n` +
  `Thank you for the work you've put in. 😊${GSOC_NOTE}`;

// When unassign-inactive-issues runs, in UTC, as in its cron in automation-registry.yml
const SWEEP_TIME = { weekday: 1, hour: 0, minute: 1 };

const INACTIVITY_REMINDER_MARKER = author => `<!-- INACTIVITY_REMINDER: ${author} -->`;

const INACTIVITY_REMINDERS = {
  feedback: (url, date) =>
    `[This feedback](${url}) on your pull request is waiting for you. ` +
    `**Please review it and push the necessary changes before ${date}, or you'll be unassigned ` +
    `from this issue and your pull request will be closed.**`,
  conflicts: (url, date) =>
    `Your pull request ${url} has merge conflicts. ` +
    `**Please resolve them before ${date}, or you'll be unassigned from this issue and your pull ` +
    `request will be closed.**`,
  draft: (url, date) =>
    `Your draft pull request ${url} has had no changes for a while. ` +
    `**Please push a commit or mark it ready for review before ${date}, or you'll be unassigned ` +
    `from this issue and your pull request will be closed.**`,
  pullRequest: (url, date) =>
    `We can't see an open pull request from you for this issue. ` +
    `**Please open one before ${date}, or you'll be unassigned.** ` +
    `A draft is fine if you're still working on it.`,
};

// waitingFor says what the assignee has to act on: { type, url }, as in INACTIVITY_REMINDERS. With
// feedback, conflictsUrl is their pull request if it also has merge conflicts.
const BOT_MESSAGE_INACTIVITY_REMINDER = (author, waitingFor, date) =>
  `${INACTIVITY_REMINDER_MARKER(author)}\n\n` +
  `Hi @${author}! 👋\n\n` +
  `${INACTIVITY_REMINDERS[waitingFor.type](waitingFor.url, date)}\n\n` +
  (waitingFor.conflictsUrl
    ? `**Please also resolve the merge conflicts in ${waitingFor.conflictsUrl} by then.**\n\n`
    : '') +
  `If you can no longer work on this, ask to be unassigned so others can pick it up. 😊${GSOC_NOTE}`;

const LABEL_MERGE_CONFLICT = 'merge-conflict';
const MERGE_CONFLICT_MARKER = '<!-- MERGE_CONFLICT -->';
const MERGE_CONFLICT_BASE = /<!-- MERGE_CONFLICT_BASE: (\w+) -->/;

const BOT_MESSAGE_MERGE_CONFLICT = (author, baseBranch, baseOid) =>
  `${MERGE_CONFLICT_MARKER}\n<!-- MERGE_CONFLICT_BASE: ${baseOid} -->\n\n` +
  `Hi @${author}! 👋\n\n` +
  `**This pull request has merge conflicts with \`${baseBranch}\`, so it can't be merged. ` +
  `Please [resolve them](https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/addressing-merge-conflicts) ` +
  `and push the result.** This comment goes away once they're resolved.\n\n` +
  `If you're assigned to the issue this pull request closes, conflicts left unresolved for ` +
  `${INACTIVITY_DAYS} days count as inactivity: you'd be unassigned and the pull request closed.`;

const HOLIDAY_MESSAGE = (startDate, endDate) =>
  `Season's greetings! 👋 \n\n We'd like to thank everyone for another year of fruitful collaborations, engaging discussions, and for the continued support of our work. **Learning Equality will be on holidays from ${startDate} to ${endDate}.** We look forward to much more in the new year and wish you a very happy holiday season!${GSOC_NOTE}`;

const pluralize = (count, singular, plural = `${singular}s`) => (count === 1 ? singular : plural);

const thereAre = count => `There ${count === 1 ? 'is' : 'are'} ${count}`;

const CONTRIBUTING_GUIDELINES_URL =
  'https://learningequality.org/contributing-to-our-open-code-base/';

const SLACK_MESSAGE_CONTRIBUTION_OPPORTUNITIES = ({ assigned, unassignedIssues, reviews }) =>
  `:mega::sparkles: *Contribution opportunities update*\n\n` +
  `Hi to the community from the team!\n\n` +
  (assigned === null
    ? ''
    : `• In the past 7 days, ${assigned} ‘help wanted’ ` +
      `${pluralize(assigned, 'issue was', 'issues were')} assigned to volunteers ` +
      `:gratitude-thank-you:\n`) +
  `• *${thereAre(unassignedIssues)} <${HELP_WANTED_ISSUES_URL}|unassigned ‘help wanted’ ` +
  `${pluralize(unassignedIssues, 'issue')}>*\n` +
  `• *${thereAre(reviews)} <${COMMUNITY_REVIEW_PULLS_URL}|${pluralize(reviews, 'community review')}> ` +
  `available. See <${COMMUNITY_REVIEW_GUIDANCE_URL}|Community review guidance>.*\n\n` +
  `*:question:What to do when there are no ‘help wanted’*\n\n` +
  `• Wait for new ‘help wanted’ and meanwhile work on community reviews. ` +
  `They are as valuable as ‘help wanted’.\n` +
  `• If you’re preparing for Google Summer of Code, study the codebase in depth. ` +
  `Candidates are selected based on the quality of their proposal, ` +
  `not the number of prior pull requests.\n` +
  `• We generally can’t open more contribution opportunities than above and only accept ` +
  `work on ‘help wanted’ issues, which we label based on our priorities.\n\n` +
  `_If you’re new to our codebases, please read ` +
  `<${CONTRIBUTING_GUIDELINES_URL}|Contributing guidelines> carefully. ` +
  `Pay extra attention to <${CONTRIBUTING_GUIDELINES_URL}#using-generative-ai|Using generative AI>. ` +
  `If you’re preparing for Google Summer of Code, see our ` +
  `<${CONTRIBUTING_GUIDELINES_URL}#google-summer-of-code|GSoC guidelines>. Thank you!_`;

const BOT_MESSAGE_RTIBBLESBOT_REVIEW = `📢✨ **Before we assign a reviewer, we'll turn on \`@rtibblesbot\` to pre-review. Its comments are generated by an LLM, and should be evaluated accordingly.**`;

const BOT_MESSAGE_COMMUNITY_REVIEW = `📢✨ **Before we assign a reviewer, we'll invite community pre-review. See the [community review guidance](${COMMUNITY_REVIEW_GUIDANCE_URL}) for both authors and reviewers.**`;

const BOT_MESSAGE_ISSUE_VALIDATION =
  `🔍 **Thanks for opening this issue!** @rtibblesbot will check it against the code ` +
  `and comment with its findings.\n\n` +
  `**What happens next:**\n\n` +
  `- The \`${LABEL_COMMUNITY_ISSUE_REVIEW}\` label stays on until the review comment is posted.\n` +
  `- The comment identifies the files, lines, or commits examined so you can follow the ` +
  `reasoning and respond if you disagree.\n` +
  `- If the check confirms the issue, @rtibblesbot may also correct the title and ` +
  `description. GitHub preserves the edit history, so the original text remains available.\n` +
  `- @rtibblesbot's comments are LLM-generated, so please evaluate them critically.\n\n` +
  `A maintainer decides what happens next. This check does not close the issue.`;

const LABEL_NEEDS_TEMPLATE = 'needs-template';
const ISSUE_TEMPLATE_MAX_DAYS = 7;
const ISSUE_TEMPLATE_MARKER = '<!-- issue-template-check -->';

const BOT_MESSAGE_ISSUE_TEMPLATE_CLOSED =
  `**Closing this issue because its description still doesn't follow an issue template ` +
  `after ${ISSUE_TEMPLATE_MAX_DAYS} days.** Once you've edited it to follow one, ` +
  `comment here and a maintainer can reopen it.`;

// Repositories to include in PR statistics reports
const PR_STATS_REPOS = [
  'kolibri',
  'studio',
  'kolibri-design-system',
  'le-utils',
  '.github',
  'ricecooker',
  'morango',
];

// Repositories in which we accept open-source contributions
const COMMUNITY_REPOS = [...PR_STATS_REPOS];

const CONTRIBUTOR_PROJECT_NUMBER = 35;
const IN_FLIGHT_CAPS = {
  default: { GFI: 5, HW: 5 },
  kolibri: { GFI: 10, HW: 5 },
};
const RELEASES_PER_DAY = 1;

// Every place GitHub reads a pull request template from. The contents API is
// case sensitive, so both spellings are needed.
const PR_TEMPLATE_PATHS = [
  '.github/pull_request_template.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'pull_request_template.md',
  'PULL_REQUEST_TEMPLATE.md',
  'docs/pull_request_template.md',
  'docs/PULL_REQUEST_TEMPLATE.md',
];

// This repo's own template, which applies to a repo holding none of its own.
const PR_TEMPLATE_TARGET = '.github/PULL_REQUEST_TEMPLATE.md';

module.exports = {
  LE_BOT_USERNAME,
  BOT_USERNAMES,
  MAINTAINER_TEAMS,
  CLOSE_CONTRIBUTORS,
  KEYWORDS_DETECT_ASSIGNMENT_REQUEST,
  ISSUE_LABEL_HELP_WANTED,
  GSOC_NOTE,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  MAX_ASSIGNED_ISSUES,
  ASSIGN_COOLDOWN_DAYS,
  MIN_MERGED_PULL_REQUESTS,
  ASSIGN_GUIDANCE_MARKER,
  BOT_MESSAGE_ISSUE_NOT_OPEN,
  BOT_MESSAGE_ALREADY_ASSIGNED,
  BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE,
  BOT_MESSAGE_HELP_WANTED_GUIDANCE,
  BOT_MESSAGE_ASSIGN_SUCCESS,
  BOT_MESSAGE_ASSIGN_CHECK_FAILED,
  ASSIGN_HISTORY_UNKNOWN_MARKER,
  BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN,
  BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN,
  BOT_MESSAGE_ASSIGN_BLOCKED,
  BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD,
  BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE,
  BOT_MESSAGE_KEYWORD_HELP_WANTED,
  BOT_MESSAGE_PULL_REQUEST,
  BOT_MESSAGE_LINK_ISSUE,
  BOT_MESSAGE_LINKED_ISSUE,
  BOT_MESSAGE_LINK_WHICH_ISSUE,
  INACTIVITY_DAYS,
  BOT_MESSAGE_UNASSIGNED,
  SWEEP_TIME,
  INACTIVITY_REMINDER_MARKER,
  BOT_MESSAGE_INACTIVITY_REMINDER,
  BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED,
  LABEL_MERGE_CONFLICT,
  MERGE_CONFLICT_MARKER,
  MERGE_CONFLICT_BASE,
  BOT_MESSAGE_MERGE_CONFLICT,
  ACCOUNT_RECENT_DAYS,
  ACCOUNT_CLOSED_DAYS,
  ACCOUNT_SIGNALS_MARKER,
  BOT_MESSAGE_ACCOUNT_SPAM_FLAGGED,
  BOT_MESSAGE_ACCOUNT_AGE,
  BOT_MESSAGE_ACCOUNT_RECENT,
  BOT_MESSAGE_ACCOUNT_UNMERGED,
  BOT_MESSAGE_ACCOUNT_ORG_CLOSED,
  BOT_MESSAGE_PULL_REQUEST_CLOSED,
  BOT_MESSAGE_PULL_REQUEST_UNASSIGNED,
  BOT_MESSAGE_PULL_REQUEST_UNLINKED_CLOSED,
  LABEL_UNLINKED,
  PR_UNLINKED_MAX_DAYS,
  BOT_MESSAGE_RTIBBLESBOT_REVIEW,
  RTIBBLESBOT_USERNAME,
  LABEL_COMMUNITY_REVIEW,
  BOT_MESSAGE_COMMUNITY_REVIEW,
  LABEL_COMMUNITY_ISSUE_REVIEW,
  ISSUE_VALIDATION_MARKER,
  ISSUE_VALIDATION_DUPLICATE_VERDICT,
  ISSUE_VALIDATION_FOLLOW_UPS,
  ISSUE_VALIDATION_NO_VERDICT,
  ISSUE_VALIDATION_NO_VERDICT_FOLLOW_UP,
  ISSUE_REVIEW_MAX_DAYS,
  BOT_MESSAGE_ISSUE_VALIDATION,
  LABEL_NEEDS_TEMPLATE,
  ISSUE_TEMPLATE_MAX_DAYS,
  ISSUE_TEMPLATE_MARKER,
  BOT_MESSAGE_ISSUE_TEMPLATE_CLOSED,
  TEAMS_WITH_CLOSE_CONTRIBUTORS,
  HOLIDAY_MESSAGE,
  SLACK_MESSAGE_CONTRIBUTION_OPPORTUNITIES,
  HELP_WANTED_ISSUES_URL,
  COMMUNITY_REVIEW_PULLS_URL,
  COMMUNITY_REVIEW_GUIDANCE_URL,
  PR_STATS_REPOS,
  COMMUNITY_REPOS,
  CONTRIBUTOR_PROJECT_NUMBER,
  IN_FLIGHT_CAPS,
  RELEASES_PER_DAY,
  PR_TEMPLATE_PATHS,
  PR_TEMPLATE_TARGET,
};
