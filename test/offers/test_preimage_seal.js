const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const openPreimageSeal = require('./../../offers/open_preimage_seal');
const preimageSealKey = require('./../../offers/preimage_seal_key');
const sealToPreimage = require('./../../offers/seal_to_preimage');

const otherPreimage = '0f'.repeat(32);
const preimage = '0e'.repeat(32);
const salt = '0c'.repeat(16);
const tag = 'support-note';

// Seal data and open it again with a preimage and a tag
const sealAndOpen = args => {
  const {encoded} = sealToPreimage({preimage, salt, tag, data: args.data});

  return openPreimageSeal({encoded, preimage: args.preimage, tag: args.tag});
};

const tests = [
  {
    args: {preimage, salt, tag},
    description: 'The key is the tagged hash of the preimage and the salt',
    expected: {
      key: 'ba1e5d0f1417a2fcf124eb54fcfb0f169b81fefe4fcaff667ba06f213b27a2af',
    },
    method: preimageSealKey,
  },
  {
    args: {preimage, tag, salt: '0c'.repeat(15)},
    description: 'A salt is 16 bytes',
    error: 'ExpectedSaltForPreimageSealKey',
    method: preimageSealKey,
  },
  {
    args: {preimage, salt, tag: ''},
    description: 'A seal key has a tag',
    error: 'ExpectedTagForPreimageSealKey',
    method: preimageSealKey,
  },
  {
    args: {preimage, tag, data: '00ff'},
    description: 'Data is opened with the preimage and tag it is sealed to',
    expected: {data: '00ff'},
    method: sealAndOpen,
  },
  {
    args: {tag, data: '00ff', preimage: otherPreimage},
    description: 'Data is not opened with another preimage',
    error: 'ExpectedDataSealedToPaymentPreimage',
    method: sealAndOpen,
  },
  {
    args: {preimage, data: '00ff', tag: 'other'},
    description: 'Data is not opened with another tag',
    error: 'ExpectedDataSealedToPaymentPreimage',
    method: sealAndOpen,
  },
  {
    args: {preimage, salt, tag, data: ''},
    description: 'There is data to seal',
    error: 'ExpectedDataToSealToPreimage',
    method: sealToPreimage,
  },
];

tests.forEach(({args, description, error, expected, method}) => {
  test(description, () => {
    if (!!error) {
      return throws(() => method(args), new Error(error), 'Got error');
    }

    deepStrictEqual(method(args), expected, 'Got expected result');
  });
});
