// See docs/community-automations.md

const {
  BOT_MESSAGE_MERGE_CONFLICT,
  LABEL_MERGE_CONFLICT,
  LE_BOT_USERNAME,
  MERGE_CONFLICT_MARKER,
} = require('./constants');
const {
  addLabel,
  areReportedConflictsResolved,
  deleteBotComments,
  findBotComments,
  getMergeState,
  isContributor,
  removeLabel,
  sendBotMessage,
} = require('./utils');

async function syncAlert(pullRequest, { github, context, core }) {
  const { owner, repo } = context.repo;
  const { number, draft, labels, user, author_association, base } = pullRequest;
  const labelled = labels.some(({ name }) => name.toLowerCase() === LABEL_MERGE_CONFLICT);

  if (!(await isContributor(user.login, author_association, { github, context, core }))) {
    return;
  }

  const { mergeable, headOid, baseOid } = await getMergeState(owner, repo, number, github);
  if (mergeable === 'UNKNOWN') {
    core.info(`#${number}: GitHub has not computed whether it has conflicts`);
    return;
  }
  const conflicting = mergeable === 'CONFLICTING';
  if (conflicting && draft && !labelled) {
    return;
  }

  if (conflicting && labelled) {
    const [comment] = await findBotComments(
      number,
      LE_BOT_USERNAME,
      MERGE_CONFLICT_MARKER,
      owner,
      repo,
      github,
    );
    if (!comment && !draft) {
      const message = BOT_MESSAGE_MERGE_CONFLICT(user.login, base.ref, baseOid);
      await sendBotMessage(number, message, { github, context });
    }
    if (!comment || !(await areReportedConflictsResolved(comment, headOid, owner, repo, github))) {
      return;
    }
  }

  const deleted = await deleteBotComments(
    number,
    LE_BOT_USERNAME,
    MERGE_CONFLICT_MARKER,
    owner,
    repo,
    github,
    core,
  );
  const needsLabel = conflicting && !draft;
  if (!deleted || needsLabel === labelled) {
    return;
  }
  const setLabel = needsLabel ? addLabel : removeLabel;
  await setLabel(LABEL_MERGE_CONFLICT, owner, repo, number, github, core);
}

module.exports = async ({ github, context, core }) => {
  try {
    const { owner, repo } = context.repo;
    const pullRequests = await github.paginate(github.rest.pulls.list, {
      owner,
      repo,
      state: 'open',
      per_page: 100,
    });
    for (const pullRequest of pullRequests) {
      if (pullRequest.user?.type !== 'User') {
        continue;
      }
      try {
        await syncAlert(pullRequest, { github, context, core });
      } catch (error) {
        core.warning(`Failed to check #${pullRequest.number} for conflicts: ${error.message}`);
      }
    }
  } catch (error) {
    core.setFailed(`Action failed with error: ${error.message}`);
  }
};
