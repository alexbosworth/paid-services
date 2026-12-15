const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../trades/convert_fiat_amount');

// A request function that gives an exchange rate of 100,000 per coin
const request = ({}, cbk) => {
  return cbk(null, {statusCode: 200}, {rates: {eur: {value: 100000}}});
};

const tests = [
  {
    args: {request, amount: 500, currency: 'EUR'},
    description: 'An amount of a currency is converted to millitokens',
    expected: {mtokens: '5000000'},
  },
  {
    args: {request, currency: 'EUR'},
    description: 'An amount is expected',
    error: [400, 'ExpectedAmountToConvertFiatAmount'],
  },
  {
    args: {request, amount: 500},
    description: 'A currency is expected',
    error: [400, 'ExpectedCurrencyToConvertFiatAmount'],
  },
  {
    args: {amount: 500, currency: 'EUR'},
    description: 'A request function is expected',
    error: [400, 'ExpectedRequestFunctionToConvertFiatAmount'],
  },
  {
    args: {request, amount: 500, currency: 'euros'},
    description: 'A currency is an ISO 4217 code',
    error: [400, 'ExpectedKnownCurrencyForFiatPrice'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await method(args), expected, 'Got expected conversion');
  });
});
