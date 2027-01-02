# `contributor-issue-comment`

Manages GitHub issue comments. Sends Slack notifications and GitHub bot replies.

| Contributor type | Issue type | Comment type | #support-dev | #support-dev-notifications | GitHub bot | GitHub bot message |
|------------------|------------|--------------|--------------|---------------------------|------------|-------------------|
| **Core team** | Any | Any | No | No | No | - |
| **Close contributor** | Any | regular, [assign keyword][assign-keywords] | **Yes** | No | No | - |
| **Issue creator** | `help-wanted` | regular, [assign keyword][assign-keywords] | **Yes** | No | No | - |
| **Issue creator** | Private | regular, [assign keyword][assign-keywords] | No | Yes | No | - |
| **Other** | Private | regular | No | Yes | No | - |
| **Other** | Private | [assign keyword][assign-keywords] | No | Yes | Yes`*` | `BOT_MESSAGE_ISSUE_NOT_OPEN` |
| **Other** | Unassigned `help-wanted` (not good first issue) | regular | **Yes** | No | No | - |
| **Other** | Unassigned `help-wanted` (not good first issue) | [assign keyword][assign-keywords] | **Yes** | No | Yes`*` | `BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE` at or above the merge threshold, otherwise `BOT_MESSAGE_KEYWORD_HELP_WANTED` |
| **Other** | Unassigned `help-wanted`, removed for inactivity in the last 7 days | [assign keyword][assign-keywords] | **Yes** | No | Yes`*` | `BOT_MESSAGE_ASSIGN_BLOCKED` |
| **Other** | Unassigned `help-wanted` + good first issue | regular | **Yes** | No | No | - |
| **Other** | Unassigned `help-wanted` + good first issue | [assign keyword][assign-keywords] | **Yes** | No | Yes`*` | `BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE` |
| **Other** | `help-wanted` assigned to commenter | regular, [assign keyword][assign-keywords] | **Yes** | No | No | - |
| **Other** | `help-wanted` assigned to someone else | regular | No | Yes | No | - |
| **Other** | `help-wanted` assigned to someone else | [assign keyword][assign-keywords] | No | Yes | Yes`*` | `BOT_MESSAGE_ALREADY_ASSIGNED` |
| **Close contributor** | Private | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ISSUE_NOT_OPEN` |
| **Close contributor** | `help-wanted` assigned to commenter | `/assign` command | No | No | No | - (silent no-op) |
| **Close contributor** | `help-wanted` assigned to someone else | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ALREADY_ASSIGNED` |
| **Close contributor** | Unassigned `help-wanted`, removed for inactivity in the last 7 days | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_BLOCKED` |
| **Close contributor** | Unassigned `help-wanted`, GitHub activity not visible | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN` |
| **Close contributor** | Unassigned `help-wanted`, GitHub activity still not visible on a second attempt | `/assign` command | **Yes** | Yes | Yes | `BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN` |
| **Close contributor** | Unassigned `help-wanted` (not good first issue), below the merge threshold | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD` |
| **Close contributor** | Unassigned `help-wanted` (not good first issue), at or above the merge threshold | `/assign` command | No | Yes | Yes | As for a good first issue: limit, progress gate, then `BOT_MESSAGE_ASSIGN_SUCCESS` |
| **Close contributor** | Unassigned `help-wanted` + good first issue, under limit | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_SUCCESS` |
| **Close contributor** | Unassigned `help-wanted` + good first issue, at limit | `/assign` command | No | Yes | Yes | Dynamic at-limit message |
| **Close contributor** | Unassigned `help-wanted` + good first issue, one assigned issue without a PR in review | `/assign` command | No | Yes | Yes | Dynamic no-PR message naming that issue |
| **Close contributor** | Unassigned `help-wanted` + good first issue, assigned issue, PR or unassignment lookup fails | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_CHECK_FAILED` |
| **Issue creator** | Private | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ISSUE_NOT_OPEN` |
| **Issue creator** | `help-wanted` assigned to commenter | `/assign` command | No | No | No | - (silent no-op) |
| **Issue creator** | `help-wanted` assigned to someone else | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ALREADY_ASSIGNED` |
| **Issue creator** | Unassigned `help-wanted`, removed for inactivity in the last 7 days | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_BLOCKED` |
| **Issue creator** | Unassigned `help-wanted`, GitHub activity not visible | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN` |
| **Issue creator** | Unassigned `help-wanted`, GitHub activity still not visible on a second attempt | `/assign` command | **Yes** | Yes | Yes | `BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN` |
| **Issue creator** | Unassigned `help-wanted` (not good first issue), below the merge threshold | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD` |
| **Issue creator** | Unassigned `help-wanted` (not good first issue), at or above the merge threshold | `/assign` command | No | Yes | Yes | As for a good first issue: limit, progress gate, then `BOT_MESSAGE_ASSIGN_SUCCESS` |
| **Issue creator** | Unassigned `help-wanted` + good first issue, under limit | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_SUCCESS` |
| **Issue creator** | Unassigned `help-wanted` + good first issue, at limit | `/assign` command | No | Yes | Yes | Dynamic at-limit message |
| **Issue creator** | Unassigned `help-wanted` + good first issue, one assigned issue without a PR in review | `/assign` command | No | Yes | Yes | Dynamic no-PR message naming that issue |
| **Issue creator** | Unassigned `help-wanted` + good first issue, assigned issue, PR or unassignment lookup fails | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_CHECK_FAILED` |
| **Other** | Private | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ISSUE_NOT_OPEN` |
| **Other** | `help-wanted` assigned to commenter | `/assign` command | No | No | No | - (silent no-op) |
| **Other** | `help-wanted` assigned to someone else | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ALREADY_ASSIGNED` |
| **Other** | Unassigned `help-wanted`, removed for inactivity in the last 7 days | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_BLOCKED` |
| **Other** | Unassigned `help-wanted`, GitHub activity not visible | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN` |
| **Other** | Unassigned `help-wanted`, GitHub activity still not visible on a second attempt | `/assign` command | **Yes** | Yes | Yes | `BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN` |
| **Other** | Unassigned `help-wanted` (not good first issue), below the merge threshold | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD` |
| **Other** | Unassigned `help-wanted` (not good first issue), at or above the merge threshold | `/assign` command | No | Yes | Yes | As for a good first issue: limit, progress gate, then `BOT_MESSAGE_ASSIGN_SUCCESS` |
| **Other** | Unassigned `help-wanted` + good first issue, under limit | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_SUCCESS` |
| **Other** | Unassigned `help-wanted` + good first issue, at limit | `/assign` command | No | Yes | Yes | Dynamic at-limit message |
| **Other** | Unassigned `help-wanted` + good first issue, one assigned issue without a PR in review | `/assign` command | No | Yes | Yes | Dynamic no-PR message naming that issue |
| **Other** | Unassigned `help-wanted` + good first issue, assigned issue, PR or unassignment lookup fails | `/assign` command | No | Yes | Yes | `BOT_MESSAGE_ASSIGN_CHECK_FAILED` |

