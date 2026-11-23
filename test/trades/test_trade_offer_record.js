const {deepStrictEqual, throws} = require('node:assert/strict');
const {test} = require('node:test');

const {encodeTlvStream} = require('bolt01');
const {parseOffer} = require('invoices');

const decode = require('./../../trades/decode_trade_offer_record');
const encode = require('./../../trades/encode_trade_offer_record');
const {encodeServiceRecord} = require('./../../service_records');
const {listAsHex} = require('./../../service_records');

const asList = entries => listAsHex({items: entries}).encoded;
const createdAt = '2026-11-20T00:00:00.000Z';
const expiresAt = '2027-02-18T00:00:00.000Z';
const key = '01'.repeat(32);
const {keys} = Object;
const offer = 'lno1qgsqvgnwgcg35z6ee2h3yczraddm72xrfua9uve2rlrm9deu7xyfzrc2qaeh2ursdae8g93pqff3lesxsy69q0f8yvfnyf7gv7kglfkg83fhaxjyc0zmm0wtrl3nw';
const pathIds = ['02'.repeat(32)];
const secret = 'The cake is in the oven';
const type = '2975068355';
const utf8AsHex = text => Buffer.from(text, 'utf8').toString('hex');

// A secret entry of records, as its TLV stream
const entry = records => encodeTlvStream({records}).encoded;

// A secret entry of a secret that does not expire
const secretEntry = text => entry([{type: '0', value: utf8AsHex(text)}]);

// A secret as it is decoded, with an expiry or without one
const listed = (text, expiry) => ({expires_at: expiry, secret: text});

// Make arguments to encode a record with, replacing defaults with overrides
const makeArgs = overrides => {
  const args = {
    key,
    offer,
    created_at: createdAt,
    key_index: 0,
    path_ids: pathIds,
    record_key_index: 0,
    secrets: [{secret}],
  };

  keys(overrides).forEach(k => args[k] = overrides[k]);

  return args;
};

// The default decoded record, with overrides
const decoded = overrides => ({
  offer,
  created_at: createdAt,
  key_index: 0,
  max_requests_per_hour: undefined,
  max_unpaid_invoices_per_hour: undefined,
  path_ids: pathIds,
  secrets: [listed(secret)],
  ...overrides,
});

// Trade data with records replaced or added by type
const makeData = changes => {
  const records = [
    {type: '0', value: parseOffer({offer}).encoded},
    {type: '2', value: ''},
    {type: '4', value: listAsHex({items: pathIds}).encoded},
    {type: '10', value: asList([secretEntry(secret)])},
    {type: '12', value: '6aff8d80'},
  ];

  const changed = records
    .filter(n => !changes.find(c => c.type === n.type))
    .concat(changes.filter(n => n.value !== null));

  changed.sort((a, b) => Number(a.type) - Number(b.type));

  return encodeTlvStream({records: changed}).encoded;
};

// Make a service record around trade data
const wrap = args => encodeServiceRecord({
  key,
  data: args.data || makeData([]),
  record_key_index: 0,
  type: args.type || type,
  version: args.version || 1,
}).record;

// Encode a record and decode it again
const roundTrip = args => decode({key, record: encode(args).record});

// Make a record around trade data with the secrets record set to a value
const withSecrets = value => wrap({data: makeData([{value, type: '10'}])});

