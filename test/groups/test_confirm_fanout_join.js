const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');
const lnSync = require('ln-sync');

const details = require.resolve('./../../groups/fanout/get_fanout_details');

const capacity = 100000;
const coordinator = Buffer.alloc(33, 2).toString('hex');
const groupId = Buffer.alloc(16).toString('hex');
const state = {};

require(details);

// The coordinator has a fanout group of outputs of the capacity
require.cache[details].exports = ({}, cbk) => {
  return cbk(null, {capacity, count: 3, rate: 1});
};

// The wallet has the balance of the test
mock.method(lnService, 'getChainBalance', ({}, cbk) => {
  return cbk(null, {chain_balance: state.balance});
});

mock.method(lnSync, 'connectPeer', ({}, cbk) => cbk());
mock.method(lnSync, 'getNodeAlias', ({id}, cbk) => cbk(null, {id, alias: ''}));

const method = require('./../../groups/fanout/confirm_fanout_join');

// Confirm joining a fanout group for a number of outputs, with a balance
const confirm = ({balance, count}) => {
  state.balance = balance;

  return method({
    count,
    code: coordinator + groupId,
    lnd: {},
    logger: {info: () => {}},
  });
};

const tests = [
  {
    args: {balance: capacity * 2, count: 2},
    description: 'A fanout is joined with funds for its outputs',
    expected: {capacity, coordinator, count: 3, id: groupId, rate: 1},
  },
  {
    args: {balance: capacity * 2 - 1, count: 2},
    description: 'A fanout is not joined without funds for its outputs',
    error: [
      400,
      'InsufficientChainFundsAvailableToJoinGroup',
      {chain_balance: capacity * 2 - 1},
    ],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(confirm(args), error, 'Got expected error');
    }

    const res = await confirm(args);

    deepStrictEqual(res, expected, 'Got expected result');
  });
});
