const {deepStrictEqual, throws} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const invoices = require('invoices');

const {makeOffer} = require('./fixtures/serve_trade_offer');

const {assign} = Object;
const {keys} = Object;
const {parseOffer} = invoices;

// What an offer is read to say, in place of what it says: an offer that is
// made by hand can say what one that is made here cannot
const said = {};

mock.method(invoices, 'parseOffer', args => {
  return {...parseOffer(args), ...said};
});

const method = require('./../../trades/trade_offer_summary');

const node = '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f';
const overwriting = 'tea\u001b[2K\u001b[1Aprice: 0';
const overwritten = 'tea\\u001b[2K\\u001b[1Aprice: 0';

// What is summarized of an offer of the node, with overrides
const summary = overrides => ({
  description: 'trade',
  expires_at: '2100-01-01T00:00:00.000Z',
  introduction_node: node,
  is_expired: false,
  price: '0.00000001',
  ...overrides,
});

const tests = [
  {
    args: {offer: makeOffer({description: 'tea', mtokens: '1000000'})},
    description: 'A price in millitokens is shown in the big unit',
    expected: summary({description: 'tea', price: '0.00001000'}),
  },
  {
    args: {offer: makeOffer({amount: '500', currency: 'USD'})},
    description: 'A price in a currency is shown in the currency',
    expected: summary({price: '5.00 USD'}),
  },
  {
    args: {offer: makeOffer({mtokens: '499'})},
    description: 'A price of less than a token is not shown as nothing',
    expected: summary({price: '0.00000001 (499 millisatoshis)'}),
  },
  {
    args: {offer: makeOffer({expires_at: '2025-01-01T00:00:00.000Z'})},
    description: 'An offer that expired is said to be expired',
    expected: summary({
      expires_at: '2025-01-01T00:00:00.000Z',
      is_expired: true,
    }),
  },
  {
    args: {offer: makeOffer({}), said: {description: overwriting}},
    description: 'A description cannot write over what a buyer is shown',
    expected: summary({description: overwritten}),
  },
  {
    args: {offer: 'lno1'},
    description: 'An offer that cannot be read has no summary',
    error: true,
  },
];

// Summarize an offer, which can be read to say something else
const summarize = args => {
  keys(said).forEach(key => delete said[key]);

  assign(said, args.said || {});

  return method({offer: args.offer});
};

tests.forEach(({args, description, error, expected}) => {
  test(description, () => {
    if (!!error) {
      return throws(() => summarize(args), 'Got error');
    }

    deepStrictEqual(summarize(args), expected, 'Got expected summary');
  });
});
