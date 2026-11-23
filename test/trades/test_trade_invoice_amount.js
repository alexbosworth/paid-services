const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../trades/trade_invoice_amount');

const tests = [
  {
    args: {offer_mtokens: '1000'},
    description: 'A trade in millitokens is paid its price',
    expected: {mtokens: '1000'},
  },
  {
    args: {offer_mtokens: '1000', request_mtokens: '2000'},
    description: 'A trade in millitokens is paid what is requested',
    expected: {mtokens: '2000'},
  },
  {
    args: {converted_mtokens: '100000'},
    description: 'A trade in a currency is paid its converted price',
    expected: {mtokens: '100000'},
  },
  {
    args: {converted_mtokens: '100000', request_mtokens: '100001'},
    description: 'A trade in a currency is paid more when that is requested',
    expected: {mtokens: '100001'},
  },
  {
    args: {converted_mtokens: '100000', request_mtokens: '99999'},
    description: 'A request for less than the price suggests the price',
    expected: {
      error: {
        erroneous_field: '82',
        message: 'ExpectedInvoiceRequestAmountForTradePrice',
        suggested_value: '0186a0',
      },
    },
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    deepStrictEqual(method(args), expected, 'Got expected result');
  });
});
