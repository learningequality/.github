const test = require('node:test');
const assert = require('node:assert/strict');

const postHolidayMessage = require('./holiday-message');
const { LE_BOT_USERNAME } = require('./constants');

const DATES = 'December 19 to January 3';

async function run({ dates, earlier = [] } = {}) {
  if (dates === undefined) delete process.env.HOLIDAY_MESSAGE_DATES;
  else process.env.HOLIDAY_MESSAGE_DATES = dates;

  const sent = [];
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
    core: { setOutput() {}, warning() {}, setFailed: message => failed.push(message) },
  });
  assert.deepEqual(failed, []);
  return sent;
}

test.after(() => delete process.env.HOLIDAY_MESSAGE_DATES);

test('gives the dates from the variable', async () => {
  const [body] = await run({ dates: DATES });

  assert.match(body, /will be on holidays from December 19 to January 3\./);
});

test('leaves the dates out when the variable is not set', async () => {
  // GitHub passes an unset variable as an empty string
  for (const dates of [undefined, '', ' ']) {
    const [body] = await run({ dates });

    assert.match(body, /will be on holidays\./);
  }
});

test('is not sent twice within an hour', async () => {
  const earlier = await run({ dates: DATES });

  assert.deepEqual(await run({ dates: DATES, earlier }), []);
});
