const {createHash} = require('node:crypto');
const {deepStrictEqual, rejects} = require('node:assert/strict');
const {test} = require('node:test');

const {createOffer} = require('invoices');
const {createSignedInvoice} = require('invoices');
const {createSignedInvoiceRequest} = require('invoices');
const {createUnsignedInvoice} = require('invoices');
const {createUnsignedInvoiceRequest} = require('invoices');
const {makeInvoice} = require('mock-lnd');
const {signSchnorr} = require('tiny-secp256k1');

const {asKey} = require('./fixtures/serve_trade_offer');
const {makeOffer} = require('./fixtures/serve_trade_offer');
const {makeRecord} = require('./fixtures/serve_trade_offer');
const {makeTestLnd} = require('./fixtures/serve_trade_offer');
const method = require('./../../trades/get_trade_sale');
const {recordKey} = require('./fixtures/serve_trade_offer');
const sealBuyerDetails = require('./../../trades/seal_buyer_details');
const sealTradeSecret = require('./../../trades/seal_trade_secret');
const {serviceId} = require('./fixtures/serve_trade_offer');
const tradeInvoicePreimage = require('./../../trades/trade_invoice_preimage');
const tradeSecretId = require('./../../trades/trade_secret_id');

const codeA = 'https://t.me/+AAAAAAAAAAAAAAAA';
const forged = '0b'.repeat(32);
const madeAt = Date.parse('2026-11-20T01:00:00.000Z') / 1e3;
const nonce = '0a'.repeat(16);
const offer = makeOffer({});
const otherServiceId = '0e'.repeat(16);
const sha256 = hex => createHash('sha256').update(hex, 'hex').digest('hex');
const soldAt = Date.parse('2026-11-20T01:05:00.000Z') / 1e3;
const soldDate = '2026-11-20T01:05:00.000Z';

// The preimage that the node derives for the nonce of its invoice
const {preimage} = tradeInvoicePreimage({
  nonce,
  key: recordKey,
  service_id: serviceId,
});

// An offer of another issuer, the secret of 7
const otherOffer = createOffer({description: 'trade', issuer_id: asKey(7)});

// The BOLT 12 invoice that the buyer paid, with the secret sealed to the
// preimage, signed by the issuer of the offer, 5 being the trade issuer
const paidInvoice = ({paid, signer, text}) => {
  const request = createSignedInvoiceRequest({
    encoded: createUnsignedInvoiceRequest({
      offer: !signer ? offer : otherOffer.offer,
      mtokens: '1000',
      payer_id: asKey(2),
    })
    .encoded,
    secret: Buffer.alloc(32, 2).toString('hex'),
  });

  const unsigned = createUnsignedInvoice({
    encoded: request.encoded,
    id: sha256(paid || preimage),
    paths: [{
      base_fee_mtokens: '1000',
      cltv_delta: 144,
      fee_rate: 100,
      hops: [{encrypted_data: '00', relay_key: asKey(3)}],
      introduction_node: asKey(4),
      key: asKey(6),
      max_htlc_mtokens: '100000000',
      min_htlc_mtokens: '1000',
    }],
    records: [{
      type: '3000805807',
      value: sealTradeSecret({preimage: paid || preimage, secret: text})
        .encoded,
    }],
  });

  const signature = signSchnorr(
    Buffer.from(unsigned.hash, 'hex'),
    Buffer.alloc(32, signer || 5)
  );

  return createSignedInvoice({
    encoded: unsigned.encoded,
    signature: Buffer.from(signature).toString('hex'),
  })
  .invoice;
};

// The id of a secret, as the memo of an invoice has it
const idOf = text => tradeSecretId({key: recordKey, secret: text}).id;

// The sealed details of a buyer that wrote a note, when there is a note
const sealedFor = note => {
  // Exit early when there are no buyer details
  if (!note) {
    return '';
  }

  const {sealed} = sealBuyerDetails({
    nonce,
    note,
    is_note_delivery: true,
    key: recordKey,
    payer_id: asKey(2),
    service_id: serviceId,
  });

  return `:${sealed}`;
};

