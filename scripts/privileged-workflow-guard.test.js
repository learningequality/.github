const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { findViolations, parseExemptions } = require('./privileged-workflow-guard');

const REPO = 'learningequality/kolibri';
const EXEMPTIONS = 'privileged-workflow-exemptions.yml';
const SCRIPT = path.join(__dirname, 'privileged-workflow-guard.js');

const workflow = ({ on = 'workflow_run', permissions = '{contents: read}', steps = [] } = {}) =>
  [
    `on: ${on}`,
    ...(permissions === null ? [] : [`permissions: ${permissions}`]),
    'jobs:',
    '  post:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...steps.map(s => `      - ${s}`),
    '',
  ].join('\n');

const check = (workflows, { exemptions = '[]', repo = REPO, actions = {} } = {}) =>
  findViolations(workflows, repo, exemptions, EXEMPTIONS, dir =>
    Object.hasOwn(actions, dir) ? { file: `${dir}/action.yml`, source: actions[dir] } : null,
  );

const orgCall = file => `uses: learningequality/.github/.github/workflows/${file}@main`;

const caller = (on, callee, extra = '') =>
  [
    `on: ${on}`,
    'permissions: {contents: read}',
    'jobs:',
    `  call: {uses: ./.github/workflows/${callee}${extra}}`,
  ].join('\n');

test('workflow_run and pull_request_target in each on: form make a workflow privileged', () => {
  for (const on of [
    'workflow_run',
    'pull_request_target',
    '[push, workflow_run]',
    '{pull_request_target: {types: [opened]}}',
  ]) {
    assert.deepEqual(
      check({ 'w.yml': workflow({ on, permissions: null }) }),
      ['w.yml: (workflow): permissions: top-level permissions missing'],
      on,
    );
  }
});

test('a workflow without a privileged trigger is not checked', () => {
  const steps = ['uses: actions/checkout@v4\n        with: {ref: main}'];
  for (const on of ['pull_request', '[push, pull_request]', '{workflow_call: {}}']) {
    assert.deepEqual(check({ 'w.yml': workflow({ on, permissions: null, steps }) }), [], on);
  }
});

test('least-privilege permissions pass', () => {
  const permissions = '{contents: read, actions: none, pull-requests: write, issues: read}';
  assert.deepEqual(check({ 'w.yml': workflow({ permissions }) }), []);
  assert.deepEqual(check({ 'w.yml': workflow({ permissions: '{}' }) }), []);
});

test('read-all, write-all and grants beyond the allowed set are permission violations', () => {
  assert.deepEqual(check({ 'w.yml': workflow({ permissions: 'read-all' }) }), [
    'w.yml: (workflow): permissions: top-level permissions is read-all',
  ]);
  assert.deepEqual(check({ 'w.yml': workflow({ permissions: 'write-all' }) }), [
    'w.yml: (workflow): permissions: top-level permissions is write-all',
  ]);
  assert.deepEqual(
    check({ 'w.yml': workflow({ permissions: '{contents: write, packages: read}' }) }),
    [
      'w.yml: (workflow): permissions: top-level permissions grant contents: write',
      'w.yml: (workflow): permissions: top-level permissions grant packages: read',
    ],
  );
});

test('job-level grants are held to the same allowed set', () => {
  const source = [
    'on: workflow_run',
    'permissions: {contents: read}',
    'jobs:',
    '  ok:',
    '    permissions: {issues: write}',
    '    runs-on: ubuntu-latest',
    '  bad:',
    '    permissions: write-all',
    '    runs-on: ubuntu-latest',
    '  worse:',
    '    permissions: {id-token: write}',
    '    runs-on: ubuntu-latest',
  ].join('\n');
  assert.deepEqual(check({ 'w.yml': source }), [
    'w.yml: bad: permissions: job permissions is write-all',
    'w.yml: worse: permissions: job permissions grant id-token: write',
  ]);
});

