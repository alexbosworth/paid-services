const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../trades/mtokens_as_text');

const tests = [
  {
    args: {mtokens: '1000000'},
    description: 'A whole number of tokens is shown in the big unit',
    expected: {text: '0.00001000'},
  },
  {
    args: {mtokens: '499'},
    description: 'Less than a token is not shown as nothing',
    expected: {text: '0.00000001 (499 millisatoshis)'},
  },
  {
    args: {mtokens: '1500'},
    description: 'A part of a token is rounded up, with the exact amount',
    expected: {text: '0.00000002 (1500 millisatoshis)'},
  },
  {
    args: {mtokens: '2100000000000000000'},
    description: 'A large amount is shown in the big unit',
    expected: {text: '21000000.00000000'},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    deepStrictEqual(method(args), expected, 'Got expected text');
  });
});
