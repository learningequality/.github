# Testing the automations

Test in [`learningequality/test-actions`](https://github.com/learningequality/test-actions). The bot
app is installed there and the secrets resolve, so there is nothing to set up.

It holds a copy of `automation-template.yml` at `.github/workflows/automation.yml`, making it a
consumer like any other. Every automation runs there against the reusable workflows on `main`.

## Testing an automation

Trigger the event you want to test: open a pull request, comment on an issue, add a label, etc. Then
check the run in the Actions tab.

Jobs that do not match the event are reported as skipped, which is normal. If everything is skipped,
the `if:` condition on each job did not match, so check the event first.

### Automations that need an outside contributor

Some automations run only when `is-contributor` is true, meaning the author is not a bot, an org
owner, or in a `MAINTAINER_TEAMS` team (see `scripts/constants.js`). A maintainer cannot trigger
them, so they skip. These are `review-requested`, `pull-request-label`, `contributor-pr-reply`, and
`contributor-issue-comment`, plus `holiday-message` while it is turned on and today is within its
dates.

`merge-conflict-alert` runs on a schedule or by hand, whoever starts it, but acts only on pull
requests by contributors.

Use a second GitHub account that is not in the organization. It needs no permissions, secrets, or
app. To open a pull request, fork `test-actions` and open one back to it. `pull_request_target` then
runs in `test-actions` with `test-actions`' secrets rather than the fork's. For an issue or comment,
no fork is needed.

Keep that account out of the organization. Adding it makes these automations skip again.

## Testing the spreadsheet update

`update-pr-spreadsheet` runs in `.github`, not `test-actions`, and writes to the production sheet.
Test it from a branch with `gh workflow run update-pr-spreadsheet.yml --ref <branch> -f dry_run=true`,
which logs the rows it would write.

## Testing the contribution opportunities summary

Test it from a branch with
`gh workflow run contribution-opportunities.yml --ref <branch> -f dry_run=true`, which logs the
message instead of posting it to `#dev-community`.

## Testing the sync workflow

Run `Sync automation template` from the Actions tab with `only` set to `test-actions`. This limits
the run to one repo, so it cannot open a pull request anywhere else. Leave `dry_run` on to see what
it would do, or turn it off to let it open a pull request.

Without `only`, the workflow considers every consumer in the organization, which is how it runs on
its schedule.

To see it propose a change, modify `.github/workflows/automation.yml` in `test-actions` so that it
differs from the template, then run it with `only: test-actions`.

## Testing a change to a reusable workflow

Point a caller at your branch, for example:

`uses: learningequality/.github/.github/workflows/automation.yml@my-branch`

Only that file comes from the branch. What it calls still comes from `main`, so to test a changed
group or leaf workflow, point the caller at that file instead.

Put that caller at a path other than `.github/workflows/automation.yml`. The sync reads exactly that
path, so a branch-pinned caller there looks like drift and gets a pull request on every run.

## Clearing up

Close test pull requests and delete their branches. Leave `.github/workflows/automation.yml` in
place, since the repo is only a consumer while that file exists.

If you drifted the copy to make the sync propose something, either merge the sync pull request or
revert the drift. Closing it without merging leaves test-actions out of sync, so the workflow
reports it as declined and stops proposing updates until the template changes.

## Testing in a separate organization

Changing the bot app, using different secret values, or testing discovery across several repos
requires an organization you control. See
[testing in a separate organization](./testing-in-a-separate-org.md).