`*` There is an additional optimization that prevents more than one bot message per hour to not overwhelm issue comment section

**`/assign` command** applies to all external contributors (close contributors, issue creators). Detected when the comment contains `/assign` as a standalone word (`/assign me` matches, `/assignee` does not). `/assign` Slack activity goes to `#support-dev-notifications` only, except when a contributor's GitHub activity is still not visible on a second attempt: that also goes to `#support-dev`.

**`/assign` label states:**

| Issue has | Who can self-assign | Guidance comment |
|---|---|---|
| `good first issue` | anyone | `BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE` |
| `help wanted` only | contributors with `MIN_MERGED_PULL_REQUESTS` (3) or more merged pull requests | `BOT_MESSAGE_HELP_WANTED_GUIDANCE` |
| neither | nobody | none |

The merge count is one search for public merged pull requests the contributor authored anywhere in the organization. If the count can't be read, the bot declines with `BOT_MESSAGE_ASSIGN_CHECK_FAILED`. Hidden activity is declined earlier, by the self-assign block check. The threshold check runs after the already-assigned check and the self-assign block, and before the limit.

**Self-assign block:** When the weekly `unassign-inactive-issues` run removes a contributor, they cannot self-assign any issue in the community repos for `ASSIGN_COOLDOWN_DAYS` (7) days. The run is the only automation that unassigns, so a removal by `learning-equality-bot[bot]` identifies it. A removal by anyone else starts no block. A maintainer can assign a blocked contributor by hand, which does not end the block.

