const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../trades/convert_fiat');

// Make a request function that gives exchange rates, and counts its lookups
const makeRequest = ({rates}) => {
  const lookups = [];

  const request = ({url}, cbk) => {
    lookups.push(url);

    return cbk(null, {statusCode: 200}, {rates});
  };

  return {lookups, request};
};

// Convert a price twice, and get the costs and how many lookups were made
const convertTwice = async ({price, rates}) => {
  const {lookups, request} = makeRequest({rates});

  const first = await method({price, request});
  const second = await method({price, request});

  return {costs: [first.cost, second.cost], lookups: lookups.length};
};

const tests = [
  {
    args: {price: '50000*USD', rates: {usd: {value: 100000}}},
    description: 'A rate that was just looked up is not looked up again',
    expected: {costs: [50000000, 50000000], lookups: 1},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, async () => {
    deepStrictEqual(await convertTwice(args), expected, 'Got expected result');
  });
});
