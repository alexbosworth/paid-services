const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');
const {makeInvoice} = require('mock-lnd');

const decodeTrade = require('./../../trades/decode_trade');

const buyer = '02989c0b76cb563971fdc9bef31ec06c3560f3249d6ee9e5d83c57625596e05f6f';
const encryptPath = require.resolve('./../../trades/encrypt_trade_secret');
const request = makeInvoice({}).payment_request;

// The public channels of the node, and the invoices that were made
const channels = [];
const invoices = [];

mock.method(lnService, 'createInvoice', ({lnd, ...args}, cbk) => {
  invoices.push(args);

  return cbk(null, {request, id: '00'.repeat(32)});
});

mock.method(lnService, 'getChannels', (args, cbk) => {
  // Only the public channels are asked for
  if (!args.is_public) {
    return cbk([400, 'ExpectedPublicChannels']);
  }

  return cbk(null, {channels});
});

require(encryptPath);

// A secret is encrypted to the node that it is sold to
require.cache[encryptPath].exports = ({secret, to}, cbk) => {
  return cbk(null, {
    payment_secret: '0e'.repeat(32),
    trade_auth_tag: '0a'.repeat(16),
    trade_cipher: `${to}${secret}`,
  });
};

const method = require('./../../trades/finalize_trade');

// Finalize a trade on a node with or without public channels, and get the
// invoice that was made and what the trade holds
const finalize = async args => {
  channels.splice(0, channels.length, ...[{}].filter(() => !args.is_private));
  invoices.splice(0);

  const {id, secret, trade} = await method({
    description: 'Code',
    expires_at: '2100-01-01T00:00:00.000Z',
    lnd: {},
    secret: 'a',
    to: buyer,
    tokens: 25,
  });

  const [invoice] = invoices;

  return {id, invoice, secret, trade: decodeTrade({trade}).secret};
};

// What a finalized trade is
const finalized = isPrivate => ({
  id: '00'.repeat(32),
  invoice: {
    description: 'Code',
    expires_at: '2100-01-01T00:00:00.000Z',
    is_including_private_channels: isPrivate,
    secret: '0e'.repeat(32),
    tokens: 25,
  },
  secret: '0e'.repeat(32),
  trade: {
    request,
    auth: '0a'.repeat(16),
    payload: `${buyer}61`,
  },
});

const tests = [
  {
    args: {},
    description: 'A trade is an encrypted secret and an invoice to pay',
    expected: finalized(false),
  },
  {
    args: {is_private: true},
    description: 'A node without public channels is paid over private ones',
    expected: finalized(true),
  },
  {
    args: {lnd: {}, secret: 'a', to: buyer, tokens: 25},
    description: 'A description is expected',
    error: [400, 'ExpectedDescriptionToFinalizeTrade'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await finalize(args), expected, 'Got expected trade');
  });
});
