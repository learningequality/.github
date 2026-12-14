#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const yaml = require('js-yaml');

const PRIVILEGED_TRIGGERS = ['workflow_run', 'pull_request_target'];
const ALLOWED = { contents: 'read', actions: 'read', 'pull-requests': 'write', issues: 'write' };
const RANK = { none: 0, read: 1, write: 2 };
const RULES = ['permissions', 'checkout', 'artifact-run', 'template-injection'];
const EXEMPTION_FIELDS = ['repo', 'workflow', 'rule', 'reason'];
const ORG_REPO = 'learningequality/.github';
// GitHub resolves an action's or workflow's owner and repo case-insensitively.
const ORG_REUSABLE = /^learningequality\/\.github\/\.github\/workflows\/([^/@]+)@\S+$/i;
const LOCAL_REUSABLE = /^\.\/\.github\/workflows\/([^/@]+)$/;
const CHECKOUT = /^actions\/checkout@/i;
const DOWNLOAD_ARTIFACT = /^(actions\/download-artifact|dawidd6\/action-download-artifact)@/i;
const GITHUB_SCRIPT = /^actions\/github-script@/i;
const CHECKOUT_INPUTS = ['ref', 'repository'];
const EXPRESSION = /\$\{\{([\s\S]*?)\}\}/g;
// GitHub expressions ignore case and accept index syntax for property access.
const QUOTED_INDEX = /\s*\[\s*(['"])([^'"\]]*)\1\s*\]/g;
const STRING_LITERAL = /'(?:[^']|'')*'/g;
const EVENT_REFERENCE = /\bgithub\.(head_ref\b|event\b((?:\.[\w*-]+|\[[^\]]*\])*))/g;
const WHOLE_CONTEXT = /(?<![\w.-])github(?![\w.-])/;
const INPUT_REFERENCE = /\binputs\.([\w-]+)/g;
// GitHub restricts these to numbers, hex, logins or fixed values: no payload can put code in them.
const SAFE_EVENT_FIELDS = new Set([
  'id',
  'number',
  'action',
  'author_association',
  'conclusion',
  'status',
  'state',
  'merged',
  'login',
  'sha',
  'head_sha',
  'run_number',
  'run_attempt',
]);
const WORKFLOW_LEVEL = '(workflow)';

const isMap = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (obj, key) => (Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined);
const mapOf = value => (isMap(value) ? value : {});

function parseYaml(source) {
  try {
    const doc = yaml.load(source);
    return isMap(doc) ? { doc } : { error: 'not a YAML map' };
  } catch (e) {
    return { error: e.message.split('\n')[0] };
  }
}

function triggers(on) {
  if (typeof on === 'string') return [on];
  if (Array.isArray(on)) return on;
  if (isMap(on)) return Object.keys(on);
  return [];
}

function isPrivileged(doc) {
  return triggers(doc.on).some(t => PRIVILEGED_TRIGGERS.includes(t));
}

function consumesRun(doc) {
  return triggers(doc.on).includes('workflow_run');
}

function jobsOf(doc) {
  return isMap(doc.jobs) ? Object.entries(doc.jobs).filter(([, job]) => isMap(job)) : [];
}

function callsOnlyOrgWorkflows(jobs) {
  return (
    jobs.length > 0 &&
    jobs.every(([, job]) => typeof job.uses === 'string' && ORG_REUSABLE.test(job.uses))
  );
}

function calleeOf(uses, repo) {
  if (typeof uses !== 'string') return null;
  const local = uses.match(LOCAL_REUSABLE);
  if (local) return local[1];
  const org = repo.toLowerCase() === ORG_REPO && uses.match(ORG_REUSABLE);
  return org ? org[1] : null;
}

function localAction(uses) {
  if (!uses.startsWith('./')) return null;
  const dir = path.posix.normalize(uses).replace(/\/$/, '');
  return dir === '..' || dir.startsWith('../') ? null : dir;
}

function excessGrants(permissions, where) {
  if (typeof permissions === 'string') return [`${where} permissions is ${permissions}`];
  if (!isMap(permissions)) return [`${where} permissions is not a map`];
  return Object.entries(permissions)
    .filter(([scope, level]) => {
      if (level === 'none') return false;
      const allowed = own(ALLOWED, scope);
      return !allowed || !own(RANK, level) || own(RANK, level) > RANK[allowed];
    })
    .map(([scope, level]) => `${where} permissions grant ${scope}: ${level}`);
}

function permissionViolations(doc, jobs) {
  if (callsOnlyOrgWorkflows(jobs)) return [];
  const violations = [];
  const add = (job, detail) => violations.push({ job, rule: 'permissions', detail });
  if (doc.permissions === undefined) add(WORKFLOW_LEVEL, 'top-level permissions missing');
  else excessGrants(doc.permissions, 'top-level').forEach(d => add(WORKFLOW_LEVEL, d));
  for (const [id, job] of jobs) {
    if (job.permissions !== undefined)
      excessGrants(job.permissions, 'job').forEach(d => add(id, d));
  }
  return violations;
}

