const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const makeAsk = require('./fixtures/make_ask');

const closedPath = require.resolve('./../../trades/buy_closed_trade');
const openPath = require.resolve('./../../trades/buy_open_trade');
const recoverPath = require.resolve('./../../trades/recover_trade_secret');
const request = ({}, cbk) => cbk();

// The ways of buying that were used, and what they were given to buy
const bought = [];

[closedPath, openPath, recoverPath].forEach(path => require(path));

require.cache[closedPath].exports = ({trade}, cbk) => {
  bought.push({trade});

  return cbk();
};

require.cache[openPath].exports = ({offer}, cbk) => {
  bought.push({offer});

  return cbk();
};

require.cache[recoverPath].exports = ({invoice}, cbk) => {
  bought.push({invoice});

  return cbk();
};

const method = require('./../../trades/buy_trade');

// Buy a trade that is entered, and get the way it was bought
const buy = async ({answers}) => {
  const {ask} = makeAsk({answers});

  bought.splice(0);

  await method({ask, request, lnd: {}, logger: {}});

  return bought.slice();
};

const tests = [
  {
    args: {answers: [' ', ' lno1offer ']},
    description: 'A trade offer is bought as an open trade',
    expected: [{offer: 'lno1offer'}],
  },
  {
    args: {answers: ['LNI1INVOICE']},
    description: 'A paid invoice has its secret opened again',
    expected: [{invoice: 'LNI1INVOICE'}],
  },
  {
    args: {answers: ['626f73ff']},
    description: 'Another trade is bought as a closed trade',
    expected: [{trade: '626f73ff'}],
  },
  {
    args: {},
    description: 'An ask function is expected',
    error: [400, 'ExpectedAskFunctionToBuyTrade'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await buy(args), expected, 'Got expected purchase');
  });
});
