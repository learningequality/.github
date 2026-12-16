# Privileged workflow guard

A workflow triggered by `workflow_run` or `pull_request_target` runs with a write token and secrets,
even when a fork's pull request set it off. `.github/workflows/privileged-workflow-guard.yml` runs on
every pull request in every repo and fails when such a workflow is weakened. The script and the
exemptions come from this repo's `main`, never from the pull request, except on this repo's own pull
requests.

## What it checks

In each privileged workflow and each reusable workflow it reaches: local calls
(`./.github/workflows/...`) and, in this repo only, calls to
`learningequality/.github/.github/workflows/...`, which resolve to the pull request's copy. A
workflow reached from several callers is checked once, under the strictest of their triggers. Steps
of a local composite action (`uses: ./path` with `runs.using: composite`) are checked as steps of the
job that uses it.

- `permissions`: top-level `permissions:` is a map, and no grant at workflow or job level exceeds
  `contents: read`, `actions: read`, `pull-requests: write`, `issues: write`. A token with more can
  push code or publish packages for the fork that triggered it. Skipped for a called workflow, which
  the caller's permissions cap, and for a workflow whose every job calls
  `learningequality/.github/.github/workflows/*`, such as the `automation.yml` copied from
  `automation-template.yml`.
- `checkout`: no `actions/checkout` sets `ref` or `repository`, in any case, except a checkout of
  `learningequality/.github` whose `ref` is unset or `main`. Checking out the fork's code puts it in
  reach of the write token, and GitHub serves a fork's commits through the parent by SHA or
  `refs/pull/*`.
- `artifact-run`: a `workflow_run` workflow, or a workflow one calls, has no `run:` step at all, and
  in a `pull_request_target` one no `run:` step follows an artifact download in the same job. An
  artifact from a fork's run is attacker-controlled; parse it only inside `actions/github-script`
  validators. A `workflow_run` workflow can fetch it from a script the rule cannot see, so the rule
  does not look for the download.
- `template-injection`: no `run:` or `actions/github-script` `script:` expands `github.head_ref`,
  the whole `github` or `github.event` context (as in `toJSON(github)`), or a `github.event` field
  an author controls, such as a title, body or branch name, in any case or
  index syntax, directly or through a reusable workflow's or composite action's `inputs`; the text
  becomes code. Pass it through `env:` instead. Numbers, ids, SHAs, logins and fixed values are
  allowed.

A workflow or local action file that fails to parse also fails the check.

`zizmor`'s `dangerous-triggers` audit does not replace this: repos silence it per file.

## Adding an exemption

Add an entry to [`privileged-workflow-exemptions.yml`](../privileged-workflow-exemptions.yml) here
and merge it to `main`:

```yaml
- repo: learningequality/kolibri
  workflow: pr_build_comment.yml
  rule: checkout
  reason: Checks out the base branch by name to build it
```

All four fields are required. An entry exempts that rule in that file only. The failing pull request
passes on a re-run once the exemption is on `main`.

## Rollout

An org admin adds an org ruleset: **Settings → Rulesets → New branch ruleset**, target all
repositories and their default branch, enable **Require workflows to pass before merging**, and add
`.github/workflows/privileged-workflow-guard.yml` from `learningequality/.github` at `main`.

To try it first, run the script on a checkout:

```bash
node scripts/privileged-workflow-guard.js ../kolibri learningequality/kolibri privileged-workflow-exemptions.yml
```
