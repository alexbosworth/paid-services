const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../trades/next_trade_secret');

// A secret that can be sold, with a number of open invoices
const free = (id, open) => ({id, is_available: true, open: open || 0});

// A secret that is sold, or being sold
const sold = id => ({id, is_available: false, open: 0});

const tests = [
  {
    args: {after: -1, secrets: [free('a'), free('b'), free('c')]},
    description: 'The round starts with the first secret',
    expected: {id: 'a', position: 0},
  },
  {
    args: {after: 0, secrets: [free('a'), free('b'), free('c')]},
    description: 'The round goes on after the secret chosen last',
    expected: {id: 'b', position: 1},
  },
  {
    args: {after: 2, secrets: [free('a'), free('b'), free('c')]},
    description: 'The round goes back to the first secret after the last',
    expected: {id: 'a', position: 0},
  },
  {
    args: {after: 0, secrets: [free('a', 1), free('b', 1), free('c')]},
    description: 'A secret without an open invoice is chosen first',
    expected: {id: 'c', position: 2},
  },
  {
    args: {after: 1, secrets: [free('a', 1), free('b', 1)]},
    description: 'Secrets are shared in turn when each has an open invoice',
    expected: {id: 'a', position: 0},
  },
  {
    args: {after: -1, secrets: [sold('a'), free('b', 2)]},
    description: 'A secret that is sold is not chosen',
    expected: {id: 'b', position: 1},
  },
  {
    args: {after: -1, secrets: [sold('a'), sold('b')]},
    description: 'No secret is chosen when every secret is sold',
    expected: {},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    deepStrictEqual(method(args), expected, 'Got expected result');
  });
});
