const {createHash} = require('node:crypto');
const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {makeInvoice} = require('mock-lnd');

const {asKey} = require('./fixtures/serve_trade_offer');
const encodeRecord = require('./../../trades/encode_trade_offer_record');
const {makeOffer} = require('./fixtures/serve_trade_offer');
const {makeRecord} = require('./fixtures/serve_trade_offer');
const {makeTestLnd} = require('./fixtures/serve_trade_offer');
const method = require('./../../trades/get_trade_secrets');
const {recordKey} = require('./fixtures/serve_trade_offer');
const sealBuyerDetails = require('./../../trades/seal_buyer_details');
const {serviceId} = require('./fixtures/serve_trade_offer');
const tradeInvoicePreimage = require('./../../trades/trade_invoice_preimage');
const tradeSecretId = require('./../../trades/trade_secret_id');

const codeA = 'https://t.me/+AAAAAAAAAAAAAAAA';
const codeB = 'https://t.me/+BBBBBBBBBBBBBBBB';
const codeC = 'https://t.me/+CCCCCCCCCCCCCCCC';
const later = '2100-01-01T00:00:00.000Z';
const madeAt = Date.parse('2026-11-20T01:00:00.000Z') / 1e3;
const saleOf = sale => sale || {};
const soldAt = Date.parse('2026-11-20T01:05:00.000Z') / 1e3;
const soldDate = '2026-11-20T01:05:00.000Z';
const nonceOf = n => `0${n}`.repeat(16);
const offer = makeOffer({});
const otherServiceId = '0e'.repeat(16);
const past = '2025-01-01T00:00:00.000Z';
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest('hex');

// The id of a secret, as the memo of an invoice has it
const idOf = text => tradeSecretId({key: recordKey, secret: text}).id;

// The payment hash of the nth invoice, which is the hash of the preimage
// that the node derives for the nonce of the invoice
const hashOf = n => sha256(tradeInvoicePreimage({
  key: recordKey,
  nonce: nonceOf(n),
  service_id: serviceId,
})
.preimage);

// The sealed details of a buyer that a secret was sent to, at its note
const sealedFor = (n, note) => {
  // Exit early when there is no buyer to send the secret to
  if (!note) {
    return '';
  }

  const {sealed} = sealBuyerDetails({
    note,
    is_note_delivery: true,
    key: recordKey,
    nonce: nonceOf(n),
    payer_id: asKey(2),
    service_id: serviceId,
  });

  return `:${sealed}`;
};

// A hold invoice that the node made for a secret of a trade, the nth one,
// for a buyer that the secret is sent to at a note when there is a note. A
// forged invoice has the memo of the trade, and another payment hash
const invoiceFor = ({forged, n, note, state, text, trade}) => ({
  state,
  add_index: n,
  creation_date: madeAt,
  id: !forged ? hashOf(n) : sha256(hashOf(n)),
  memo: `trade-secret:${trade || serviceId}:${nonceOf(n)}:${idOf(text)}` +
    sealedFor(n, note),
  payment: '02'.repeat(32),
  request: makeInvoice({}).payment_request,
  settle_date: soldAt,
  value_msat: '1000',
});

// A secret as it is listed, when it does not expire, and its sale when it
// was sold
const listed = (secret, sale) => ({
  secret,
  expires_at: undefined,
  is_expired: false,
  is_sold: !!sale,
  payer_note: saleOf(sale).note,
  payer_offer: undefined,
  sale_id: saleOf(sale).id,
  sold_at: !sale ? undefined : soldDate,
});

// A record made by another node
const otherRecord = encodeRecord({
  offer,
  created_at: '2026-11-20T00:00:00.000Z',
  key: '0f'.repeat(32),
  key_index: 0,
  path_ids: ['01'.repeat(32)],
  record_key_index: 0,
  secrets: [{secret: codeA}],
}).record;

// Get the secrets of a record with a fake LND that has made invoices
const get = async args => {
  const {lnd} = makeTestLnd({invoices: args.invoices || [], lookups: {}});

  return await method({lnd, record: args.record});
};

const tests = [
  {
    args: {record: makeRecord(offer, [codeA, codeB])},
    description: 'The secrets of a new trade are not sold',
    expected: {secrets: [listed(codeA), listed(codeB)]},
  },
  {
    args: {
      invoices: [
        invoiceFor({n: 1, state: 'SETTLED', text: codeA}),
        invoiceFor({n: 2, state: 'OPEN', text: codeB}),
        invoiceFor({n: 3, state: 'ACCEPTED', text: codeC}),
      ],
      record: makeRecord(offer, [codeA, codeB, codeC]),
    },
    description: 'A secret is sold once an invoice for it is paid',
    expected: {
      secrets: [listed(codeA, {id: hashOf(1)}), listed(codeB), listed(codeC)],
    },
  },
  {
    args: {
      invoices: [
        invoiceFor({n: 1, note: '@alex', state: 'SETTLED', text: codeA}),
      ],
      record: makeRecord(offer, [codeA]),
    },
    description: 'A sold secret is listed with the note it was sent to',
    expected: {secrets: [listed(codeA, {id: hashOf(1), note: '@alex'})]},
  },
  {
    args: {
      invoices: [invoiceFor({n: 1, state: 'CANCELED', text: codeA})],
      record: makeRecord(offer, [codeA]),
    },
    description: 'A canceled invoice does not sell its secret',
    expected: {secrets: [listed(codeA)]},
  },
  {
    args: {
      invoices: [
        invoiceFor({
          n: 1,
          state: 'SETTLED',
          text: codeA,
          trade: otherServiceId,
        }),
      ],
      record: makeRecord(offer, [codeA]),
    },
    description: 'A sale for another trade does not sell a secret',
    expected: {secrets: [listed(codeA)]},
  },
  {
    args: {
      invoices: [
        invoiceFor({forged: true, n: 1, state: 'SETTLED', text: codeA}),
      ],
      record: makeRecord(offer, [codeA]),
    },
    description: 'An invoice that the node did not make sells no secret',
    expected: {secrets: [listed(codeA)]},
  },
  {
    args: {
      invoices: [invoiceFor({n: 1, state: 'SETTLED', text: 'Old code'})],
      record: makeRecord(offer, [codeA]),
    },
    description: 'A sold secret that is no longer in the record is not listed',
    expected: {secrets: [listed(codeA)]},
  },
  {
    args: {
      record: makeRecord(offer, [
        {expires_at: past, secret: codeA},
        {expires_at: later, secret: codeB},
      ]),
    },
    description: 'A secret is listed with its expiry, and if it expired',
    expected: {
      secrets: [
        {...listed(codeA), expires_at: past, is_expired: true},
        {...listed(codeB), expires_at: later},
      ],
    },
  },
  {
    args: {record: makeRecord(makeOffer({type: '1'}))},
    description: 'A record of an offer that is not a trade is not read',
    error: [400, 'ExpectedTradeOfferInTradeRecord'],
  },
  {
    args: {record: otherRecord},
    description: 'A record of another node is not read',
    error: [400, 'ExpectedServiceRecordMadeByThisNode'],
  },
  {
    args: {record: '00'},
    description: 'A record is a service record',
    error: [400, 'ExpectedPaidServicesPrefixForServiceRecord'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(get(args), error, 'Got error');
    }

    deepStrictEqual(await get(args), expected, 'Got expected result');
  });
});
