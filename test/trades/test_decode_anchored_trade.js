const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const {encodeTlvStream} = require('bolt01');

const encodeAnchoredTrade = require('./../../trades/encode_anchored_trade');
const method = require('./../../trades/decode_anchored_trade');

const asBase64 = hex => Buffer.from(hex, 'hex').toString('base64');
const description = 'description';
const prefix = 'anchor-trade-secret:';
const secret = 'secret';
const utf8AsHex = utf8 => Buffer.from(utf8, 'utf8').toString('hex');

// An encoded trade, as it is kept in the description of an anchor invoice
const {encoded} = encodeAnchoredTrade({description, secret});

// Records of a trade, with a last record that takes in 51 more bytes, which
// is what text added after the trade would decode to
const open = encodeTlvStream({
  records: [
    {type: '0', value: utf8AsHex(secret)},
    {type: '1', value: utf8AsHex(description)},
  ],
});

const withLast = asBase64(`${open.encoded}0534`).replace(/=/g, '');

const planted = `${prefix}${withLast}`;

const tests = [
  {
    args: {encoded},
    description: 'An anchored trade is decoded',
    expected: {trade: {description, secret, price: undefined}},
  },
  {
    args: {encoded: 'description'},
    description: 'A description without the prefix is not a trade',
    expected: {},
  },
  {
    args: {encoded: `${encoded} for ${'02'.repeat(33)}`},
    description: 'A trade with text added to it is not a trade',
    expected: {},
  },
  {
    args: {encoded: `${planted} for ${'02'.repeat(33)}`},
    description: 'Text added to a trade is not decoded as part of it',
    expected: {},
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, () => {
    deepStrictEqual(method(args), expected, 'Got expected result');
  });
});