Before assigning someone, the bot checks whether they were removed for inactivity in the last 7 days. If this can't be established, it doesn't assign them, and replies as follows:

- **If their GitHub activity is hidden,** it asks them to make their profile public and try again. If that doesn't help, it tells them a maintainer will have a look and notifies `#support-dev`.
- **If GitHub has a temporary problem,** it asks them to try again in a few minutes.

**`/assign` cross-repo limit:** Contributors can have up to 2 assigned issues across all community repos (`COMMUNITY_REPOS`). Issues unassigned within the last 7 days count toward the limit (`currentAssignments + recentUnassignments >= MAX_ASSIGNED_ISSUES`).

**`/assign` progress gate:** A contributor holding one issue gets a second only when one of their own open pull requests that is in review links that issue as closing (closing keyword or Development sidebar). A contributor waiting on review feedback can take another issue meanwhile. A draft does not count, nor does a bare mention or a closed pull request. The decline names the issue waiting for a pull request and says that dropping it starts the cooldown. If the assigned issue or pull request lookup fails, the bot declines and asks the contributor to try again. Assignment by a maintainer is not gated.

In `scripts/constants.js` set:
- `BOT_MESSAGE_ISSUE_NOT_OPEN`: _Issue not open for contribution_ message text
- `BOT_MESSAGE_ALREADY_ASSIGNED`: _Issue already assigned_ message text
- `BOT_MESSAGE_ASSIGN_SUCCESS`: Assignment confirmation message
- `BOT_MESSAGE_ASSIGN_CHECK_FAILED`: Decline when the assigned issue, pull request, unassignment or merged pull request count lookup fails
- `BOT_MESSAGE_ASSIGN_BLOCKED`: Reply during the self-assign block, naming the issue and the days remaining
- `BOT_MESSAGE_ASSIGN_HISTORY_UNKNOWN`: Decline when the contributor's activity is not visible, pointing to their profile visibility
- `BOT_MESSAGE_ASSIGN_HISTORY_STILL_UNKNOWN`: Decline when that happens again, saying a maintainer will have a look
- `BOT_MESSAGE_ASSIGN_BELOW_MERGE_THRESHOLD`: Decline on a `help wanted` issue below the merge threshold, naming the threshold and the count
- `BOT_MESSAGE_KEYWORD_GOOD_FIRST_ISSUE`: Keyword reply with `/assign` guidance
- `BOT_MESSAGE_KEYWORD_HELP_WANTED`: Keyword reply on a `help wanted` issue below the merge threshold, or with an unknown count

[assign-keywords]: https://github.com/learningequality/.github/blob/main/scripts/constants.js#L51

# `good-first-issue-comment`

Posts a guidance comment when the `good first issue` or `help wanted` label is applied to an issue. Explains the `/assign` command, issue limits, cooldown, and links to contributing guidelines.

- Posts `BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE` when the issue has `good first issue`, and `BOT_MESSAGE_HELP_WANTED_GUIDANCE` when it has `help wanted` alone
- Adds `help wanted` to a `good first issue` that lacks it; that label event then posts the comment and updates the header
- Deletes any previous guidance comment from the bot before posting a new one
- Identified by the `<!-- ASSIGN_GUIDANCE -->` HTML comment marker

In `scripts/constants.js` set:
- `BOT_MESSAGE_GOOD_FIRST_ISSUE_GUIDANCE`: Guidance message text for a `good first issue`
- `BOT_MESSAGE_HELP_WANTED_GUIDANCE`: Guidance message text for `help wanted` alone

# `release-contributor-issues`

Labels contributor issues one at a time from the Community Contributor Issue Backlog project, while maintainers have room to review what they lead to. It runs hourly in this repo, not through `automation.yml`.

Each run, each repo in `COMMUNITY_REPOS` and each Track (GFI, HW) is drawn with a chance of `RELEASES_PER_DAY` in 24, about once a day at an unpredictable hour, so no timezone sees releases first. A drawn repo and track releases its first Ready item in project order that is open, unassigned and not blocked by an open issue, while fewer than its cap in `IN_FLIGHT_CAPS` of its issues are in flight. Releasing applies `good first issue` for GFI or `help wanted` for HW, which starts `good-first-issue-comment`, and sets Status to Open.

The track's issues are the repo's open issues labelled `good first issue` for GFI, and `help wanted` without `good first issue` for HW, whether in the project or not. One is in flight while it is:

- unassigned
- assigned with no open linked pull request
- assigned with a pull request that waits on us, by the test `unassign-inactive-issues` uses: no feedback from a maintainer or `rtibblesbot` left unanswered by a commit, and no merge conflicts that `merge-conflict-alert` commented on
- assigned and its activity can't be read

A pull request the contributor has to act on, a draft or one with unanswered feedback or unresolved conflicts, does not count: `unassign-inactive-issues` bounds how long they hold it.

A run by hand draws every repo and track. Its `dry_run`, on by default, logs what would be released.

In `scripts/constants.js` set:
- `CONTRIBUTOR_PROJECT_NUMBER`: The project's number
- `IN_FLIGHT_CAPS`: The cap for each track, by repo, with `default` for a repo not listed
- `RELEASES_PER_DAY`: The expected releases per repo and track a day, while under the cap

# `contributor-pr-reply`

Sends reply to a community pull request, and acts on the issue that pull request closes.

What happens depends on who the linked issue is assigned to:

- assigned to the author: sends the reply, then requests `rtibblesbot` for review and adds the `community-review` label
- assigned to someone else, or to no one: posts a closing message instead of the reply, closes the pull request, and notifies Slack
- no issue linked: sends the reply, asks for an issue to be linked under `## References`, and adds the `unlinked` label

An issue counts as linked only when the description closes it, for example `Fixes #123`. Assignments on any other issue are ignored. If the author is assigned to any linked issue, the pull request is not closed. Close contributors are never closed or labelled `unlinked`.

When nothing is linked, the automation reads the description for open issues in the same repository, as `#123`, `owner/repo#123`, or an issue URL, outside code and HTML comments, and links some itself:

- on a base other than the default branch, where GitHub ignores closing keywords: every issue after a closing keyword, whoever it is assigned to
- otherwise, the one mentioned issue assigned to the author; the reply names it
- several mentioned issues assigned to the author link none; the reply names them and asks which one

It runs on `opened`, and again on `edited` when the description changes. An edit sends no reply: it closes, labels, or removes `unlinked` by the rules above, and starts review only on a pull request that carried `unlinked`.

Every reply also states facts about the author's account, one line each, for maintainers and `rtibblesbot`; none changes what the automation does. The marker field follows each:

- `age`: days since the account was created
- `recent`, `repos`: pull requests opened across GitHub in the past `ACCOUNT_RECENT_DAYS` (7) days, and how many repositories the first 100 of them span (`+` when there were more)
- `opened`, `closed`, `unmerged`: pull requests it opened across GitHub in the past `ACCOUNT_CLOSED_DAYS` (90) days, how many of those are closed, and how many of the closed are unmerged
- `org_unmerged`: its pull requests in the organization closed unmerged
- `hidden`: `GET /users/{login}` answers 404, as GitHub does for an account it flags as spam; search refuses such a login, so this is the only line

The reply ends with `<!-- ACCOUNT_SIGNALS: <fields> -->`, space-separated `name=value` in the order above, then `unread` if any read failed; a field whose read failed is left out. `learningequality/coding-agent` parses it from comments by `learning-equality-bot[bot]`, so keep the format.

The weekly `unassign-inactive-issues` run closes every open pull request labelled `unlinked` for longer than `PR_UNLINKED_MAX_DAYS` days, except a close contributor's. It re-reads the links first, because a link added from the Development sidebar fires no `edited` event: a pull request now linked to its author's issue loses the label and starts review instead.

In `scripts/constants.js` set:
- `BOT_MESSAGE_PULL_REQUEST`: Message text
- `BOT_MESSAGE_LINK_ISSUE`: Text added when no issue is linked
- `BOT_MESSAGE_LINKED_ISSUE`: Text added when the automation linked the author's issue
- `BOT_MESSAGE_LINK_WHICH_ISSUE`: Text added when several mentioned issues are assigned to the author
- `BOT_MESSAGE_PULL_REQUEST_CLOSED`: Closing message when the issue is assigned to someone else
- `BOT_MESSAGE_PULL_REQUEST_UNASSIGNED`: Closing message when the issue is assigned to no one
- `BOT_MESSAGE_PULL_REQUEST_UNLINKED_CLOSED`: Closing message from the sweep when still no issue is linked
- `PR_UNLINKED_MAX_DAYS`: How long `unlinked` stays on before the sweep closes the pull request
- `ACCOUNT_*`: The account signals' thresholds, and `ACCOUNT_SIGNALS_MARKER` the marker
- `BOT_MESSAGE_ACCOUNT_*`: Each account signal's line

