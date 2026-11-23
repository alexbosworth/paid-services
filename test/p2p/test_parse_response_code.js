const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');
const {throws} = require('node:assert/strict');

const encodeResponseCode = require('./../../p2p/encode_response_code');
const method = require('./../../p2p/parse_response_code');

const tests = [
  {
    args: {},
    description: 'A success response has no failure',
    expected: {},
  },
  {
    args: {failure: [400, 'BadRequest']},
    description: 'A response with the lowest failure code is a failure',
    expected: {failure: [400, 'BadRequest']},
  },
  {
    args: {failure: [503, 'ServerFailure']},
    description: 'A server failure is a failure',
    expected: {failure: [503, 'ServerFailure']},
  },
  {
    args: {failure: [99, 'TooLow']},
    description: 'A response code below the range of codes is not allowed',
    error: 'UnexpectedlySmallResponseCodeInResponse',
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, () => {
    const {encoded} = encodeResponseCode(args);

    if (!!error) {
      return throws(() => method({encoded}), new Error(error), 'Got error');
    }

    return deepStrictEqual(method({encoded}), expected, 'Got result');
  });
});
