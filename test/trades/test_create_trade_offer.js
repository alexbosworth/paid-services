const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {makeLnd} = require('mock-lnd');
const {parseOffer} = require('invoices');

const decodeRecord = require('./../../trades/decode_trade_offer_record');
const {derivedKeyFamily} = require('./../../offers/constants');
const {getRecordKey} = require('./../../service_records');
const isTradeOffer = require('./../../trades/is_trade_offer');
const method = require('./../../trades/create_trade_offer');

const expiresAt = '2100-01-01T00:00:00.000Z';
const issuerKeyIndex = 3;
const issuerSecret = '02'.repeat(32);
const peer = '03462779ad4aad39514614751a71085f2f10e1c7a593e4e030efb5b8721ce55b0b';
const secret = 'The cake is in the oven';

// A fake LND of the node, connected to a peer, whose next issuer key is at
// a key index of 3
const makeTestLnd = () => makeLnd({
  keys: [{
    family: derivedKeyFamily,
    index: issuerKeyIndex,
    secret: issuerSecret,
  }],
  network: 'regtest',
  next_key_indexes: [{family: derivedKeyFamily, index: issuerKeyIndex}],
  peers: [{public_key: peer}],
  secret: '01'.repeat(32),
});

// Arguments to create a trade offer, with overrides
const makeArgs = overrides => ({
  description: 'Cake location',
  expires_at: expiresAt,
  lnd: makeTestLnd(),
  mtokens: '1000000',
  secrets: [{secret}],
  ...overrides,
});

// Create a trade offer and describe it and its record
const create = async args => {
  const created = await method(args);

  const {offer, record} = created;

  const {key} = await getRecordKey({index: 0, lnd: args.lnd});

  const details = parseOffer({offer});
  const decoded = decodeRecord({key, record});

  return {
    amount: details.amount,
    currency: details.currency,
    description: details.description,
    expires_at: details.expires_at,
    introduction: details.paths.map(n => n.introduction_node),
    is_trade_offer: isTradeOffer({offer}).is_trade_offer,
    key_index: decoded.key_index,
    mtokens: details.mtokens,
    record_offer: decoded.offer === offer,
    secrets: decoded.secrets,
    service_id: created.service_id === isTradeOffer({offer}).service_id,
  };
};

// What a created offer is like, with overrides
const created = overrides => ({
  amount: undefined,
  currency: undefined,
  description: 'Cake location',
  expires_at: expiresAt,
  introduction: ['031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f'],
  is_trade_offer: true,
  key_index: issuerKeyIndex,
  mtokens: '1000000',
  record_offer: true,
  secrets: [{secret, expires_at: undefined}],
  service_id: true,
  ...overrides,
});

const tests = [
  {
    args: makeArgs({}),
    description: 'A trade offer is created with a record of the trade',
    expected: created({}),
  },
  {
    args: makeArgs({amount: 500, currency: 'USD', mtokens: undefined}),
    description: 'A trade offer can be priced in a currency',
    expected: created({amount: '500', currency: 'USD', mtokens: undefined}),
  },
  {
    args: makeArgs({expires_at: undefined}),
    description: 'A trade offer can be for sale with no end',
    expected: created({expires_at: undefined}),
  },
  {
    args: makeArgs({introduction: peer}),
    description: 'A trade offer path can start at a peer',
    expected: created({introduction: [peer]}),
  },
  {
    args: makeArgs({
      secrets: [{secret: 'a'}, {expires_at: expiresAt, secret: 'b'}],
    }),
    description: 'A trade offer can sell a number of secrets, which can expire',
    expected: created({
      secrets: [
        {expires_at: undefined, secret: 'a'},
        {expires_at: expiresAt, secret: 'b'},
      ],
    }),
  },
  {
    args: makeArgs({amount: 500, currency: 'USD'}),
    description: 'A trade has one price',
    error: [400, 'ExpectedEitherMillitokensOrAmountForTradeOffer'],
  },
  {
    args: makeArgs({amount: 500, mtokens: undefined}),
    description: 'A price in a currency has a currency',
    error: [400, 'ExpectedCurrencyCodeForTradeOfferAmount'],
  },
  {
    args: makeArgs({description: 'a'.repeat(101)}),
    description: 'A description is at most 100 characters',
    error: [400, 'ExpectedShorterDescriptionForTradeOffer'],
  },
  {
    args: makeArgs({expires_at: '2025-01-01T00:00:00.000Z'}),
    description: 'A trade offer expires in the future',
    error: [400, 'ExpectedFutureExpiryForTradeOffer'],
  },
  {
    args: makeArgs({secrets: [{secret: 'a'.repeat(101)}]}),
    description: 'A secret is at most 100 bytes',
    error: [400, 'ExpectedTradeSecretOfAtMost100BytesForTradeOffer'],
  },
  {
    args: makeArgs({secrets: [{secret: ''}]}),
    description: 'A secret is not empty',
    error: [400, 'ExpectedTradeSecretForTradeOffer'],
  },
  {
    args: makeArgs({secrets: []}),
    description: 'A trade has secrets',
    error: [400, 'ExpectedTradeSecretsForTradeOffer'],
  },
  {
    args: makeArgs({secrets: [{secret: 'a'}, {secret: 'a'}]}),
    description: 'A secret is given once',
    error: [400, 'ExpectedUniqueTradeSecretsForTradeOffer'],
  },
  {
    args: makeArgs({
      secrets: [{expires_at: '2025-01-01T00:00:00.000Z', secret: 'a'}],
    }),
    description: 'A secret that expires is for sale for a time',
    error: [400, 'ExpectedFutureSecretExpiryForTradeOffer'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(method(args), error, 'Got error');
    }

    deepStrictEqual(await create(args), expected, 'Got expected result');
  });
});