# `unassign-inactive-issues`

Every Monday, unassigns contributors who have gone `INACTIVITY_DAYS` (14) days without progress, and closes their open pull requests that are linked to the issue. Progress means commits, and resolving merge conflicts. A comment, a reminder, or a thread resolved without a commit changes nothing.

The days are counted from:

| The assignee's linked pull request | Counted from |
|---|---|
| In review, with unanswered feedback | the first unanswered feedback |
| In review or a draft, with unresolved merge conflicts | the `merge-conflict-alert` comment |
| In review or a draft, with both | the earlier of the two |
| In review, with neither | not counted: they are waiting on us |
| A draft, with no unresolved merge conflicts | their last commit, or when it was opened, reopened or turned into a draft, if later |
| None open | the assignment, or when their last linked pull request closed, if later |

The days are never counted from before the assignment. With several open pull requests, one that is waiting on us is enough to keep the assignment; otherwise the latest date counts.

Nobody is unassigned without an `inactivity-reminder` comment sent since the date their days are counted from, or before the date in that comment. Without one, they wait for the next reminder and the run logs a warning. So a repository that has not merged the template sync with the Thursday schedule unassigns nobody.

**Feedback** is a maintainer's review, unless it is an approval with no inline comments, or an `rtibblesbot` review that leaves any finding open, in a thread or in its summary, except `praise`. A reply in an existing thread is not feedback. A later commit answers it, unless a maintainer or a bot made that commit. So does an approval by a maintainer with no inline comments. A later `rtibblesbot` review that leaves nothing open answers the bot's own feedback, not a maintainer's.

**Merge conflicts** count once `merge-conflict-alert` has commented on them, and until they are resolved: no other commit ends them. The run reads the current state, so conflicts resolved since the last daily run don't count, nor do new ones that came after them. If GitHub still hasn't computed that state after several tries, the run skips the assignee and logs a warning.

A linked pull request is one by the assignee that closes the issue, through a closing keyword or the Development sidebar. Organization members and site admins are never unassigned. If the activity or membership of an assignee can't be read, the run skips them and logs a warning.

In `scripts/constants.js` set:
- `INACTIVITY_DAYS`: How long an assignee can go without progress
- `BOT_MESSAGE_UNASSIGNED`: Comment on the issue
- `BOT_MESSAGE_PULL_REQUEST_INACTIVE_CLOSED`: Comment on each pull request it closes

# `inactivity-reminder`

Every Thursday, reminds each assignee whom `unassign-inactive-issues` would unassign the next Monday unless they act. By then they have gone at least 10 days without progress, and each gets one reminder, 4 days before the removal. The same assignees are exempt or skipped.

The comment goes on the issue and gives the date. It depends on what the assignee has to act on: unanswered feedback, merge conflicts, a stalled draft, or no open pull request. When conflicts came after unanswered feedback, it names both. It carries an `INACTIVITY_REMINDER` marker with their login, so running the workflow again posts no second one. If the earlier comments can't be read, it posts nothing and logs a warning.

A run by hand gives at least 3 days' notice: from Friday to Sunday, it gives the date of the Monday a week later.

In `scripts/constants.js` set:
- `BOT_MESSAGE_INACTIVITY_REMINDER`: Reminder text
- `INACTIVITY_REMINDERS`: The part of it that depends on what they have to act on

# `merge-conflict-alert`

Every day, asks contributors to resolve the merge conflicts of their open pull requests. Conflicts usually come from a merge to the base branch, for which GitHub sends no event.

- The first run that finds conflicts adds the `merge-conflict` label
- The next run that still finds them comments, once however long they last
- A run that finds them resolved deletes the comment and removes the label, so that later conflicts notify the author again
- A run that finds new conflicts after the reported ones were resolved deletes the comment, and the next run sends a new one. The reported ones are resolved once the pull request contains, by a merge or a rebase, the base branch commit that the comment records

Drafts and pull requests by maintainers and bots get neither. A labelled pull request that becomes a draft keeps both until its conflicts are resolved.

