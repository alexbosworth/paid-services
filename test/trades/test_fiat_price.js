const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../trades/fiat_price');

const tests = [
  {
    args: {amount: 5, currency: 'USD'},
    description: 'An amount of cents is a price in dollars',
    expected: {price: '0.05*USD'},
  },
  {
    args: {amount: '1250', currency: 'USD'},
    description: 'An amount can be a string, like in an offer',
    expected: {price: '12.50*USD'},
  },
  {
    args: {amount: 500, currency: 'JPY'},
    description: 'A currency without minor units is priced in whole units',
    expected: {price: '500*JPY'},
  },
  {
    args: {amount: 1234, currency: 'BHD'},
    description: 'A currency can have three digits of minor units',
    expected: {price: '1.234*BHD'},
  },
  {
    args: {amount: 1, currency: 'dollars'},
    description: 'A currency is an ISO 4217 code',
    error: 'ExpectedKnownCurrencyForFiatPrice',
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, () => {
    if (!!error) {
      return throws(() => method(args), new Error(error), 'Got error');
    }

    deepStrictEqual(method(args), expected, 'Got expected price');
  });
});
