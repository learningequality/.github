// See docs/community-automations.md

const {
  COMMUNITY_REPOS,
  CONTRIBUTOR_PROJECT_NUMBER,
  IN_FLIGHT_CAPS,
  ISSUE_LABEL_GOOD_FIRST_ISSUE,
  ISSUE_LABEL_HELP_WANTED,
  RELEASES_PER_DAY,
} = require('./constants');
const { activityReader } = require('./assignee-activity');

const TRACK_LABELS = { GFI: ISSUE_LABEL_GOOD_FIRST_ISSUE, HW: ISSUE_LABEL_HELP_WANTED };
const READY = 'Ready';
const OPEN = 'Open';

const PROJECT_QUERY = `
  query ($owner: String!, $number: Int!, $after: String) {
    organization(login: $owner) {
      projectV2(number: $number) {
        id
        field(name: "Status") {
          ... on ProjectV2SingleSelectField {
            id
            options {
              id
              name
            }
          }
        }
        items(first: 100, after: $after, orderBy: { field: POSITION, direction: ASC }) {
          pageInfo {
            hasNextPage
            endCursor
          }
          nodes {
            id
            status: fieldValueByName(name: "Status") {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
              }
            }
            track: fieldValueByName(name: "Track") {
              ... on ProjectV2ItemFieldSingleSelectValue {
                name
              }
            }
            content {
              ... on Issue {
                number
                state
                repository {
                  name
                }
                assignees {
                  totalCount
                }
                issueDependenciesSummary {
                  blockedBy
                }
              }
            }
          }
        }
      }
    }
  }`;

const SET_STATUS = `
  mutation ($project: ID!, $item: ID!, $field: ID!, $option: String!) {
    updateProjectV2ItemFieldValue(
      input: {
        projectId: $project
        itemId: $item
        fieldId: $field
        value: { singleSelectOptionId: $option }
      }
    ) {
      projectV2Item {
        id
      }
    }
  }`;

const allTracks = () =>
  COMMUNITY_REPOS.flatMap(repo => Object.keys(TRACK_LABELS).map(track => ({ repo, track })));

async function getProject(github, owner) {
  const items = [];
  let after = null;
  let project;
  do {
    const { organization } = await github.graphql(PROJECT_QUERY, {
      owner,
      number: CONTRIBUTOR_PROJECT_NUMBER,
      after,
    });
    project = organization.projectV2;
    items.push(...project.items.nodes);
    const { hasNextPage, endCursor } = project.items.pageInfo;
    after = hasNextPage ? endCursor : null;
  } while (after);
  const open = project.field.options.find(({ name }) => name === OPEN);
  if (!open) {
    throw new Error(`The project's Status field has no "${OPEN}" option`);
  }
  return { id: project.id, statusField: project.field.id, openOption: open.id, items };
}

const nextReady = (items, repo, track) =>
  items.find(
    ({ status, track: itemTrack, content }) =>
      status?.name === READY &&
      itemTrack?.name === track &&
      content?.repository?.name === repo &&
      content.state === 'OPEN' &&
      content.assignees.totalCount === 0 &&
      content.issueDependenciesSummary.blockedBy === 0,
  );

async function trackIssues(github, owner, repo, track) {
  const issues = await github.paginate(github.rest.issues.listForRepo, {
    owner,
    repo,
    state: 'open',
    labels: TRACK_LABELS[track],
    per_page: 100,
  });
  const isGoodFirstIssue = issue =>
    issue.labels.some(({ name }) => name === ISSUE_LABEL_GOOD_FIRST_ISSUE);
  return issues.filter(
    issue => !issue.pull_request && (track === 'GFI' || !isGoodFirstIssue(issue)),
  );
}

async function isInFlight(owner, repo, issue, getClock, core) {
  if (!issue.assignees?.length) {
    return true;
  }
  for (const { login } of issue.assignees) {
    try {
      const { startedAt, waitingFor } = await getClock(owner, repo, issue.number, login);
      if (!startedAt || waitingFor.type === 'pullRequest') {
        return true;
      }
    } catch (error) {
      core.warning(
        `Counting ${repo}#${issue.number} as in flight, as ${login}'s activity could not be read: ` +
          error.message,
      );
      return true;
    }
  }
  return false;
}

async function countInFlight(owner, repo, track, cap, { github, context, core }) {
  const { getClock } = activityReader({ github, context });
  let count = 0;
  for (const issue of await trackIssues(github, owner, repo, track)) {
    if (count >= cap) {
      break;
    }
    if (await isInFlight(owner, repo, issue, getClock, core)) {
      count++;
    }
  }
  return count;
}

async function release(project, item, owner, repo, track, github) {
  await github.rest.issues.addLabels({
    owner,
    repo,
    issue_number: item.content.number,
    labels: [TRACK_LABELS[track]],
  });
  await github.graphql(SET_STATUS, {
    project: project.id,
    item: item.id,
    field: project.statusField,
    option: project.openOption,
  });
}

module.exports = async (
  { github, context, core },
  { random = Math.random, dryRun = process.env.DRY_RUN === 'true' } = {},
) => {
  const owner = context.repo.owner;
  const drawn =
    context.eventName === 'workflow_dispatch'
      ? allTracks()
      : allTracks().filter(() => random() < RELEASES_PER_DAY / 24);
  if (!drawn.length) {
    core.info('No release drawn this hour');
    return;
  }

  const project = await getProject(github, owner);
  let failed = 0;
  for (const { repo, track } of drawn) {
    const label = `${repo} ${track}`;
    try {
      const item = nextReady(project.items, repo, track);
      if (!item) {
        core.info(`${label}: nothing Ready`);
        continue;
      }
      const cap = (IN_FLIGHT_CAPS[repo] ?? IN_FLIGHT_CAPS.default)[track];
      const count = await countInFlight(owner, repo, track, cap, { github, context, core });
      if (count >= cap) {
        core.info(`${label}: ${count} in flight, at the cap of ${cap}`);
        continue;
      }
      const number = item.content.number;
      if (dryRun) {
        core.info(`${label}: ${count} in flight under the cap of ${cap}; would release #${number}`);
        continue;
      }
      await release(project, item, owner, repo, track, github);
      core.info(`${label}: ${count} in flight under the cap of ${cap}; released #${number}`);
    } catch (error) {
      failed++;
      core.warning(`${label}: ${error.message}`);
    }
  }
  if (failed) {
    core.setFailed(`${failed} release(s) failed`);
  }
};