function normalizeExpression(expression) {
  return expression
    .replace(QUOTED_INDEX, '.$2')
    .replace(STRING_LITERAL, "''")
    .replace(/\s*\.\s*/g, '.')
    .toLowerCase();
}

function unsafeEventReferences(text, inputs) {
  const found = [];
  for (const [, raw] of text.matchAll(EXPRESSION)) {
    const expression = normalizeExpression(raw);
    for (const [reference, , fields] of expression.matchAll(EVENT_REFERENCE)) {
      const last = fields ? fields.split('.').pop() : '';
      if (fields === undefined || !SAFE_EVENT_FIELDS.has(last)) found.push(reference);
    }
    if (WHOLE_CONTEXT.test(expression)) found.push('github');
    for (const [, name] of expression.matchAll(INPUT_REFERENCE)) {
      found.push(...(inputs.get(name) ?? []));
    }
  }
  return [...new Set(found)];
}

function passedInputs(values, inputs, declared) {
  const passed = new Map();
  const add = (name, text, scope) => {
    const references = typeof text === 'string' ? unsafeEventReferences(text, scope) : [];
    if (references.length) passed.set(name.toLowerCase(), new Set(references));
  };
  const given = new Set(Object.keys(mapOf(values)).map(name => name.toLowerCase()));
  for (const [name, spec] of Object.entries(mapOf(declared))) {
    if (!given.has(name.toLowerCase())) add(name, mapOf(spec).default, new Map());
  }
  for (const [name, value] of Object.entries(mapOf(values))) add(name, value, inputs);
  return passed;
}

function inputOf(step, name) {
  const key = Object.keys(mapOf(step.with)).find(k => k.toLowerCase() === name);
  return key === undefined ? undefined : [key, step.with[key]];
}

function checksOutOrgRepo(step) {
  const [, repository] = inputOf(step, 'repository') ?? [];
  const [, ref] = inputOf(step, 'ref') ?? [];
  return (
    typeof repository === 'string' &&
    repository.toLowerCase() === ORG_REPO &&
    (ref === undefined || ref === null || ref === '' || ref === 'main')
  );
}

function interpolatedCode(step, uses) {
  const code = [];
  if (typeof step.run === 'string') code.push(['run', step.run]);
  const script = GITHUB_SCRIPT.test(uses) && inputOf(step, 'script');
  if (script && typeof script[1] === 'string') code.push(['script', script[1]]);
  return code;
}

function jobStepViolations(job, { onWorkflowRun, inputs, readAction }) {
  const violations = [];
  const add = (rule, detail) => violations.push({ rule, detail });
  let download = null;
  const walk = (steps, prefix, scope, actions) => {
    (Array.isArray(steps) ? steps : []).forEach((step, index) => {
      if (!isMap(step)) return;
      const name = typeof step.name === 'string' ? `step "${step.name}"` : `step ${index + 1}`;
      const label = prefix + name;
      const uses = typeof step.uses === 'string' ? step.uses : '';
      if (CHECKOUT.test(uses) && !checksOutOrgRepo(step)) {
        for (const input of CHECKOUT_INPUTS) {
          const [key, value] = inputOf(step, input) ?? [];
          if (value !== undefined && value !== null && value !== '') {
            add('checkout', `${label} sets ${key}: ${value}`);
          }
        }
      }
      for (const [field, text] of interpolatedCode(step, uses)) {
        for (const reference of unsafeEventReferences(text, scope)) {
          add('template-injection', `${label} expands ${reference} into its ${field}`);
        }
      }
      if (step.run !== undefined && (onWorkflowRun || download)) {
        add(
          'artifact-run',
          onWorkflowRun
            ? `${label} runs a shell in a workflow that consumes another run's outputs`
            : `${label} runs a shell after ${download} downloads an artifact`,
        );
      }
      if (!download && DOWNLOAD_ARTIFACT.test(uses)) download = label;

      const dir = localAction(uses);
      const found = dir !== null && !actions.includes(dir) && readAction(dir);
      if (!found) return;
      const { doc, error } = parseYaml(found.source);
      if (error) {
        add('parse', `${label} uses ${found.file}: ${error}`);
        return;
      }
      const runs = mapOf(doc.runs);
      if (runs.using !== 'composite') return;
      walk(runs.steps, `${label} > ${dir} `, passedInputs(step.with, scope, doc.inputs), [
        ...actions,
        dir,
      ]);
    });
  };
  walk(job.steps, '', inputs, []);
  return violations;
}

function exemptionError(entry) {
  if (!isMap(entry)) return 'not a map';
  const missing = EXEMPTION_FIELDS.filter(
    field => typeof entry[field] !== 'string' || !entry[field].trim(),
  );
  if (missing.length) return `missing ${missing.join(', ')}`;
  if (!RULES.includes(entry.rule)) return `unknown rule ${entry.rule}`;
  return null;
}