test('a workflow whose every job calls an org reusable workflow skips the permissions rule', () => {
  const source = [
    'on: pull_request_target',
    'permissions: write-all',
    'jobs:',
    `  a: {${orgCall('automation.yml')}}`,
    `  b: {${orgCall('other.yml')}, permissions: write-all}`,
  ].join('\n');
  assert.deepEqual(check({ 'automation.yml': source }), []);
});

test('a workflow mixing an org call with any other job is still permission-checked', () => {
  for (const other of [
    'runs-on: ubuntu-latest',
    'uses: someone/.github/.github/workflows/automation.yml@main',
    'uses: ./.github/workflows/local.yml',
  ]) {
    const source = [
      'on: pull_request_target',
      'jobs:',
      `  a: {${orgCall('automation.yml')}}`,
      `  b: {${other}}`,
    ].join('\n');
    assert.deepEqual(
      check({ 'automation.yml': source }),
      ['automation.yml: (workflow): permissions: top-level permissions missing'],
      other,
    );
  }
});

test('a checkout of the default ref passes; setting ref or repository is a violation', () => {
  assert.deepEqual(
    check({
      'w.yml': workflow({
        steps: ['uses: actions/checkout@v4', 'uses: actions/checkout@v4\n        with: {ref: ""}'],
      }),
    }),
    [],
  );
  assert.deepEqual(
    check({
      'w.yml': workflow({
        steps: [
          'uses: actions/checkout@v4\n        with: {ref: "${{ github.event.workflow_run.head_sha }}"}',
          'name: Fork\n        uses: Actions/Checkout@abc123\n        with: {repository: someone/fork}',
          'name: Cased\n        uses: actions/checkout@v4\n        with: {Ref: pr, REPOSITORY: someone/fork}',
        ],
      }),
    }),
    [
      'w.yml: post: checkout: step 1 sets ref: ${{ github.event.workflow_run.head_sha }}',
      'w.yml: post: checkout: step "Fork" sets repository: someone/fork',
      'w.yml: post: checkout: step "Cased" sets Ref: pr',
      'w.yml: post: checkout: step "Cased" sets REPOSITORY: someone/fork',
    ],
  );
});

test('a checkout of the org repo passes only at main or the default ref', () => {
  const sha = 'a'.repeat(40);
  assert.deepEqual(
    check({
      'w.yml': workflow({
        steps: [
          'uses: actions/checkout@v4\n        with: {repository: learningequality/.github, ref: main}',
          'uses: actions/checkout@v4\n        with: {Repository: LearningEquality/.github}',
          'name: Head\n        uses: actions/checkout@v4\n        with: {repository: learningequality/.github, ref: "${{ github.event.pull_request.head.sha }}"}',
          'name: Pull\n        uses: actions/checkout@v4\n        with: {repository: learningequality/.github, ref: refs/pull/123/head}',
          `name: Sha\n        uses: actions/checkout@v4\n        with: {repository: learningequality/.github, ref: "${sha}"}`,
          'name: Other\n        uses: actions/checkout@v4\n        with: {repository: learningequality/kolibri, ref: main}',
        ],
      }),
    }),
    [
      'w.yml: post: checkout: step "Head" sets ref: ${{ github.event.pull_request.head.sha }}',
      'w.yml: post: checkout: step "Head" sets repository: learningequality/.github',
      'w.yml: post: checkout: step "Pull" sets ref: refs/pull/123/head',
      'w.yml: post: checkout: step "Pull" sets repository: learningequality/.github',
      `w.yml: post: checkout: step "Sha" sets ref: ${sha}`,
      'w.yml: post: checkout: step "Sha" sets repository: learningequality/.github',
      'w.yml: post: checkout: step "Other" sets ref: main',
      'w.yml: post: checkout: step "Other" sets repository: learningequality/kolibri',
    ],
  );
});