GitHub computes whether a pull request has conflicts only when asked. The run asks again for up to 25 seconds, then leaves the pull request as it is until the next day.

A run by hand counts as a daily run, so it comments on pull requests that an earlier run labelled the same day.

The date of the comment starts the days that `unassign-inactive-issues` counts. Without the daily schedule from the template sync, only runs by hand alert a repository's contributors.

In `scripts/constants.js` set:
- `BOT_MESSAGE_MERGE_CONFLICT`: Comment text
- `LABEL_MERGE_CONFLICT`: The label

# `pull-request-template`

Fails the run when a pull request description does not carry the sections its template requires. It runs on `opened`, `edited` and `reopened`, so a corrected description clears the check. Maintainers and bots are exempt.

The template is resolved the way GitHub resolves it: the repo's own copy first, in all six places GitHub reads them from, and this repo's `.github/PULL_REQUEST_TEMPLATE.md` next. It is read from the pull request's base branch, so a pull request cannot relax the rules it is judged by.

A section is required when its heading carries a `<!-- REQUIRED -->` comment in the template:

```markdown
## Summary
<!-- REQUIRED -->
```

A `###` heading can be marked too. A section runs to the next heading of the same or higher level, so a `##` section includes its `###` subsections. A body's heading matches the template's at either level and in any case.

A template that marks no section requires every level-two heading, so that a repo is strict rather than silently unchecked. To change what a repo requires, edit the markers in that repo's template. No change is required here.

Four states fail, and the log and comment name every one of them rather than stopping at the first:

- the heading is missing from the description
- the section holds no text, once HTML comments are stripped
- the section still holds the `…` placeholder
- the section still reads word for word as the template wrote it

A failure also posts one comment on the pull request listing the problems and linking the template. Later failures update that comment, and a pass deletes it.

# `issue-validation` and `issue-validation-done`

These two automations ask `rtibblesbot` to validate claims in contributor-submitted issues and track the review while it is in progress.

## `issue-validation`

Runs on `issues: [opened, edited, reopened]` for open issues whose opener is a contributor, in public repositories. `edited` and `reopened` only run while the issue carries `needs-template`, so issues opened before the check existed are never flagged.

It first checks the description against this repo's `.github/ISSUE_TEMPLATE/*.md`, using the `<!-- REQUIRED -->` rules of `pull-request-template`. The issue does not record which template it came from, so it passes if it satisfies any one of them.

- **Fails:** posts one comment naming the template it shares the most headings with and what that template still needs, and adds `needs-template`. No validation is requested.
- **Passes:** deletes that comment, removes `needs-template`, and requests validation, unless the issue already carries `community-issue-review`.

Validation is requested by a comment mentioning `@rtibblesbot` and the `community-issue-review` label. If a label does not exist in the repository, the add-label call creates it.

**The mention is essential.** The agent polls its GitHub notifications and has no inbound endpoint, so a mention is the only way to reach it. Adding a label does not generate a notification, and a handle inside backticks, as in `BOT_MESSAGE_RTIBBLESBOT_REVIEW`, does not trigger one either.

## `issue-validation-done`

Runs on `issue_comment: [created]`. It removes the `community-issue-review` label only when both conditions are met:

- The comment contains the `<!-- ISSUE_VALIDATION -->` marker.
- The comment author is `rtibblesbot`.

Both checks are necessary. Anyone can include the marker in a comment, and `rtibblesbot` also comments on issues for other reasons.

The leaf workflow tests both conditions in its job `if:`, as `resolve-bot-pr-threads` does, so an ordinary comment starts no runner. The script tests them again.

This logic cannot live in `contributor-issue-comment`, because that automation deliberately ignores bot comments.

It also posts one line to Slack `#support-dev` for every validation comment, so a maintainer knows to follow up. The line carries the verdict, a link to the comment, a link to the issue, the reporter's handle, and the follow-up the verdict calls for:

```
*[kolibri] <comment-url|Validation: duplicate of #15001> on issue: <issue-url|Title> reported by _octocat_* _(consider closing as duplicate)_
```

`ISSUE_VALIDATION_FOLLOW_UPS` holds the six verdicts and their follow-ups. `learningequality/coding-agent#1229` fixes the vocabulary from the agent's side.