function parseExemptions(source) {
  let raw;
  try {
    raw = yaml.load(source);
  } catch (e) {
    return { exemptions: [], errors: [{ entry: '(file)', detail: e.message.split('\n')[0] }] };
  }
  if (!Array.isArray(raw)) {
    return { exemptions: [], errors: [{ entry: '(file)', detail: 'not a YAML list' }] };
  }
  const exemptions = [];
  const errors = [];
  raw.forEach((entry, index) => {
    const detail = exemptionError(entry);
    if (detail) errors.push({ entry: `entry ${index + 1}`, detail });
    else exemptions.push(entry);
  });
  return { exemptions, errors };
}

function reachedWorkflows(parsed, repo) {
  const reached = new Map();
  for (const file of Object.keys(parsed)) {
    const { doc } = parsed[file];
    if (doc && isPrivileged(doc)) {
      reached.set(file, {
        privileged: true,
        onWorkflowRun: consumesRun(doc),
        callers: new Set(),
        inputs: new Map(),
      });
    }
  }
  const queue = [...reached.keys()];
  while (queue.length) {
    const file = queue.shift();
    const state = reached.get(file);
    for (const [, job] of jobsOf(parsed[file].doc)) {
      const callee = calleeOf(job.uses, repo);
      const calleeDoc = callee && own(parsed, callee)?.doc;
      if (!calleeDoc) continue;
      let target = reached.get(callee);
      let changed = !target;
      if (!target) {
        target = { privileged: false, onWorkflowRun: false, callers: new Set(), inputs: new Map() };
        reached.set(callee, target);
      }
      target.callers.add(file);
      if (state.onWorkflowRun && !target.onWorkflowRun) {
        target.onWorkflowRun = true;
        changed = true;
      }
      const declared = mapOf(mapOf(calleeDoc.on).workflow_call).inputs;
      for (const [name, references] of passedInputs(job.with, state.inputs, declared)) {
        const held = target.inputs.get(name) ?? new Set();
        for (const reference of references) {
          if (!held.has(reference)) {
            held.add(reference);
            changed = true;
          }
        }
        target.inputs.set(name, held);
      }
      if (changed) queue.push(callee);
    }
  }
  return reached;
}

function findViolations(
  workflows,
  repo,
  exemptionsSource,
  exemptionsName,
  readAction = () => null,
) {
  const parsed = {};
  const found = [];
  for (const file of Object.keys(workflows).sort()) {
    parsed[file] = parseYaml(workflows[file]);
    if (parsed[file].error) {
      found.push({ file, job: WORKFLOW_LEVEL, rule: 'parse', detail: parsed[file].error });
    }
  }

  const reached = reachedWorkflows(parsed, repo);
  for (const file of [...reached.keys()].sort()) {
    const { privileged, onWorkflowRun, callers, inputs } = reached.get(file);
    const { doc } = parsed[file];
    const jobs = jobsOf(doc);
    const via = privileged ? '' : ` (called from ${[...callers].sort().join(', ')})`;
    const violations = privileged ? permissionViolations(doc, jobs) : [];
    for (const [id, job] of jobs) {
      for (const v of jobStepViolations(job, { onWorkflowRun, inputs, readAction })) {
        violations.push({ job: id, ...v });
      }
    }
    for (const v of violations) found.push({ file, ...v, detail: v.detail + via });
  }

  const { exemptions, errors } = parseExemptions(exemptionsSource);
  const exempt = v =>
    exemptions.some(e => e.repo === repo && e.workflow === v.file && e.rule === v.rule);
  return [
    ...found
      .filter(v => !exempt(v))
      .sort((a, b) => a.file.localeCompare(b.file))
      .map(v => `${v.file}: ${v.job}: ${v.rule}: ${v.detail}`),
    ...errors.map(e => `${exemptionsName}: ${e.entry}: exemption: ${e.detail}`),
  ];
}

function readWorkflows(dir) {
  if (!fs.existsSync(dir)) return {};
  const workflows = {};
  for (const file of fs.readdirSync(dir)) {
    const full = path.join(dir, file);
    if (/\.ya?ml$/.test(file) && fs.statSync(full).isFile()) {
      workflows[file] = fs.readFileSync(full, 'utf8');
    }
  }
  return workflows;
}

function actionReader(root) {
  return dir => {
    for (const name of ['action.yml', 'action.yaml']) {
      const full = path.join(root, dir, name);
      if (fs.existsSync(full) && fs.statSync(full).isFile()) {
        return { file: path.posix.join(dir, name), source: fs.readFileSync(full, 'utf8') };
      }
    }
    return null;
  };
}

function main(args) {
  if (args.length !== 3) {
    process.stderr.write(
      'Usage: privileged-workflow-guard.js <repo-dir> <owner/repo> <exemptions-file>\n',
    );
    return 2;
  }
  const [root, repo, exemptionsPath] = args;
  let exemptionsSource;
  try {
    exemptionsSource = fs.readFileSync(exemptionsPath, 'utf8');
  } catch (e) {
    process.stderr.write(`${exemptionsPath}: ${e.message}\n`);
    return 1;
  }
  const lines = findViolations(
    readWorkflows(path.join(root, '.github', 'workflows')),
    repo,
    exemptionsSource,
    exemptionsPath,
    actionReader(root),
  );
  for (const line of lines) process.stdout.write(`${line}\n`);
  return lines.length ? 1 : 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { findViolations, parseExemptions };
