const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const yaml = require('js-yaml');

const { buildReusableWorkflows, parseRegistry } = require('./generate-automation');
const { SWEEP_TIME } = require('./constants');

const WORKFLOWS = 'learningequality/.github/.github/workflows';
const GROUP_FILE = 'automation-group-pull-request-target.yml';

const prLabel = {
  name: 'pr-label',
  leaf: 'pr-label.yml',
  on: { pull_request_target: { types: ['labeled'] } },
  if: "github.event.action == 'labeled'",
  secrets: { LE_BOT_APP_ID: 'required' },
};
const prOpened = {
  name: 'pr-opened',
  leaf: 'pr-opened.yml',
  on: { pull_request_target: { types: ['opened'] } },
  if: "github.event.action == 'opened'",
  secrets: { SLACK_WEBHOOK_URL: 'optional' },
  permissions: { contents: 'read', 'pull-requests': 'write' },
};
const sweep = {
  name: 'sweep',
  leaf: 'sweep.yml',
  on: { schedule: { cron: '1 0 * * 1' }, workflow_dispatch: {} },
  if: "github.event_name == 'schedule'",
  secrets: {},
};

function build(automations, retiredSecrets) {
  const files = buildReusableWorkflows(automations, retiredSecrets);
  const parsed = {};
  for (const [file, content] of Object.entries(files)) parsed[file] = yaml.load(content);
  return parsed;
}

test('automations sharing trigger events are called through one group workflow', () => {
  const files = build([prLabel, prOpened, sweep]);

  assert.deepEqual(Object.keys(files).sort(), [GROUP_FILE, 'automation.yml']);
  assert.deepEqual(Object.keys(files['automation.yml'].jobs), ['pull-request-target', 'sweep']);

  const groupJob = files['automation.yml'].jobs['pull-request-target'];
  assert.equal(groupJob.name, 'Pull Request Target');
  assert.equal(
    groupJob.if,
    "${{ (github.event.action == 'labeled') || (github.event.action == 'opened') }}",
  );
  assert.equal(groupJob.uses, `${WORKFLOWS}/${GROUP_FILE}@main`);
  assert.deepEqual(groupJob.permissions, { contents: 'read', 'pull-requests': 'write' });
  assert.deepEqual(groupJob.secrets, {
    LE_BOT_APP_ID: '${{ secrets.LE_BOT_APP_ID }}',
    SLACK_WEBHOOK_URL: '${{ secrets.SLACK_WEBHOOK_URL }}',
  });

  const group = files[GROUP_FILE];
  assert.deepEqual(Object.keys(group.jobs), ['pr-label', 'pr-opened']);
  assert.equal(group.jobs['pr-label'].uses, `${WORKFLOWS}/pr-label.yml@main`);
  assert.deepEqual(Object.keys(group.on.workflow_call.secrets), [
    'LE_BOT_APP_ID',
    'SLACK_WEBHOOK_URL',
  ]);
});

test('an automation alone on its trigger events is called directly', () => {
  const files = build([prLabel, sweep]);

  assert.deepEqual(Object.keys(files), ['automation.yml']);
  assert.equal(files['automation.yml'].jobs['pr-label'].uses, `${WORKFLOWS}/pr-label.yml@main`);
  assert.equal(files['automation.yml'].jobs.sweep.uses, `${WORKFLOWS}/sweep.yml@main`);
});

test('retired secrets are still accepted by automation.yml but forwarded nowhere', () => {
  const files = build([prLabel, prOpened], ['OLD_SECRET']);

  assert.deepEqual(files['automation.yml'].on.workflow_call.secrets.OLD_SECRET.required, false);
  for (const job of Object.values(files['automation.yml'].jobs)) {
    assert.equal(Object.keys(job.secrets || {}).includes('OLD_SECRET'), false);
  }
  assert.equal('OLD_SECRET' in files[GROUP_FILE].on.workflow_call.secrets, false);
});

test('a group whose job id collides with an automation name is rejected', () => {
  const clash = { ...sweep, name: 'pull-request-target' };
  assert.throws(() => buildReusableWorkflows([prLabel, prOpened, clash]), /pull-request-target/);
});

test('registry merge keys expand into the mapping that uses them', () => {
  const { automations } = parseRegistry(`
x-bot: &bot
  LE_BOT_APP_ID: required
  LE_BOT_PRIVATE_KEY: required
automations:
  - name: review-requested
    enabled: true
    secrets:
      <<: *bot
`);
  assert.deepEqual(automations[0].secrets, {
    LE_BOT_APP_ID: 'required',
    LE_BOT_PRIVATE_KEY: 'required',
  });
});

test('the sweep time in the constants matches its cron in the registry', () => {
  const registry = yaml.load(
    fs.readFileSync(path.join(__dirname, '..', 'automation-registry.yml'), 'utf8'),
  );
  const { on } = registry.automations.find(({ name }) => name === 'unassign-inactive-issues');
  const { weekday, hour, minute } = SWEEP_TIME;

  assert.equal(on.schedule.cron, `${minute} ${hour} * * ${weekday}`);
});

test('each scheduled automation in the registry runs only on its own cron', () => {
  const registry = yaml.load(
    fs.readFileSync(path.join(__dirname, '..', 'automation-registry.yml'), 'utf8'),
  );
  const scheduled = registry.automations.filter(({ enabled, on }) => enabled && on.schedule);

  assert.ok(scheduled.length > 1);
  for (const { name, on, if: condition } of scheduled) {
    assert.ok(condition.includes(`github.event.schedule == '${on.schedule.cron}'`), name);
  }
});
