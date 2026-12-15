const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');

const makeAsk = require('./fixtures/make_ask');

const buyer = '02989c0b76cb563971fdc9bef31ec06c3560f3249d6ee9e5d83c57625596e05f6f';
const closedPath = require.resolve('./../../trades/create_closed_trade');
const identity = '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f';
const openPath = require.resolve('./../../trades/create_open_trade');
const request = ({}, cbk) => cbk();

// The kinds of trades that were created
const created = [];

mock.method(lnService, 'getWalletInfo', ({}, cbk) => {
  return cbk(null, {public_key: identity});
});

[closedPath, openPath].forEach(path => require(path));

require.cache[closedPath].exports = ({to}, cbk) => {
  created.push({to});

  return cbk(null, {trade: '626f73ff'});
};

require.cache[openPath].exports = ({}, cbk) => {
  created.push({is_open: true});

  return cbk();
};

const method = require('./../../trades/create_trade');

// Create a trade with scripted answers, and get what was asked and created
const create = async ({answers}) => {
  const {ask, asked, labels, refused} = makeAsk({answers});

  created.splice(0);

  const {trade} = await method({ask, request, lnd: {}, logger: {}});

  return {
    asked,
    refused,
    trade,
    choices: labels.filter(n => !!n.length),
    created: created.slice(),
  };
};

// Who a secret can be sold to
const choices = [['Anyone, with an offer', 'One node, with its public key']];

const tests = [
  {
    args: {answers: ['anyone']},
    description: 'A secret for sale to anyone is an open trade',
    expected: {
      choices,
      asked: ['Sell to?'],
      created: [{is_open: true}],
      refused: [],
      trade: undefined,
    },
  },
  {
    args: {answers: ['node', '', 'key', identity, buyer]},
    description: 'A secret for sale to a node is a closed trade with it',
    expected: {
      choices,
      asked: ['Sell to?', "Public key of the buyer's node?"],
      created: [{to: buyer}],
      refused: [
        'Expected public key of node to trade with',
        'Expected public key of node to trade with',
        'Expected public key of other node',
      ],
      trade: '626f73ff',
    },
  },
  {
    args: {},
    description: 'An ask function is expected',
    error: [400, 'ExpectedAskFunctionToCreateTrade'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await create(args), expected, 'Got expected trade');
  });
});
