const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');
const {throws} = require('node:assert/strict');

const method = require('./../../swaps/check_swap_costs');

const {keys} = Object;

// Make arguments for the method, replacing defaults with overrides
const makeArgs = overrides => {
  const args = {
    deposit_mtokens: '1000000',
    funding_mtokens: '100100000',
    max_deposit: 1000,
    max_swap_fee: 1100,
    tokens: 100000,
  };

  keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

const tests = [
  {
    args: makeArgs({}),
    description: 'Costs at the limits are allowed',
    expected: {swap_fee_mtokens: '1100000'},
  },
  {
    args: makeArgs({max_swap_fee: undefined}),
    description: 'The swap fee has no limit unless one is given',
    expected: {swap_fee_mtokens: '1100000'},
  },
  {
    args: makeArgs({funding_mtokens: '99000000', max_swap_fee: 0}),
    description: 'A deposit can be made up for by a lower funding amount',
    expected: {swap_fee_mtokens: '0'},
  },
  {
    args: makeArgs({deposit_mtokens: '1000001'}),
    description: 'A deposit over the limit is refused',
    error: 'ExpectedLowerDepositAmountForSwap',
  },
  {
    args: makeArgs({funding_mtokens: '100100001'}),
    description: 'A funding amount that makes the fee too high is refused',
    error: 'ExpectedLowerSwapFeeForSwap',
  },
  {
    args: makeArgs({deposit_mtokens: undefined}),
    description: 'A deposit amount is expected',
    error: 'ExpectedDepositAmountToCheckSwapCosts',
  },
  {
    args: makeArgs({funding_mtokens: '0'}),
    description: 'A funding request has an amount',
    error: 'ExpectedFundingAmountToCheckSwapCosts',
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, () => {
    if (!!error) {
      return throws(() => method(args), new Error(error), 'Got error');
    }

    return deepStrictEqual(method(args), expected, 'Got expected result');
  });
});
