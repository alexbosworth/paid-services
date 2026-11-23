const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const {makeOffer} = require('./fixtures/serve_trade_offer');
const method = require('./../../trades/is_trade_offer');
const {serviceId} = require('./fixtures/serve_trade_offer');

const tests = [
  {
    args: {offer: makeOffer({})},
    description: 'An offer labeled as a trade with a price is a trade offer',
    expected: {is_trade_offer: true, service_id: serviceId},
  },
  {
    args: {offer: makeOffer({amount: '100', currency: 'USD'})},
    description: 'A trade offer can be priced in a currency',
    expected: {is_trade_offer: true, service_id: serviceId},
  },
  {
    args: {offer: makeOffer({type: '1'})},
    description: 'An offer labeled as another service is not a trade offer',
    expected: {is_trade_offer: false},
  },
  {
    args: {offer: 'lno1'},
    description: 'Something that is not an offer is not a trade offer',
    expected: {is_trade_offer: false},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    deepStrictEqual(method(args), expected, 'Got expected result');
  });
});
