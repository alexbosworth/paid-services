const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const makeAsk = require('./fixtures/make_ask');
const method = require('./../../trades/ask_for_secrets');

const another = 'Another secret to sell? (Leave blank to finish)';
const first = 'Secret to sell?';
const long = 'a'.repeat(101);

// Ask for secrets with scripted answers, and get what was asked and refused
const askFor = async ({answers, taken}) => {
  const {ask, asked, refused} = makeAsk({answers});

  const {secrets} = await method({ask, taken});

  return {asked, refused, secrets};
};

const tests = [
  {
    args: {answers: ['a', 'b', '']},
    description: 'Secrets are asked for until a blank answer',
    expected: {
      asked: [first, another, another],
      refused: [],
      secrets: ['a', 'b'],
    },
  },
  {
    args: {answers: ['', 'a', '']},
    description: 'At least one secret is needed',
    expected: {
      asked: [first, another],
      refused: ['Expected a secret to sell'],
      secrets: ['a'],
    },
  },
  {
    args: {answers: [long, 'a', 'a', 'b', 'c', ''], taken: ['b']},
    description: 'A secret is short, and is not one that is already for sale',
    expected: {
      asked: [first, another, another],
      refused: [
        'Expected shorter secret value',
        'Expected a secret that is not already for sale',
        'Expected a secret that is not already for sale',
      ],
      secrets: ['a', 'c'],
    },
  },
  {
    args: {},
    description: 'An ask function is expected',
    error: [400, 'ExpectedAskFunctionToAskForSecrets'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await askFor(args), expected, 'Got expected secrets');
  });
});