test('a run step after an artifact download in the same job is a violation', () => {
  for (const download of [
    'actions/download-artifact@v4',
    'Actions/Download-Artifact@v4',
    'dawidd6/action-download-artifact@v6',
  ]) {
    assert.deepEqual(
      check({
        'w.yml': workflow({
          on: 'pull_request_target',
          steps: [
            'run: echo before',
            `name: Get\n        uses: ${download}`,
            'uses: actions/github-script@v7',
            'run: unzip artifact.zip',
          ],
        }),
      }),
      ['w.yml: post: artifact-run: step 4 runs a shell after step "Get" downloads an artifact'],
      download,
    );
  }
});

test('a run step in another job than the download passes', () => {
  const source = [
    'on: pull_request_target',
    'permissions: {contents: read}',
    'jobs:',
    '  fetch:',
    '    runs-on: ubuntu-latest',
    '    steps: [{uses: actions/download-artifact@v4}]',
    '  build:',
    '    runs-on: ubuntu-latest',
    '    steps: [{run: make}]',
  ].join('\n');
  assert.deepEqual(check({ 'w.yml': source }), []);
});

test('a workflow_run workflow runs no shell, even when github-script fetched the artifact', () => {
  const called = workflow({ on: 'workflow_call', steps: ['run: make'] });
  assert.deepEqual(
    check({
      'w.yml': workflow({ steps: ['uses: actions/github-script@v7', 'run: unzip pr_number.zip'] }),
      'caller.yml': caller('workflow_run', 'called.yml'),
      'called.yml': called,
    }),
    [
      "called.yml: post: artifact-run: step 1 runs a shell in a workflow that consumes another run's outputs (called from caller.yml)",
      "w.yml: post: artifact-run: step 2 runs a shell in a workflow that consumes another run's outputs",
    ],
  );
});

test('event fields an author controls may not be expanded into a run or github-script script', () => {
  const steps = [
    'name: Shell\n        run: echo "${{ github.event.pull_request.body }} ${{ github.head_ref }}"',
    'name: Script\n        uses: actions/github-script@v7\n        with:\n          script: core.info("${{ toJSON(github.event) }}")',
    'name: Safe\n        uses: actions/github-script@v7\n        with:\n          script: core.info("${{ github.event.pull_request.number }} ${{ github.event.pull_request.user.login }} ${{ github.event_name }}")',
    'name: Env\n        uses: actions/github-script@v7\n        env:\n          TITLE: ${{ github.event.pull_request.title }}\n        with:\n          script: core.info(process.env.TITLE)',
    'name: Other action\n        uses: some/action@v1\n        with:\n          script: ${{ github.event.pull_request.title }}',
  ];
  assert.deepEqual(check({ 'w.yml': workflow({ on: 'pull_request_target', steps }) }), [
    'w.yml: post: template-injection: step "Shell" expands github.event.pull_request.body into its run',
    'w.yml: post: template-injection: step "Shell" expands github.head_ref into its run',
    'w.yml: post: template-injection: step "Script" expands github.event into its script',
  ]);
});

test('event references are matched in any case and in index syntax', () => {
  const steps = [
    'name: Case\n        run: echo "${{ GitHub.Event.Pull_Request.Title }} ${{ GITHUB.HEAD_REF }}"',
    `name: Index\n        run: echo "\${{ github['event'].pull_request.body }} \${{ github [ "head_ref" ] }}"`,
    `name: Script key\n        uses: actions/github-script@v7\n        with:\n          Script: core.info("\${{ github.event['pull_request']['title'] }}")`,
    `name: Safe\n        run: echo "\${{ github['event']['pull_request']['NUMBER'] }} \${{ GitHub.Event_Name }}"`,
  ];
  assert.deepEqual(check({ 'w.yml': workflow({ on: 'pull_request_target', steps }) }), [
    'w.yml: post: template-injection: step "Case" expands github.event.pull_request.title into its run',
    'w.yml: post: template-injection: step "Case" expands github.head_ref into its run',
    'w.yml: post: template-injection: step "Index" expands github.event.pull_request.body into its run',
    'w.yml: post: template-injection: step "Index" expands github.head_ref into its run',
    'w.yml: post: template-injection: step "Script key" expands github.event.pull_request.title into its script',
  ]);
});

