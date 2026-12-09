# Testing in a separate organization

Most testing belongs in `learningequality/test-actions`, where the app and secrets are already in
place. See [testing the automations](./testing-automations.md).

A separate organization is worth the setup when:

* You are changing the bot app itself, its permissions, or its installation scope. Those changes
  cannot be tested on the production app.
* You need different secret values, such as another Slack webhook, without changing what everyone
  else testing in `test-actions` sees.
* You are changing discovery. `--only` covers one repo, while an organization lets you arrange
  several repos: in sync, drifted, archived, and a fork.

## Setting one up

1. Create an organization, or use one you own.
2. Register a GitHub App in it with repository permissions for contents, issues, and pull requests
   set to read and write, and metadata set to read. Install it on the repos you will test with.
3. Generate a private key for the app. Set `LE_BOT_APP_ID` to the app's ID and `LE_BOT_PRIVATE_KEY`
   to the contents of the key file, at the organization or repository level.
4. Add `SLACK_WEBHOOK_URL`, `SLACK_COMMUNITY_NOTIFICATIONS_WEBHOOK_URL` and
   `SLACK_PUBLIC_DEV_COMMUNITY_WEBHOOK_URL` if you want to test the Slack automations. Without them,
   those steps fail, but the rest still runs. The two `#dev-community` automations post only in a repo
   named after a `COMMUNITY_REPOS` entry, whatever the owner. The all-assigned message posts only
   when every `COMMUNITY_REPOS` name exists in the organization and is public: the run's token is
   scoped to the repo that triggered it.
5. For the spreadsheet, create a Google Cloud project, enable the Google Sheets API, and create a
   service account. On the service account, open the Keys tab, add a key, and choose JSON. Set
   `GH_UPLOADER_GCP_SA_CREDENTIALS` to the contents of the file.
6. Create a Google Sheet and share it with the service account's `client_email` as an editor. That
   sharing is the only permission that matters, since no IAM role is involved. Set
   `CONTRIBUTIONS_SPREADSHEET_ID` to the ID in the sheet's URL and `CONTRIBUTIONS_SHEET_NAME` to the
   tab name.
7. Copy `automation-template.yml` into a repo there as `.github/workflows/automation.yml`.

## Running against it

Set `SYNC_ORG` to the organization:

```bash
SYNC_ORG=<org> GITHUB_TOKEN=<token> node scripts/sync-automation-template.js --dry-run
```

`SYNC_ORG` and `--only` compose, so a run can still be narrowed to one repo within the organization.

Installation is per repo and separate from the app's permissions. A repo the app is not installed on
never appears because discovery only sees what the token can see.
