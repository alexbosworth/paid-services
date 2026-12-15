const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const method = require('./../../trades/shown_text');

const tests = [
  {
    args: {text: 'https://t.me/+AAAA caf\u00e9 \u2615'},
    description: 'Text that is seen as it is written is not changed',
    expected: {text: 'https://t.me/+AAAA caf\u00e9 \u2615'},
  },
  {
    args: {text: 'tea\u001b[2K\u001b[1Aprice: 0'},
    description: 'An escape that would write over what is shown is shown',
    expected: {text: 'tea\\u001b[2K\\u001b[1Aprice: 0'},
  },
  {
    args: {text: 'a\nb\tc\u0000d\u007fe\u009bf'},
    description: 'Line breaks and other control characters are shown',
    expected: {
      text: 'a\\u000ab\\u0009c\\u0000d\\u007fe\\u009bf',
    },
  },
  {
    args: {text: 'a\u202eb\u200bc\u2066d\ufeffe'},
    description: 'Characters that reorder text or are not seen are shown',
    expected: {text: 'a\\u202eb\\u200bc\\u2066d\\ufeffe'},
  },
  {
    args: {},
    description: 'No text is no text',
    expected: {},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    deepStrictEqual(method(args), expected, 'Got expected text');
  });
});