test('the whole github context or event passed into code is a violation', () => {
  const steps = [
    'name: Context\n        run: echo "${{ toJSON(GitHub) }}"',
    `name: Indexed\n        run: echo "\${{ toJSON(github['EVENT']) }} \${{ github[format('event')] }}"`,
    'name: Event\n        run: echo "${{ Github.Event }}"',
    `name: Safe\n        run: echo "\${{ github.repository }} \${{ steps.github.outputs.x }} \${{ contains('github', 'x') }}"`,
  ];
  assert.deepEqual(check({ 'w.yml': workflow({ on: 'pull_request_target', steps }) }), [
    'w.yml: post: template-injection: step "Context" expands github into its run',
    'w.yml: post: template-injection: step "Indexed" expands github.event into its run',
    'w.yml: post: template-injection: step "Indexed" expands github into its run',
    'w.yml: post: template-injection: step "Event" expands github.event into its run',
  ]);
});

test('a local reusable workflow called from a privileged one gets the step rules', () => {
  const called = workflow({
    on: 'workflow_call',
    permissions: 'write-all',
    steps: ['uses: actions/checkout@v4\n        with: {ref: pr}'],
  });
  assert.deepEqual(
    check({ 'caller.yml': caller('workflow_run', 'called.yml'), 'called.yml': called }),
    ['called.yml: post: checkout: step 1 sets ref: pr (called from caller.yml)'],
  );
  assert.deepEqual(check({ 'called.yml': called }), []);
});

test('a workflow called on different triggers is checked under the strictest, once', () => {
  const shared = workflow({
    on: 'workflow_call',
    steps: ['uses: actions/checkout@v4\n        with: {ref: pr}', 'run: make'],
  });
  const expected = [
    'shared.yml: post: checkout: step 1 sets ref: pr (called from a.yml, b.yml)',
    "shared.yml: post: artifact-run: step 2 runs a shell in a workflow that consumes another run's outputs (called from a.yml, b.yml)",
  ];
  assert.deepEqual(
    check({
      'a.yml': caller('pull_request_target', 'shared.yml'),
      'b.yml': caller('workflow_run', 'shared.yml'),
      'shared.yml': shared,
    }),
    expected,
  );
  assert.deepEqual(
    check({
      'a.yml': caller('workflow_run', 'shared.yml'),
      'b.yml': caller('pull_request_target', 'shared.yml'),
      'shared.yml': shared,
    }),
    expected,
  );
});

test('a workflow reached again by a stricter or tainted path passes it on to its callees', () => {
  const relay = (callee, extra = '') => caller('workflow_call', callee, extra);
  const title = ', with: {title: "${{ github.event.pull_request.title }}"}';
  const forward = ', with: {title: "${{ inputs.title }}"}';
  assert.deepEqual(
    check({
      'a.yml': caller('pull_request_target', 'm.yml'),
      'm.yml': relay('leaf.yml'),
      'leaf.yml': workflow({ on: 'workflow_call', steps: ['run: make'] }),
      'y.yml': relay('m.yml'),
      'z.yml': caller('workflow_run', 'y.yml'),
    }),
    [
      "leaf.yml: post: artifact-run: step 1 runs a shell in a workflow that consumes another run's outputs (called from m.yml)",
    ],
  );
  assert.deepEqual(
    check({
      'a.yml': caller('pull_request_target', 'm.yml'),
      'm.yml': relay('leaf.yml', forward),
      'leaf.yml': workflow({ on: 'workflow_call', steps: ['run: echo "${{ inputs.title }}"'] }),
      'y.yml': relay('m.yml', forward),
      'z.yml': caller('pull_request_target', 'y.yml', title),
    }),
    [
      'leaf.yml: post: template-injection: step 1 expands github.event.pull_request.title into its run (called from m.yml)',
    ],
  );
});