The agent's LLM session writes the verdict line, so its shape varies. `readVerdict` therefore mirrors the agent's own reader, which tolerates a missing bold, a colon on either side of it, a lowercase label, a list or quote prefix, backticks, and trailing punctuation. Keep the two readers in step. A stricter reader here reports a healthy run as broken.

A comment outside all of that reads `Validation: no verdict read` and asks a maintainer to check the agent run. The agent posts no comment at all when it states no verdict, so this line means the rendering drifted, not that a verdict is missing.

## Handling stalled reviews

The weekly `unassign-inactive-issues` run also sweeps stalled validations through `scripts/issue-review-sweep.js`.

If the agent never responds, for example, because the service is down or all available tokens have reached their limits, the label would otherwise remain indefinitely. The sweep removes it when the issue's `labeled` event is older than `ISSUE_REVIEW_MAX_DAYS` days.

The same run closes, as not planned, every open issue labelled `needs-template` for longer than `ISSUE_TEMPLATE_MAX_DAYS` days, with `BOT_MESSAGE_ISSUE_TEMPLATE_CLOSED`. To keep an issue open, a maintainer fixes its description or removes the label. Reopening a closed issue reruns the check and restarts the clock.

## Scope and configuration

Neither automation acts on the validation findings. The agent's comment recommends whether the issue should be closed; a maintainer must request that action in a reply.

Configure the following constants in `scripts/constants.js`:

- `LABEL_COMMUNITY_ISSUE_REVIEW`: The label applied while validation is in progress.
- `ISSUE_VALIDATION_MARKER`: The marker that signals validation completion, shared with `learningequality/coding-agent`.
- `ISSUE_REVIEW_MAX_DAYS`: The maximum age of the label before the sweep clears it.
- `BOT_MESSAGE_ISSUE_VALIDATION`: The comment text posted to request validation.
- `ISSUE_VALIDATION_FOLLOW_UPS`: The six verdicts and the follow-up each one asks a maintainer for, used in the Slack line.
- `LABEL_NEEDS_TEMPLATE`: The label on an issue that fails the template check.
- `ISSUE_TEMPLATE_MAX_DAYS`: How long that label stays on before the sweep closes the issue.
- `BOT_MESSAGE_ISSUE_TEMPLATE_CLOSED`: The comment posted when the sweep closes an issue.

# `holiday-message`

Sends a holiday message to community pull requests and issue comments.

Three organization variables control it. An organization owner sets them under **Settings > Secrets and variables > Actions > Variables**, with access for all repositories:
- `HOLIDAY_MESSAGE_ENABLED`: `true` (in any case) turns the message on. With any other value, or none, it is off
- `HOLIDAY_MESSAGE_START_DATE`: The first day of the break, such as `2026-12-21`
- `HOLIDAY_MESSAGE_END_DATE`: The last day of the break, such as `2027-01-04`

Before the break, update the dates, then set `HOLIDAY_MESSAGE_ENABLED` to `true`. After it, set that to `false`, so that the job is skipped.

While it is on, the message is sent from the first day to the last, in UTC, and gives both dates, such as "December 21 to January 4". If a date is missing or not valid, the run sends nothing and logs a warning. No change needs a commit, and each applies from the next pull request or comment.

In `scripts/constants.js` set:
- `HOLIDAY_MESSAGE`: Message text

# `contribution-opportunities`

Posts a summary of contribution opportunities to the public `#dev-community` Slack channel on Monday, Wednesday, and Friday.

- Runs from `.github/workflows/contribution-opportunities.yml` in this repo, not through `automation-registry.yml`.
- Counts help wanted issues assigned in the past 7 days, unassigned help wanted issues, and community reviews in `COMMUNITY_REPOS`, followed by guidance for when there are no help wanted issues.
- Posts through the `SLACK_PUBLIC_DEV_COMMUNITY_WEBHOOK_URL` secret on this repo.

In `scripts/constants.js` set:
- `COMMUNITY_REPOS`: Repositories counted
- `ISSUE_LABEL_HELP_WANTED`, `LABEL_COMMUNITY_REVIEW`: Labels counted
- `SLACK_MESSAGE_CONTRIBUTION_OPPORTUNITIES`: Message text
- `HELP_WANTED_ISSUES_URL`, `COMMUNITY_REVIEW_PULLS_URL`: Org-wide lists linked from the counts
- `COMMUNITY_REVIEW_GUIDANCE_URL`: Community review guidance link
