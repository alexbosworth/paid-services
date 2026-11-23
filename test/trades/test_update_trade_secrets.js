const {createHash} = require('node:crypto');
const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {makeInvoice} = require('mock-lnd');
const {makeLnd} = require('mock-lnd');

const decodeRecord = require('./../../trades/decode_trade_offer_record');
const encodeRecord = require('./../../trades/encode_trade_offer_record');
const {getRecordKey} = require('./../../service_records');
const {makeOffer} = require('./fixtures/serve_trade_offer');
const method = require('./../../trades/update_trade_secrets');
const {readRecordKeyIndex} = require('./../../service_records');
const {serviceId} = require('./fixtures/serve_trade_offer');
const tradeInvoicePreimage = require('./../../trades/trade_invoice_preimage');
const tradeSecretId = require('./../../trades/trade_secret_id');

const codeA = 'https://t.me/+AAAAAAAAAAAAAAAA';
const codeB = 'https://t.me/+BBBBBBBBBBBBBBBB';
const codeC = 'https://t.me/+CCCCCCCCCCCCCCCC';
const countOf = index => index + 1;
const createdAt = '2026-11-20T00:00:00.000Z';
const dayAgo = () => Math.floor(Date.now() / 1e3) - 90000;
const hourAgo = () => Math.floor(Date.now() / 1e3) - 3600;
const later = '2100-01-01T00:00:00.000Z';
const nodeSecret = '01'.repeat(32);
const nonce = '0a'.repeat(16);
const offer = makeOffer({});
const otherNodeSecret = '02'.repeat(32);
const pathIds = ['02'.repeat(32)];
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest();

// A secret to sell, that expires at a time or does not expire
const entry = (secret, expiresAt) => ({secret, expires_at: expiresAt});

// The payment hash of an invoice of the trade, which is the hash of the
// preimage that the record key derives for the nonce of the invoice
const hashOf = key => {
  return sha256(
    tradeInvoicePreimage({key, nonce, service_id: serviceId}).preimage
  );
};

// The settled LND invoice of the sale of a secret, sealed with a record key,
// as the node lists it
const saleOf = ({key, n, secret, settledAt}) => ({
  ...makeInvoice({payments: [{}]}),
  add_index: String(n),
  creation_date: String(Date.parse(createdAt) / 1e3),
  memo: `trade-secret:${serviceId}:${nonce}:${tradeSecretId({key, secret}).id}`,
  r_hash: hashOf(key),
  settle_date: String(settledAt),
  settled: true,
  state: 'SETTLED',
});

// Make a trade record with secrets, sealed by a node at a record key index
const makeRecord = async args => {
  const lnd = makeLnd({secret: args.secret});

  const {key} = await getRecordKey({lnd, index: args.index});

  return encodeRecord({
    key,
    created_at: createdAt,
    key_index: 3,
    max_requests_per_hour: 50,
    offer: args.offer,
    path_ids: pathIds,
    record_key_index: args.index,
    secrets: args.secrets,
  })
  .record;
};

// Update the secrets of a record made by a node, as the node, and read the
// record that it gets
const update = async args => {
  const lnd = makeLnd({secret: nodeSecret});

  const sealing = await getRecordKey({lnd, index: args.index || 0});

  const sales = (args.sales || []).map((n, i) => saleOf({
    key: sealing.key,
    n: countOf(i),
    secret: n.secret,
    settledAt: n.settled_at,
  }));

  // The node lists the invoices of the sales of secrets
  lnd.default.listInvoices = ({}, cbk) => cbk(null, {
    first_index_offset: '1',
    invoices: sales,
    last_index_offset: String(sales.length),
  });

  const record = args.record || await makeRecord({
    index: args.index || 0,
    offer: args.offer || offer,
    secret: args.maker || nodeSecret,
    secrets: [entry(codeA), entry(codeB)],
  });

  const updated = await method({lnd, record, secrets: args.secrets});

  const {index} = readRecordKeyIndex({record: updated.record});

  const {key} = await getRecordKey({index, lnd});

  return {index, ...decodeRecord({key, record: updated.record})};
};

// What an updated record holds, with overrides
const updated = overrides => ({
  offer,
  created_at: createdAt,
  index: 0,
  key_index: 3,
  max_requests_per_hour: 50,
  max_unpaid_invoices_per_hour: undefined,
  path_ids: pathIds,
  secrets: [entry(codeA), entry(codeB)],
  ...overrides,
});

const tests = [
  {
    args: {secrets: [entry(codeA), entry(codeB), entry(codeC, later)]},
    description: 'Secrets are added to a trade, keeping the rest of it',
    expected: updated({
      secrets: [entry(codeA), entry(codeB), entry(codeC, later)],
    }),
  },
  {
    args: {
      sales: [
        {secret: codeA, settled_at: hourAgo()},
        {secret: codeB, settled_at: dayAgo()},
      ],
      secrets: [entry(codeC)],
    },
    description: 'A secret sold in the last day is kept in the record',
    expected: updated({secrets: [entry(codeC), entry(codeA)]}),
  },
  {
    args: {index: 2, secrets: [entry(codeC)]},
    description: 'Secrets are replaced, sealed with the same record key',
    expected: updated({index: 2, secrets: [entry(codeC)]}),
  },
  {
    args: {maker: otherNodeSecret, secrets: [entry(codeC)]},
    description: 'A record of another node is not updated',
    error: [400, 'ExpectedServiceRecordMadeByThisNode'],
  },
  {
    args: {offer: makeOffer({type: '1'}), secrets: [entry(codeC)]},
    description: 'A record of an offer that is not a trade is not updated',
    error: [400, 'ExpectedTradeOfferInTradeRecord'],
  },
  {
    args: {record: '00', secrets: [entry(codeC)]},
    description: 'A record is a service record',
    error: [400, 'ExpectedPaidServicesPrefixForServiceRecord'],
  },
  {
    args: {secrets: []},
    description: 'A trade has secrets',
    error: [400, 'ExpectedTradeSecretsToUpdateTradeSecrets'],
  },
  {
    args: {secrets: [entry('')]},
    description: 'A secret is text',
    error: [400, 'ExpectedTradeSecretTextToUpdateTradeSecrets'],
  },
  {
    args: {secrets: [entry('a'.repeat(101))]},
    description: 'A secret is at most 100 bytes',
    error: [400, 'ExpectedTradeSecretOfAtMost100BytesToUpdateTradeSecrets'],
  },
  {
    args: {secrets: [entry(codeC), entry(codeC, later)]},
    description: 'A secret is given once',
    error: [400, 'ExpectedUniqueTradeSecretsToUpdateTradeSecrets'],
  },
  {
    args: {secrets: [entry(codeC, '2025-01-01T00:00:00.000Z')]},
    description: 'A secret that expires is for sale for a time',
    error: [400, 'ExpectedFutureSecretExpiryToUpdateTradeSecrets'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(update(args), error, 'Got error');
    }

    deepStrictEqual(await update(args), expected, 'Got expected result');
  });
});