test('a privileged workflow that is also called reports each violation once', () => {
  const both = workflow({
    on: '[workflow_run, workflow_call]',
    permissions: 'write-all',
    steps: ['uses: actions/checkout@v4\n        with: {ref: pr}', 'run: make'],
  });
  assert.deepEqual(
    check({ 'caller.yml': caller('pull_request_target', 'both.yml'), 'both.yml': both }),
    [
      'both.yml: (workflow): permissions: top-level permissions is write-all',
      'both.yml: post: checkout: step 1 sets ref: pr',
      "both.yml: post: artifact-run: step 2 runs a shell in a workflow that consumes another run's outputs",
    ],
  );
});

test('an event field passed as a reusable workflow input is followed into its code', () => {
  const called = [
    'on:',
    '  workflow_call:',
    '    inputs:',
    '      title: {type: string}',
    '      fallback: {type: string, default: "${{ github.event.pull_request.body }}"}',
    'jobs:',
    '  next: {uses: ./.github/workflows/leaf.yml, with: {Heading: "${{ inputs.title }}"}}',
    '  post:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - run: echo "${{ inputs.number }} ${{ inputs.fallback }}"',
  ].join('\n');
  const leaf = workflow({ on: 'workflow_call', steps: ['run: echo "${{ inputs.heading }}"'] });
  const passing =
    ', with: {title: "${{ github.event.pull_request.title }}", number: "${{ github.event.number }}"}';
  assert.deepEqual(
    check({
      'caller.yml': caller('pull_request_target', 'called.yml', passing),
      'called.yml': called,
      'leaf.yml': leaf,
    }),
    [
      'called.yml: post: template-injection: step 1 expands github.event.pull_request.body into its run (called from caller.yml)',
      'leaf.yml: post: template-injection: step 1 expands github.event.pull_request.title into its run (called from called.yml)',
    ],
  );
});

test("in this repo, a call to the org's reusable workflow by full name is followed", () => {
  const callerSource = [
    'on: pull_request_target',
    'permissions: {contents: read}',
    'jobs:',
    '  a: {uses: LearningEquality/.github/.github/workflows/label.yml@main}',
  ].join('\n');
  const workflows = {
    'automation.yml': callerSource,
    'label.yml': workflow({
      on: 'workflow_call',
      steps: ['uses: actions/checkout@v4\n        with: {ref: pr}'],
    }),
  };
  assert.deepEqual(check(workflows, { repo: 'learningequality/.github' }), [
    'label.yml: post: checkout: step 1 sets ref: pr (called from automation.yml)',
  ]);
  assert.deepEqual(check(workflows), []);
});

test('a local composite action is checked as steps of the job that uses it', () => {
  const steps = [
    'uses: actions/download-artifact@v4',
    'name: Build\n        uses: ./.github/actions/build/\n        with: {Title: "${{ github.event.pull_request.title }}"}',
    'uses: ./.github/actions/node',
    'uses: ./.github/actions/missing',
    'uses: ./.github/actions/broken',
  ];
  const actions = {
    '.github/actions/build': [
      'inputs:',
      '  title: {}',
      '  body: {default: "${{ github.event.pull_request.body }}"}',
      'runs:',
      '  using: composite',
      '  steps:',
      '    - uses: actions/checkout@v4',
      '      with: {ref: pr}',
      '    - shell: bash',
      '      run: echo "${{ inputs.TITLE }} ${{ inputs.body }}"',
      '    - uses: ./.github/actions/build',
    ].join('\n'),
    '.github/actions/node': 'runs: {using: node20, main: index.js}',
    '.github/actions/broken': 'runs: [',
  };
  const lines = check({ 'w.yml': workflow({ on: 'pull_request_target', steps }) }, { actions });
  assert.deepEqual(lines.slice(0, -1), [
    'w.yml: post: checkout: step "Build" > .github/actions/build step 1 sets ref: pr',
    'w.yml: post: template-injection: step "Build" > .github/actions/build step 2 expands github.event.pull_request.title into its run',
    'w.yml: post: template-injection: step "Build" > .github/actions/build step 2 expands github.event.pull_request.body into its run',
    'w.yml: post: artifact-run: step "Build" > .github/actions/build step 2 runs a shell after step 1 downloads an artifact',
  ]);
  assert.match(
    lines.at(-1),
    /^w\.yml: post: parse: step 5 uses \.github\/actions\/broken\/action\.yml: \S/,
  );
});

