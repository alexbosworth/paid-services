const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const {transactionFromComponents} = require('@alexbosworth/blockchain');

const method = require('./../../swaps/is_refund_spend');

const annex = '50';
const block = 'c0'.repeat(33);
const id = '01'.repeat(32);
const script = '51';
const secret = '02'.repeat(32);
const signature = '03'.repeat(64);

// Make a transaction that spends an output with a witness
const spending = (witness, spends) => transactionFromComponents({
  inputs: [{witness, id: spends || id, script: '', sequence: 0, vout: 0}],
  locktime: 0,
  outputs: [{script: '51', tokens: 1}],
  version: 2,
})
.transaction;

const tests = [
  {
    args: {witness: [signature, script, block]},
    description: 'A signature, script, and control block is a refund',
    expected: {is_refund: true},
  },
  {
    args: {witness: [signature, script, block, annex]},
    description: 'A refund can have an annex',
    expected: {is_refund: true},
  },
  {
    args: {witness: [signature]},
    description: 'A cooperative spend is not a refund',
    expected: {is_refund: false},
  },
  {
    args: {witness: [secret, signature, script, block]},
    description: 'A claim with the secret is not a refund',
    expected: {is_refund: false},
  },
  {
    args: {spends: '04'.repeat(32), witness: [signature, script, block]},
    description: 'A spend of another output is not a refund of the swap',
    expected: {is_refund: false},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    const got = method({
      transaction: spending(args.witness, args.spends),
      transaction_id: id,
      transaction_vout: 0,
    });

    return deepStrictEqual(got, expected, 'Got expected result');
  });
});
