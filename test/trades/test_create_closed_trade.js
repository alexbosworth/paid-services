const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const makeAsk = require('./fixtures/make_ask');

const buyer = '02989c0b76cb563971fdc9bef31ec06c3560f3249d6ee9e5d83c57625596e05f6f';
const dayMs = 1000 * 60 * 60 * 24;
const daysUntil = date => round(msUntil(date) / dayMs);
const finalizePath = require.resolve('./../../trades/finalize_trade');
const msUntil = date => new Date(date) - new Date();
const {round} = Math;

// The trades that were finalized
const finalized = [];

require(finalizePath);

require.cache[finalizePath].exports = ({lnd, ...args}, cbk) => {
  finalized.push(args);

  return cbk(null, {trade: '626f73ff'});
};

const method = require('./../../trades/create_closed_trade');

// Create a trade with scripted answers, and get what was asked and made
const create = async ({answers}) => {
  const {ask, asked, refused} = makeAsk({answers});

  finalized.splice(0);

  const {trade} = await method({ask, lnd: {}, to: buyer});

  const [made] = finalized;

  return {
    asked,
    refused,
    trade,
    days: daysUntil(made.expires_at),
    made: {...made, expires_at: undefined},
  };
};

const tests = [
  {
    args: {answers: ['Code', 'a', '0', '1.5', '25', 'x', '1e20', '2']},
    description: 'A closed trade is asked for like an open trade',
    expected: {
      asked: [
        'Description of what you are selling, for the buyer to see?',
        'Secret to sell?',
        'Price in sats?',
        'How many days should this be for sale?',
      ],
      days: 2,
      made: {
        description: 'Code',
        expires_at: undefined,
        secret: 'a',
        to: buyer,
        tokens: 25,
      },
      refused: [
        'Expected a whole number above zero',
        'Expected a whole number above zero',
        'Expected a number of days',
        'Expected fewer days',
      ],
      trade: '626f73ff',
    },
  },
  {
    args: {ask: () => {}, lnd: {}},
    description: 'A buyer is expected',
    error: [400, 'ExpectedBuyerPublicKeyToCreateClosedTrade'],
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