test('an exemption suppresses exactly its repo, workflow and rule', () => {
  const workflows = {
    'a.yml': workflow({
      permissions: null,
      steps: ['uses: actions/checkout@v4\n        with: {ref: pr}'],
    }),
    'b.yml': workflow({ steps: ['uses: actions/checkout@v4\n        with: {ref: pr}'] }),
  };
  const exemptions = `
- {repo: ${REPO}, workflow: a.yml, rule: checkout, reason: Builds the base branch}
- {repo: learningequality/studio, workflow: b.yml, rule: checkout, reason: Other repo}
`;
  assert.deepEqual(check(workflows, { exemptions }), [
    'a.yml: (workflow): permissions: top-level permissions missing',
    'b.yml: post: checkout: step 1 sets ref: pr',
  ]);
});

test('a malformed exemption is an error and suppresses nothing', () => {
  const workflows = { 'a.yml': workflow({ permissions: null }) };
  const exemptions = `
- {repo: ${REPO}, workflow: a.yml, rule: permissions}
- {repo: ${REPO}, workflow: a.yml, rule: everything, reason: x}
- just a string
`;
  assert.deepEqual(check(workflows, { exemptions }), [
    'a.yml: (workflow): permissions: top-level permissions missing',
    `${EXEMPTIONS}: entry 1: exemption: missing reason`,
    `${EXEMPTIONS}: entry 2: exemption: unknown rule everything`,
    `${EXEMPTIONS}: entry 3: exemption: not a map`,
  ]);
  assert.deepEqual(check({}, { exemptions: '{repo: x}' }), [
    `${EXEMPTIONS}: (file): exemption: not a YAML list`,
  ]);
});

test('a workflow that does not parse is a violation', () => {
  const lines = check({ 'broken.yml': 'on: [push\njobs: {}' });
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^broken\.yml: \(workflow\): parse: \S/);
});

test('the shipped exemptions file is valid', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', EXEMPTIONS), 'utf8');
  assert.deepEqual(parseExemptions(source).errors, []);
});

test('the CLI prints violations and exits 1 when any remain, 0 otherwise', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const workflows = path.join(dir, '.github', 'workflows');
  const action = path.join(dir, 'build');
  fs.mkdirSync(workflows, { recursive: true });
  fs.mkdirSync(action);
  const exemptions = path.join(dir, EXEMPTIONS);
  fs.writeFileSync(exemptions, '[]\n');
  fs.writeFileSync(
    path.join(action, 'action.yaml'),
    'runs: {using: composite, steps: [{uses: actions/checkout@v4, with: {ref: pr}}]}',
  );
  fs.writeFileSync(
    path.join(workflows, 'w.yaml'),
    workflow({ permissions: null, steps: ['uses: ./build'] }),
  );
  fs.writeFileSync(path.join(workflows, 'notes.txt'), 'on: [');
  const run = () =>
    spawnSync(process.execPath, [SCRIPT, dir, REPO, exemptions], { encoding: 'utf8' });

  const failing = run();
  assert.equal(failing.status, 1);
  assert.equal(
    failing.stdout,
    [
      'w.yaml: (workflow): permissions: top-level permissions missing',
      'w.yaml: post: checkout: step 1 > build step 1 sets ref: pr',
      '',
    ].join('\n'),
  );

  fs.writeFileSync(path.join(workflows, 'w.yaml'), workflow());
  const passing = run();
  assert.equal(passing.status, 0);
  assert.equal(passing.stdout, '');
});
