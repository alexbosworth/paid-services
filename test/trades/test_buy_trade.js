const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const encodeRecord = require('./../../service_records/encode_service_record');
const makeAsk = require('./fixtures/make_ask');
const {tradeSecretServiceType} = require('./../../trades/constants');

const closedPath = require.resolve('./../../trades/buy_closed_trade');
const forSeller = 'This is a service record, which is for the seller';
const openPath = require.resolve('./../../trades/buy_open_trade');
const recoverPath = require.resolve('./../../trades/recover_trade_secret');
const request = ({}, cbk) => cbk();
const useOffer = 'Enter the offer of the trade to buy from it';

// The ways of buying that were used, and what they were given to buy, and
// the entries that were not accepted
const bought = [];
const refusals = [];

// The service record of a trade, which its seller serves the trade with
const {record} = encodeRecord({
  data: '0001aa',
  key: '01'.repeat(32),
  record_key_index: 5,
  type: tradeSecretServiceType,
  version: 1,
});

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
  const {ask, refused} = makeAsk({answers});

  bought.splice(0);
  refusals.splice(0);

  await method({ask, request, lnd: {}, logger: {}});

  // Entries that are refused without a reason are not kept
  refusals.push(...refused.filter(n => !!n));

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
    args: {answers: [record, 'lno1offer']},
    description: 'A service record is not bought from, and the buyer is told',
    expected: [{offer: 'lno1offer'}],
    refused: [`${forSeller}. ${useOffer}`],
  },
  {
    args: {},
    description: 'An ask function is expected',
    error: [400, 'ExpectedAskFunctionToBuyTrade'],
  },
];

tests.forEach(({args, description, error, expected, refused}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await buy(args), expected, 'Got expected purchase');
    deepStrictEqual(refusals, refused || [], 'Got expected refusals');
  });
});