// A hold invoice that the node made for a secret of a trade, paid with the
// preimage, or with another preimage when the node did not make it
const invoiceFor = ({note, paid, state, text, trade}) => ({
  state,
  add_index: 1,
  creation_date: madeAt,
  id: sha256(paid || preimage),
  preimage: paid || preimage,
  memo: `trade-secret:${trade || serviceId}:${nonce}:${idOf(text)}` +
    sealedFor(note),
  payment: '02'.repeat(32),
  request: makeInvoice({}).payment_request,
  settle_date: soldAt,
  value_msat: '1000',
});

// A sale as it is given, with overrides
const sale = overrides => ({
  id: sha256(preimage),
  is_invoice_shown: false,
  mtokens: '1000',
  payer_id: undefined,
  payer_note: undefined,
  payer_offer: undefined,
  secret: codeA,
  sold_at: soldDate,
  ...overrides,
});

// Get a sale with a fake LND that has made invoices
const get = async args => {
  const {lnd} = makeTestLnd({invoices: args.invoices || [], lookups: {}});

  return await method({
    lnd,
    invoice: args.invoice,
    preimage: args.preimage || preimage,
    record: args.record || makeRecord(offer, [codeA]),
  });
};

const tests = [
  {
    args: {invoices: [invoiceFor({state: 'SETTLED', text: codeA})]},
    description: 'A sale is found from the preimage that its buyer has',
    expected: sale({}),
  },
  {
    args: {
      invoices: [
        invoiceFor({note: 'me@example.com', state: 'SETTLED', text: codeA}),
      ],
    },
    description: 'A sale is found with the note that its buyer wrote',
    expected: sale({payer_id: asKey(2), payer_note: 'me@example.com'}),
  },
  {
    args: {invoices: [invoiceFor({state: 'SETTLED', text: 'Old code'})]},
    description: 'A sale of a secret that is no longer in the record is found',
    expected: sale({secret: undefined}),
  },
  {
    args: {
      invoice: paidInvoice({text: 'Old code'}),
      invoices: [invoiceFor({state: 'SETTLED', text: 'Old code'})],
    },
    description: 'A secret no longer in the record is opened from the invoice',
    expected: sale({is_invoice_shown: true, secret: 'Old code'}),
  },
  {
    args: {
      invoice: paidInvoice({signer: 7, text: codeA}),
      invoices: [invoiceFor({state: 'SETTLED', text: codeA})],
    },
    description: 'An invoice that is not signed for the trade is not opened',
    error: [400, 'ExpectedInvoiceSignedForTradeOfferToGetTradeSale'],
  },
  {
    args: {
      invoice: paidInvoice({paid: '0c'.repeat(32), text: codeA}),
      invoices: [invoiceFor({state: 'SETTLED', text: codeA})],
    },
    description: 'An invoice paid with another preimage is not opened',
    error: [400, 'ExpectedInvoicePaidWithPreimageToGetTradeSale'],
  },
  {
    args: {invoices: [invoiceFor({state: 'ACCEPTED', text: codeA})]},
    description: 'A payment that is not settled is not a sale',
    error: [404, 'TradeSaleNotFound'],
  },
  {
    args: {
      invoices: [
        invoiceFor({state: 'SETTLED', text: codeA, trade: otherServiceId}),
      ],
    },
    description: 'A sale of another trade is not found',
    error: [404, 'TradeSaleNotFound'],
  },
  {
    args: {
      invoices: [invoiceFor({paid: forged, state: 'SETTLED', text: codeA})],
      preimage: forged,
    },
    description: 'An invoice that the node did not make is not a sale',
    error: [404, 'TradeSaleNotFound'],
  },
  {
    args: {},
    description: 'A preimage that paid no invoice is not found',
    error: [404, 'TradeSaleNotFound'],
  },
  {
    args: {preimage: 'preimage'},
    description: 'A preimage is 32 bytes of hex',
    error: [400, 'ExpectedPaymentPreimageToGetTradeSale'],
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