const tests = [
  {
    args: makeArgs({
      key_index: 7,
      max_requests_per_hour: 500,
      max_unpaid_invoices_per_hour: 25,
    }),
    description: 'A record is decoded to what it was encoded with',
    expected: decoded({
      key_index: 7,
      max_requests_per_hour: 500,
      max_unpaid_invoices_per_hour: 25,
    }),
    method: roundTrip,
  },
  {
    args: makeArgs({secrets: [{secret: 'a'.repeat(100)}]}),
    description: 'The longest secret is 100 bytes',
    expected: decoded({secrets: [listed('a'.repeat(100))]}),
    method: roundTrip,
  },
  {
    args: makeArgs({secrets: [{secret: 'a'}, {secret: 'b'}, {secret: 'c'}]}),
    description: 'A record holds a number of secrets',
    expected: decoded({secrets: [listed('a'), listed('b'), listed('c')]}),
    method: roundTrip,
  },
  {
    args: makeArgs({
      secrets: [{secret: 'a', expires_at: '2027-02-18T00:00:00.999Z'}],
    }),
    description: 'A secret can expire, at a time kept in seconds',
    expected: decoded({secrets: [listed('a', expiresAt)]}),
    method: roundTrip,
  },
  {
    args: makeArgs({created_at: '2026-11-20T00:00:00.999Z'}),
    description: 'The time a trade is created at is kept in seconds',
    expected: decoded({}),
    method: roundTrip,
  },
  {
    args: makeArgs({secrets: [{secret: 'a'.repeat(101)}]}),
    description: 'A secret longer than 100 bytes is not encoded',
    error: 'ExpectedTradeSecretOfAtMost100BytesToEncodeTradeRecord',
    method: encode,
  },
  {
    args: makeArgs({secrets: [{secret: ''}]}),
    description: 'A secret is not empty',
    error: 'ExpectedTradeSecretToEncodeTradeRecord',
    method: encode,
  },
  {
    args: makeArgs({secrets: ['a']}),
    description: 'A secret is given with its expiry, as an object',
    error: 'ExpectedTradeSecretToEncodeTradeRecord',
    method: encode,
  },
  {
    args: makeArgs({secrets: []}),
    description: 'A record has secrets',
    error: 'ExpectedTradeSecretsToEncodeTradeRecord',
    method: encode,
  },
  {
    args: makeArgs({secrets: [{secret: 'a'}, {secret: 'a'}]}),
    description: 'A secret is in a record once',
    error: 'ExpectedUniqueTradeSecretsToEncodeTradeRecord',
    method: encode,
  },
  {
    args: makeArgs({secrets: [{secret: 'a', expires_at: 'date'}]}),
    description: 'A secret expires at a date',
    error: 'ExpectedTradeSecretExpiryDateToEncodeTradeRecord',
    method: encode,
  },
  {
    args: makeArgs({created_at: 'date'}),
    description: 'A record has the date it was created',
    error: 'ExpectedCreatedAtDateToEncodeTradeRecord',
    method: encode,
  },
  {
    args: makeArgs({path_ids: ['03'.repeat(15)]}),
    description: 'A path id is at least 16 bytes',
    error: 'ExpectedPathIdsOfAtLeast16BytesToEncodeTradeRecord',
    method: encode,
  },
  {
    args: {key, record: wrap({})},
    description: 'A record made around trade data is decoded',
    expected: decoded({}),
    method: decode,
  },
  {
    args: {key, record: wrap({type: '1'})},
    description: 'A record of another service type is not a trade record',
    error: 'ExpectedTradeSecretServiceRecord',
    method: decode,
  },
  {
    args: {key, record: wrap({version: 2})},
    description: 'A record of another version is not supported',
    error: 'UnsupportedTradeSecretServiceRecordVersion',
    method: decode,
  },
  {
    args: {key, record: withSecrets(null)},
    description: 'A record has secrets to sell',
    error: 'ExpectedTradeFieldsInTradeRecord',
    method: decode,
  },
  {
    args: makeArgs({secrets: undefined}),
    description: 'A record is not encoded without secrets',
    error: 'ExpectedTradeSecretsToEncodeTradeRecord',
    method: encode,
  },
  {
    args: {key, record: withSecrets(String())},
    description: 'A record has at least one secret',
    error: 'ExpectedTradeSecretsInTradeRecord',
    method: decode,
  },
  {
    args: {key, record: withSecrets('05ab')},
    description: 'The secrets of a record are a list',
    error: 'ExpectedTradeSecretsListInTradeRecord',
    method: decode,
  },
  {
    args: {key, record: withSecrets(asList(['0005']))},
    description: 'A secret entry is a TLV stream',
    error: 'ExpectedTlvStreamSecretEntryInTradeRecord',
    method: decode,
  },
  {
    args: {key, record: withSecrets(asList([entry([{type: '0', value: ''}])]))},
    description: 'A secret in a record is not empty',
    error: 'ExpectedTradeSecretInTradeRecord',
    method: decode,
  },
  {
    args: {
      key,
      record: withSecrets(asList([secretEntry('a'), secretEntry('a')])),
    },
    description: 'A secret is in a record once',
    error: 'ExpectedUniqueTradeSecretsInTradeRecord',
    method: decode,
  },
  {
    args: {
      key,
      record: withSecrets(asList([
        entry([{type: '0', value: '61'}, {type: '4', value: '00'}]),
      ])),
    },
    description: 'An unknown even record in a secret entry is not ignored',
    error: 'UnexpectedUnknownRequiredRecordInTradeSecretEntry',
    method: decode,
  },
  {
    args: {
      key,
      record: withSecrets(asList([
        entry([{type: '0', value: '61'}, {type: '5', value: '00'}]),
      ])),
    },
    description: 'An unknown odd record in a secret entry is ignored',
    expected: decoded({secrets: [listed('a')]}),
    method: decode,
  },
  {
    args: {
      key,
      record: withSecrets(asList([
        entry([{type: '0', value: '61'}, {type: '2', value: '20'.repeat(8)}]),
      ])),
    },
    description: 'The expiry of a secret is a safe number',
    error: 'ExpectedSafeNumberInTradeRecord',
    method: decode,
  },
  {
    args: {key, record: wrap({data: makeData([{type: '12', value: null}])})},
    description: 'A record has the time the trade was made',
    error: 'ExpectedTradeFieldsInTradeRecord',
    method: decode,
  },
  {
    args: {
      key,
      record: withSecrets(asList([entry([{type: '0', value: 'ff'}])])),
    },
    description: 'A secret in a record is UTF-8 text',
    error: 'ExpectedUtf8TradeSecretInTradeRecord',
    method: decode,
  },
  {
    args: {key, record: withSecrets(asList([secretEntry('a'.repeat(101))]))},
    description: 'A secret in a record is at most 100 bytes',
    error: 'ExpectedTradeSecretOfAtMost100BytesInTradeRecord',
    method: decode,
  },
  {
    args: {key, record: wrap({data: makeData([{type: '14', value: '00'}])})},
    description: 'An unknown even record cannot be ignored',
    error: 'UnexpectedUnknownRequiredRecordInTradeRecord',
    method: decode,
  },
  {
    args: {key, record: wrap({data: makeData([{type: '15', value: '00'}])})},
    description: 'An unknown odd record is ignored',
    expected: decoded({}),
    method: decode,
  },
  {
    args: {
      key,
      record: wrap({
        data: makeData([{
          type: '4',
          value: listAsHex({items: ['03'.repeat(15)]}).encoded,
        }]),
      }),
    },
    description: 'A path id in a record is at least 16 bytes',
    error: 'ExpectedPathIdsOfAtLeast16BytesInTradeRecord',
    method: decode,
  },
  {
    args: {key: '02'.repeat(32), record: wrap({})},
    description: 'A record is opened with its record key',
    error: 'ExpectedServiceRecordMadeByThisNode',
    method: decode,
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
