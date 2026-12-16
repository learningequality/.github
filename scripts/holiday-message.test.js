const test = require('node:test');
const assert = require('node:assert/strict');

const postHolidayMessage = require('./holiday-message');
const { LE_BOT_USERNAME } = require('./constants');

const START = '2030-12-19';
const END = '2031-01-03';
const DURING = '2030-12-25T12:00:00Z';

async function run(t, { now = DURING, start = START, end = END, earlier = [] } = {}) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  process.env.HOLIDAY_MESSAGE_START_DATE = start;
  process.env.HOLIDAY_MESSAGE_END_DATE = end;

  const sent = [];
  const warnings = [];
  const failed = [];
  await postHolidayMessage({
    github: {
      rest: {
        issues: {
          listComments: async () => ({
            data: earlier.map(body => ({ user: { login: LE_BOT_USERNAME }, body })),
          }),
          createComment: async ({ body }) => {
            sent.push(body);
            return { data: { html_url: 'https://github.com/comment' } };
          },
        },
      },
    },
    context: {
      repo: { owner: 'learningequality', repo: 'kolibri' },
      payload: { issue: { number: 1, html_url: 'https://github.com/issue', title: 'An issue' } },
    },
    core: {
      setOutput() {},
      warning: message => warnings.push(message),
      setFailed: message => failed.push(message),
    },
  });
  assert.deepEqual(failed, []);
  return { sent, warnings };
}

test.after(() => {
  delete process.env.HOLIDAY_MESSAGE_START_DATE;
  delete process.env.HOLIDAY_MESSAGE_END_DATE;
});

test('gives the dates of the break', async t => {
  const { sent } = await run(t);

  assert.equal(sent.length, 1);
  assert.match(sent[0], /will be on holidays from December 19 to January 3\./);
});

test('accepts dates with spaces around them', async t => {
  const { sent } = await run(t, { start: ` ${START} `, end: ` ${END} ` });

  assert.equal(sent.length, 1);
});

for (const [now, count] of [
  ['2030-12-18T23:59:59Z', 0],
  ['2030-12-19T00:00:00Z', 1],
  ['2031-01-03T23:59:59Z', 1],
  ['2031-01-04T00:00:00Z', 0],
]) {
  test(`${count ? 'is' : 'is not'} sent at ${now}`, async t => {
    const { sent, warnings } = await run(t, { now });

    assert.equal(sent.length, count);
    assert.deepEqual(warnings, []);
  });
}

for (const [name, dates] of [
  ['no start date', { start: '' }],
  ['no end date', { end: '' }],
  ['a date in another format', { start: 'December 19' }],
  ['a date that does not exist', { start: '2030-11-31' }],
  ['an end before the start', { start: END, end: START }],
]) {
  test(`sends nothing and warns with ${name}`, async t => {
    const { sent, warnings } = await run(t, dates);

    assert.deepEqual(sent, []);
    assert.equal(warnings.length, 1);
  });
}

test('is not sent twice within an hour', async t => {
  const { sent: earlier } = await run(t);

  assert.deepEqual((await run(t, { earlier })).sent, []);
});
