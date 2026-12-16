const {createHash} = require('node:crypto');
const {deepStrictEqual} = require('node:assert/strict');
const {test} = require('node:test');

const {makeInvoice} = require('mock-lnd');

const {asKey} = require('./fixtures/serve_trade_offer');
const {makeOffer} = require('./fixtures/serve_trade_offer');
const {makePayerOffer} = require('./fixtures/serve_trade_offer');
const {makeReceived} = require('./fixtures/serve_trade_offer');
const {makeRecord} = require('./fixtures/serve_trade_offer');
const {makeRequest} = require('./fixtures/serve_trade_offer');
const {recordKey} = require('./fixtures/serve_trade_offer');
const sealBuyerDetails = require('./../../trades/seal_buyer_details');
const {secret} = require('./fixtures/serve_trade_offer');
const {serve} = require('./fixtures/serve_trade_offer');
const {serviceId} = require('./fixtures/serve_trade_offer');
const signExpiredRequest =
  require('./../offers/fixtures/sign_expired_request');
const tradeInvoicePreimage = require('./../../trades/trade_invoice_preimage');
const tradeSecretId = require('./../../trades/trade_secret_id');

const asNonce = n => n.toString(16).padStart(32, '0');
const codeA = 'https://t.me/+AAAAAAAAAAAAAAAA';
const codeB = 'https://t.me/+BBBBBBBBBBBBBBBB';
const codeC = 'https://t.me/+CCCCCCCCCCCCCCCC';
const codes = [codeA, codeB, codeC];
const contactSecret = '0c'.repeat(32);
const expired = makeOffer({expires_at: '2025-01-01T00:00:00.000Z'});
const hourMs = 1000 * 60 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1e3);
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const longNote = 'n'.repeat(300);
const nonce = '0a'.repeat(16);
const offer = makeOffer({});
const payerOffer = makePayerOffer({});
const priced = makeOffer({amount: '100', currency: 'USD'});
const sha256 = hex => createHash('sha256').update(hexAsBuffer(hex));

// A request from a payer of a secret number, as received on the offer path
const from = (payer, to, mtokens) => makeReceived(makeRequest({
  mtokens,
  payer,
  to: to || offer,
}));

// A request from a regular BOLT 12 payer that gives a payer offer, to be
// paid the secret back to, and can have a payer note, as received on the
// offer path
const regular = (payer, payerOffer, note) => makeReceived(makeRequest({
  payer,
  is_regular: true,
  payer_note: note,
  payer_offer: payerOffer,
  to: offer,
}));

// Change a request for the offer to be for the offer that expired, like a
// request that was made before the offer expired
const asExpired = encoded => signExpiredRequest({
  encoded,
  secret: Buffer.alloc(32, 2).toString('hex'),
})
.encoded;

// A payment path made by the caller, starting at a peer
const peerPath = {
  base_fee_mtokens: '1',
  cltv_delta: 120,
  fee_rate: 1,
  hops: [{encrypted_data: '00', relay_key: asKey(8)}],
  introduction_node: asKey(7),
  key: asKey(9),
  max_htlc_mtokens: '1000000',
  min_htlc_mtokens: '1',
};

// The requests that the caller is asked to make payment paths for
const pathRequests = [];

// The sales sent to buyers with a deliver function
const deliverCalls = [];

// Deliver a secret by keeping the note and secret it is delivered with
const keepDelivery = ({note, offer, secret}, cbk) => {
  deliverCalls.push({note, offer, secret});

  return cbk();
};

// Deliver a secret by keeping the contact secret and offer of the buyer
const keepContact = ({contact_secret, offer}, cbk) => {
  deliverCalls.push({contact_secret, offer});

  return cbk();
};

// A payer note is a way to deliver the secret when it is a handle
const isHandle = ({note}, cbk) => cbk(null, {is_acceptable: /^@/.test(note)});

// A regular payer that gives only a payer note, as received on the offer path
const noted = (payer, note) => makeReceived(makeRequest({
  payer,
  is_regular: true,
  payer_note: note,
  to: offer,
}));

// Convert cents to a thousand millitokens each
const convert = ({amount}, cbk) => cbk(null, {mtokens: `${amount}000`});

// The preimage of the invoice made before, which the node derives again
const {preimage} = tradeInvoicePreimage({
  nonce,
  key: recordKey,
  service_id: serviceId,
});

// The id of a secret, as the memo of an invoice has it
const idOf = text => tradeSecretId({key: recordKey, secret: text}).id;

// The memo of an invoice for a secret, with the sealed details of the buyer
// when there is a payer offer to pay the secret back to, and a contact secret
// when the buyer gave one
const memoFor = (text, payerOffer, contact, note, at) => {
  const used = at || nonce;

  const memo = `trade-secret:${serviceId}:${used}:${idOf(text || secret)}`;

  // Exit early when there are no buyer details
  if (!payerOffer && !note) {
    return memo;
  }

  const {sealed} = sealBuyerDetails({
    note,
    contact_secret: contact,
    is_note_delivery: !!note,
    key: recordKey,
    nonce: used,
    payer_id: asKey(2),
    payer_offer: payerOffer,
    service_id: serviceId,
  });

  return `${memo}:${sealed}`;
};

// A hold invoice of the trade for a secret, the secret of the record by
// default, that was made before the service started, with a memo that can
// have the payer offer of the buyer and a contact secret,
// or a payer note that the secret is delivered to, and when it settled
const madeBefore = (state, text, payerOffer, settleDate, contact, note) => ({
  state,
  add_index: 1,
  creation_date: Date.parse('2026-11-20T01:00:00.000Z') / 1e3,
  id: sha256(preimage).digest('hex'),
  memo: memoFor(text, payerOffer, contact, note),
  payment: '02'.repeat(32),
  request: makeInvoice({}).payment_request,
  settle_date: settleDate,
  value_msat: '1000',
});

// A hold invoice of another service of the trade with a payment held, for a
// number that gives it a nonce, and so an id, of its own, for the secret of
// the record or another secret
const rivalOf = (number, text) => {
  const rivalNonce = asNonce(number);

  const derived = tradeInvoicePreimage({
    key: recordKey,
    nonce: rivalNonce,
    service_id: serviceId,
  });

  return {
    ...madeBefore('ACCEPTED'),
    id: sha256(derived.preimage).digest('hex'),
    memo: memoFor(text, undefined, undefined, undefined, rivalNonce),
    nonce: rivalNonce,
  };
};

// The first such invoice that fits. Ids are spread evenly, so there is one
// that fits, and trying numbers in order makes a test get the same one
const rivalWhere = fits => {
  for (let number = 1; ; number++) {
    const made = rivalOf(number);

    if (fits(made)) {
      return made;
    }
  }
};

// A payment held by another service of the trade, on an invoice with an id
// that sorts before, or after, the ids of the invoices made so far, and that
// can have the payer offer of a buyer that the secret is sent to
const rival = (isFirst, sendTo) => ids => {
  const made = rivalWhere(n => ids.every(id => (n.id < id) === isFirst));

  const memo = memoFor(secret, sendTo, undefined, undefined, made.nonce);

  return {...made, memo};
};

// A payment held for a buyer that the secret is sent to, and a payment held
// for a buyer that opens the secret itself, on an invoice with a later id
const toSend = madeBefore('ACCEPTED', secret, payerOffer);

const toOpen = rivalWhere(n => n.id > toSend.id);

// What a service does when it starts and gets no messages
const idle = {
  delivered: [],
  delivered_notes: [],
  errors: [],
  idled: 0,
  invoice_errors: [],
  invoices: [],
  is_ended: false,
  secrets: [],
  sent: [],
  settled: [],
  settled_notes: [],
  settled_offers: [],
  sold: 0,
  sold_mtokens: [],
  sold_secrets: [],
  started: 1,
};

// An invoice sent to a buyer
const sent = (id, isRepeat) => ({id, is_repeat: !!isRepeat, mtokens: '1000'});

// The counts at the start of a service with the secret of the record for sale
const fresh = {counts: [{held: 0, left: 1, sold: 0}]};

// A secret that expired before the service started
const lapsed = {expires_at: '2020-01-01T00:00:00.000Z', secret: 'd'};

const tests = [
  {
    args: {offer},
    description: 'The service starts with its offer',
    expected: idle,
  },
  {
    args: {offer, steps: [{received: [from(2), from(3), from(2)]}]},
    description: 'Each buyer is sent an invoice with the sealed secret',
    expected: {
      ...idle,
      invoices: ['OPEN', 'OPEN'],
      secrets: [secret, secret, secret],
      sent: [sent(0), sent(1), sent(0, true)],
    },
  },
  {
    args: {
      offer,
      steps: [
        {received: [from(2), from(3)]},
        {held: [1]},
        {received: [from(4)]},
      ],
    },
    description: 'The first payment held is settled, and the others canceled',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['CANCELED', 'SETTLED'],
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
      settled: [[1, asKey(3)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      cancel_failures: 2,
      steps: [{received: [from(2), from(3)]}, {held: [0]}],
    },
    description: 'A sale settles once the other invoices are canceled',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'CANCELED'],
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      cancel_failures: 3,
      steps: [{received: [from(2), from(3)]}, {held: [0]}],
    },
    description: 'Nothing settles when another invoice cannot be canceled',
    expected: {
      ...idle,
      errors: [[503, 'FailedToCancelTradeInvoice']],
      invoices: ['ACCEPTED', 'OPEN'],
      is_ended: true,
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
    },
  },
  {
    args: {offer, steps: [{received: [from(2), from(3)]}, {held: [0, 1]}]},
    description: 'Payments held at once sell the secret once',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'CANCELED'],
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      steps: [{received: [from(2), from(3)]}, {held: [0], told: [0]}],
    },
    description: 'A sale that is told about again is still settled',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'CANCELED'],
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      get_payment_paths: (args, cbk) => {
        pathRequests.push([args.cltv_delta, args.id.length, args.mtokens]);

        return cbk(null, {paths: [peerPath]});
      },
      steps: [{received: [from(2)]}],
    },
    description: 'A caller can make the payment paths of invoices',
    expected: {
      ...idle,
      invoices: ['OPEN'],
      path_requests: [[80, 64, '1000']],
      secrets: [secret],
      sent: [sent(0)],
    },
  },
  {
    args: {
      offer,
      get_payment_paths: ({}, cbk) => cbk('err'),
      steps: [{received: [from(2)]}],
    },
    description: 'Invoices are not sent without payment paths',
    expected: {
      ...idle,
      errors: [[503, 'FailedToCreateTradeInvoice']],
      invoice_errors: [[undefined, 'FailedToGetPaymentPathsForTrade']],
      invoices: ['CANCELED'],
    },
  },
  {
    args: {
      offer,
      lookup_failures: 2,
      steps: [
        {received: [from(2), from(3)]},
        {dropped: [0, 1], held_quietly: [1]},
      ],
    },
    description: 'A payment held while LND was unreachable is still sold',
    expected: {
      ...idle,
      errors: [
        [503, 'TradeInvoiceSubscriptionFailed'],
        [503, 'TradeInvoiceSubscriptionFailed'],
      ],
      invoices: ['CANCELED', 'SETTLED'],
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
      settled: [[1, asKey(3)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      steps: [{received: [from(2)]}, {dropped: [0]}, {held: [0]}],
    },
    description: 'An invoice is watched again after its stream is lost',
    expected: {
      ...idle,
      errors: [[503, 'TradeInvoiceSubscriptionFailed']],
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      is_missing: true,
      steps: [{received: [from(2)]}, {dropped: [0]}],
    },
    description: 'An invoice that LND no longer has is not looked up again',
    expected: {
      ...idle,
      errors: [[503, 'TradeInvoiceSubscriptionFailed']],
      invoices: ['OPEN'],
      secrets: [secret],
      sent: [sent(0)],
    },
  },
  {
    args: {
      offer,
      record: makeRecord(offer, codes),
      steps: [{received: [from(2), from(3), from(4)]}],
    },
    description: 'Each buyer gets another secret of the trade',
    expected: {
      ...idle,
      invoices: ['OPEN', 'OPEN', 'OPEN'],
      secrets: codes,
      sent: [sent(0), sent(1), sent(2)],
    },
  },
  {
    args: {
      offer,
      record: makeRecord(offer, [codeA, codeB]),
      steps: [{received: [from(2), from(3), from(4)]}],
    },
    description: 'A secret is shared only when every secret has an invoice',
    expected: {
      ...idle,
      invoices: ['OPEN', 'OPEN', 'OPEN'],
      secrets: [codeA, codeB, codeA],
      sent: [sent(0), sent(1), sent(2)],
    },
  },
  {
    args: {
      offer,
      record: makeRecord(offer, [codeA, codeB]),
      steps: [
        {received: [from(2), from(3), from(4)]},
        {held: [2]},
        {received: [from(5)]},
      ],
    },
    description: 'A sale cancels only the other invoices for its secret',
    expected: {
      ...idle,
      invoices: ['CANCELED', 'OPEN', 'SETTLED', 'OPEN'],
      secrets: [codeA, codeB, codeA, codeB],
      sent: [sent(0), sent(1), sent(2), sent(3)],
      settled: [[2, asKey(4)]],
      sold_mtokens: ['1000'],
      sold_secrets: [codeA],
    },
  },
  {
    args: {
      offer,
      record: makeRecord(offer, [codeA, codeB]),
      steps: [
        {received: [from(2), from(3)]},
        {held: [0]},
        {held: [1]},
        {received: [from(4)]},
      ],
    },
    description: 'A trade is sold out once each of its secrets is sold',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['SETTLED', 'SETTLED'],
      secrets: [codeA, codeB],
      sent: [sent(0), sent(1)],
      settled: [[0, asKey(2)], [1, asKey(3)]],
      sold: 1,
      sold_mtokens: ['1000', '1000'],
      sold_secrets: [codeA, codeB],
    },
  },
  {
    args: {
      invoices: [madeBefore('SETTLED', codeA)],
      offer,
      record: makeRecord(offer, [codeA, codeB]),
      steps: [{received: [from(2), from(3)]}],
    },
    description: 'A secret that was sold before is not sold again',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'OPEN', 'OPEN'],
      secrets: [codeB, codeB],
      sent: [sent(1), sent(2)],
    },
  },
  {
    args: {
      invoices: [madeBefore('OPEN', 'Revoked code')],
      offer,
      record: makeRecord(offer, [codeA]),
    },
    description: 'An invoice for a secret not in the record is canceled',
    expected: {...idle, invoices: ['CANCELED']},
  },
  {
    args: {
      offer,
      secrets: [{expires_in_ms: hourMs / 6, secret: codeA}, codeB],
      steps: [{received: [from(2)]}],
    },
    description: 'A secret that expires before an invoice would is not in it',
    expected: {
      ...idle,
      invoices: ['OPEN'],
      secrets: [codeB],
      sent: [sent(0)],
    },
  },
  {
    args: {
      offer,
      secrets: [{expires_in_ms: hourMs / 6, secret: codeA}],
      steps: [{received: [from(2)]}],
    },
    description: 'Nothing is sold when the secrets left expire too soon',
    expected: {
      ...idle,
      idled: 1,
      invoice_errors: [[undefined, 'TradeSold']],
      started: 0,
    },
  },
  {
    args: {
      invoices: [madeBefore('ACCEPTED', codeA)],
      offer,
      secrets: [{expires_in_ms: -hourMs, secret: codeA}, codeB],
    },
    description: 'A payment held for a secret that expired is canceled',
    expected: {...idle, invoices: ['CANCELED']},
  },
  {
    args: {
      invoices: [madeBefore('SETTLED', codeA)],
      offer,
      secrets: [codeA, {expires_in_ms: -hourMs, secret: codeB}],
    },
    description: 'A trade that was sold or expired before is sold out',
    expected: {
      ...idle,
      invoices: ['SETTLED'],
      sold: 1,
      started: 0,
    },
  },
  {
    args: {
      offer,
      secrets: [
        {expires_in_ms: hourMs * 2, secret: codeA},
        {expires_in_ms: 1500, secret: codeB},
      ],
      steps: [{received: [from(2)]}, {held: [0]}, {wait_ms: 2500}],
    },
    description: 'A trade is sold out once each secret is sold or expired',
    expected: {
      ...idle,
      invoices: ['SETTLED'],
      secrets: [codeA],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [codeA],
    },
  },
  {
    args: {
      offer,
      cancel_failures: 1,
      invoices: [
        madeBefore('SETTLED', secret, undefined, nowSeconds()),
        {...toOpen},
      ],
      is_stopping_when_sold: true,
    },
    description: 'A payment is canceled before a sold out trade is told of',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'CANCELED'],
      sold: 1,
      started: 0,
    },
  },
  {
    args: {invoices: [madeBefore('SETTLED')], offer},
    description: 'A trade that was sold before is sold out',
    expected: {
      ...idle,
      invoices: ['SETTLED'],
      sold: 1,
      started: 0,
    },
  },
  {
    args: {
      offer,
      invoices: [{...madeBefore('SETTLED'), id: '0f'.repeat(32)}],
      steps: [{received: [from(2)]}],
    },
    description: 'An invoice that the node did not make sells no secret',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'OPEN'],
      secrets: [secret],
      sent: [sent(1)],
    },
  },
  {
    args: {
      offer,
      invoices: [madeBefore('SETTLED')],
      steps: [{received: [from(2)]}],
    },
    description: 'A sold out trade still answers requests that it is sold',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['SETTLED'],
      sold: 1,
      started: 0,
    },
  },
  {
    args: {invoices: [madeBefore('ACCEPTED')], offer},
    description: 'A payment held while the service was stopped is settled',
    expected: {
      ...idle,
      invoices: ['SETTLED'],
      settled: [[0, undefined]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
      started: 0,
    },
  },
  {
    args: {
      convert_fiat: convert,
      offer: priced,
      steps: [{
        received: [from(2, priced, null), from(3, priced, '99999')],
      }],
    },
    description: 'A trade in a currency is paid at least its converted price',
    expected: {
      ...idle,
      invoice_errors: [['82', 'ExpectedInvoiceRequestAmountForTradePrice']],
      invoices: ['OPEN'],
      secrets: [secret],
      sent: [{id: 0, is_repeat: false, mtokens: '100000'}],
    },
  },
  {
    args: {offer: priced},
    description: 'A trade in a currency needs a conversion',
    expected: {
      ...idle,
      errors: [[400, 'ExpectedConvertFiatFunctionToServiceCurrencyTrade']],
      is_ended: true,
      started: 0,
    },
  },
  {
    args: {
      offer: expired,
      steps: [{
        received: [
          makeReceived(asExpired(makeRequest({
            to: makeOffer({expires_at: '2100-01-01T00:00:00.000Z'}),
          }))),
        ],
      }],
    },
    description: 'A request for an offer that expired is not answered',
    expected: idle,
  },
  {
    args: {
      offer,
      steps: [{
        received: [makeReceived(makeRequest({is_regular: true, to: offer}))],
      }],
    },
    description: 'A payer that cannot open the secret is not sent an invoice',
    expected: {
      ...idle,
      invoice_errors: [['2000805809', 'TradeSecretPayerRequired']],
    },
  },
  {
    args: {offer, steps: [{received: [from(2, makeOffer({mtokens: '5'}))]}]},
    description: 'A request for another offer is sent an error',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'UnknownOfferForInvoiceRequest']],
    },
  },
  {
    args: {offer, record: makeRecord(makeOffer({type: '1'}))},
    description: 'A record of an offer that is not a trade is not serviced',
    expected: {
      ...idle,
      errors: [[400, 'ExpectedTradeOfferInTradeRecord']],
      is_ended: true,
      started: 0,
    },
  },
  {
    args: {offer, steps: [{received: [regular(2, payerOffer)]}]},
    description: 'A payer offer is not used without a deliver function',
    expected: {
      ...idle,
      invoice_errors: [['2000805809', 'TradeSecretPayerRequired']],
    },
  },
  {
    args: {
      offer,
      deliver: ({}, cbk) => cbk([503, 'FailedToReachBuyer']),
      steps: [{received: [regular(2, payerOffer)]}, {held: [0]}],
    },
    description: 'A secret that cannot be delivered is still sold',
    expected: {
      ...idle,
      errors: [[503, 'FailedToDeliverTradeSecret']],
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      settled_offers: [payerOffer],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      deliver: ({id, note, offer, secret}, cbk) => {
        deliverCalls.push({note, offer, secret, is_id: id.length === 64});

        return cbk();
      },
      offer,
      steps: [{received: [regular(2, payerOffer)]}, {held: [0]}],
    },
    description: 'A secret is sent with the deliver function when given',
    expected: {
      ...idle,
      deliver_calls: [
        {is_id: true, note: undefined, offer: payerOffer, secret},
      ],
      delivered: [[0, payerOffer]],
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      settled_offers: [payerOffer],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      steps: [{
        received: [
          regular(2, makePayerOffer({mtokens: '1000'})),
          regular(3, makePayerOffer({networks: ['bitcoin']})),
          regular(4, makePayerOffer({expires_at: '2025-01-01T00:00:00Z'})),
        ],
      }],
    },
    description: 'A payer offer that cannot be paid is not used',
    expected: {
      ...idle,
      invoice_errors: [
        ['2000805809', 'TradeSecretPayerRequired'],
        ['2000805809', 'TradeSecretPayerRequired'],
        ['2000805809', 'TradeSecretPayerRequired'],
      ],
    },
  },
  {
    args: {
      offer,
      steps: [{
        received: [makeReceived(makeRequest({
          payer_offer: payerOffer,
          to: offer,
        }))],
      },
      {held: [0]}],
    },
    description: 'A payer that can open the secret is not sent it',
    expected: {
      ...idle,
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      deliver: ({note}, cbk) => {
        deliverCalls.push({note});

        return cbk();
      },
      offer,
      steps: [{received: [regular(2, payerOffer, '@alex')]}, {held: [0]}],
    },
    description: 'A payer note is given to the deliver function',
    expected: {
      ...idle,
      deliver_calls: [{note: '@alex'}],
      delivered: [[0, payerOffer]],
      delivered_notes: ['@alex'],
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      settled_notes: ['@alex'],
      settled_offers: [payerOffer],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      deliver: keepContact,
      steps: [{
        received: [makeReceived(makeRequest({
          contact_secret: contactSecret,
          is_regular: true,
          payer_offer: payerOffer,
          to: offer,
        }))],
      },
      {held: [0]}],
    },
    description: 'A contact secret is given to the deliver function',
    expected: {
      ...idle,
      deliver_calls: [{contact_secret: contactSecret, offer: payerOffer}],
      delivered: [[0, payerOffer]],
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      settled_offers: [payerOffer],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      is_note_acceptable: isHandle,
      steps: [{received: [noted(2, '@alex')]}, {held: [0]}],
    },
    description: 'A secret is delivered to a payer note that the seller accepts',
    expected: {
      ...idle,
      deliver_calls: [{note: '@alex', offer: undefined, secret}],
      delivered: [[0, undefined]],
      delivered_notes: ['@alex'],
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      settled_notes: ['@alex'],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      is_note_acceptable: isHandle,
      note_hint: 'Put your @handle in the payer note',
      steps: [{received: [noted(2, 'thanks!'), noted(3)]}],
    },
    description: 'A payer note that cannot be delivered to is told what to give',
    expected: {
      ...idle,
      invoice_errors: [
        ['89', 'Put your @handle in the payer note'],
        ['89', 'Put your @handle in the payer note'],
      ],
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      is_note_acceptable: ({}, cbk) => cbk('err'),
      steps: [{received: [noted(2, '@alex')]}],
    },
    description: 'A failure to tell if a note is acceptable sends no invoice',
    expected: {
      ...idle,
      errors: [[503, 'UnexpectedErrorInIsNoteAcceptable']],
      invoice_errors: [[undefined, 'FailedToCreateInvoice']],
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      invoices: [
        madeBefore('ACCEPTED', secret, undefined, null, undefined, '@alex'),
      ],
      is_note_acceptable: isHandle,
    },
    description: 'A secret for a payer note is delivered after a restart',
    expected: {
      ...idle,
      deliver_calls: [{note: '@alex', offer: undefined, secret}],
      delivered: [[0, undefined]],
      delivered_notes: ['@alex'],
      invoices: ['SETTLED'],
      settled: [[0, asKey(2)]],
      settled_notes: ['@alex'],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
      started: 0,
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      is_note_acceptable: isHandle,
      note_hint: 'Put your @handle in the payer note',
      steps: [{
        received: [makeReceived(makeRequest({
          payer_note: 'thanks!',
          to: offer,
        }))],
      }],
    },
    description: 'A payer that can open the secret is not asked about its note',
    expected: {...idle, invoices: ['OPEN'], secrets: [secret], sent: [sent(0)]},
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      steps: [{received: [regular(2, payerOffer, longNote)]}],
    },
    description: 'A payer note too long to keep is refused, suggesting less',
    expected: {...idle, invoice_errors: [['89', 'PayerNoteTooLong']]},
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      invoices: [madeBefore('ACCEPTED', secret, payerOffer)],
    },
    description: 'A payment held for a payer offer is sold after a restart',
    expected: {
      ...idle,
      deliver_calls: [{note: undefined, offer: payerOffer, secret}],
      delivered: [[0, payerOffer]],
      invoices: ['SETTLED'],
      settled: [[0, asKey(2)]],
      settled_offers: [payerOffer],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
      started: 0,
    },
  },
  {
    args: {
      offer,
      invoices: [madeBefore('ACCEPTED', secret, payerOffer)],
      steps: [{received: [from(3)]}],
    },
    description: 'A payment for a secret to send is not sold without a way',
    expected: {
      ...idle,
      invoices: ['CANCELED', 'OPEN'],
      secrets: [secret],
      sent: [sent(1)],
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      invoices: [madeBefore('SETTLED', secret, payerOffer, nowSeconds())],
    },
    description: 'A secret sold in the last day is delivered after a restart',
    expected: {
      ...idle,
      deliver_calls: [{note: undefined, offer: payerOffer, secret}],
      delivered: [[0, payerOffer]],
      invoices: ['SETTLED'],
      sold: 1,
      started: 0,
    },
  },
  {
    args: {
      offer,
      deliver: keepContact,
      invoices: [
        madeBefore('ACCEPTED', secret, payerOffer, null, contactSecret),
      ],
    },
    description: 'A contact secret is kept for after a restart',
    expected: {
      ...idle,
      deliver_calls: [{contact_secret: contactSecret, offer: payerOffer}],
      delivered: [[0, payerOffer]],
      invoices: ['SETTLED'],
      settled: [[0, asKey(2)]],
      settled_offers: [payerOffer],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
      started: 0,
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      invoices: [madeBefore('SETTLED', secret, payerOffer, 1700000000)],
    },
    description: 'A secret sold before the last day is not delivered again',
    expected: {
      ...idle,
      invoices: ['SETTLED'],
      sold: 1,
      started: 0,
    },
  },
  {
    args: {
      offer,
      record: makeRecord(offer, [codeA, codeB], 1),
      steps: [{received: [from(2), from(3)]}],
    },
    description: 'Unpaid invoices are limited',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'TooManyUnpaidInvoices']],
      invoices: ['OPEN'],
      secrets: [codeA],
      sent: [sent(0)],
    },
  },
  {
    args: {
      offer,
      record: makeRecord(offer, [codeA, codeB], 1),
      steps: [{received: [from(2)]}, {held: [0]}, {received: [from(3)]}],
    },
    description: 'An invoice that was paid no longer counts as unpaid',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'OPEN'],
      secrets: [codeA, codeB],
      sent: [sent(0), sent(1)],
      settled: [[0, asKey(2)]],
      sold_mtokens: ['1000'],
      sold_secrets: [codeA],
    },
  },
  {
    args: {
      offer,
      record: makeRecord(offer, [codeA, codeB]),
      steps: [
        {received: [from(2), from(3), from(4)]},
        {held: [2]},
        {received: [from(2)]},
      ],
    },
    description: 'A request sent again after its secret sold gets another',
    expected: {
      ...idle,
      invoices: ['CANCELED', 'OPEN', 'SETTLED', 'OPEN'],
      secrets: [codeA, codeB, codeA, codeB],
      sent: [sent(0), sent(1), sent(2), sent(3)],
      settled: [[2, asKey(4)]],
      sold_mtokens: ['1000'],
      sold_secrets: [codeA],
    },
  },
  {
    args: {
      offer,
      steps: [
        {received: [from(2)]},
        {made: [madeBefore('SETTLED', secret, undefined, nowSeconds())]},
        {held: [0]},
        {received: [from(3)]},
      ],
    },
    description: 'A secret that another service sold is not sold again',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['CANCELED', 'SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      sold: 1,
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      steps: [
        {received: [from(2)]},
        {
          made: [
            madeBefore('SETTLED', secret, undefined, nowSeconds()),
            rival(true, payerOffer),
          ],
        },
        {held: [0]},
      ],
    },
    description: 'A payment held after a sale is not sent the secret',
    expected: {
      ...idle,
      invoices: ['CANCELED', 'SETTLED', 'CANCELED'],
      secrets: [secret],
      sent: [sent(0)],
      sold: 1,
    },
  },
  {
    args: {
      offer,
      steps: [
        {received: [from(2)]},
        {made: [rival(false)]},
        {held: [0]},
      ],
    },
    description: 'A payment held by another service is canceled before a sale',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'CANCELED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      steps: [
        {received: [from(2)]},
        {made: [rival(true)]},
        {held: [0]},
        {received: [from(3)]},
      ],
    },
    description: 'Of two payments held at once, the first by id is settled',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['CANCELED', 'SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[1, undefined]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      deliver: keepDelivery,
      steps: [
        {received: [from(2)]},
        {made: [rival(true, payerOffer)]},
        {held: [0]},
      ],
    },
    description: 'A secret is sent for a payment of another service',
    expected: {
      ...idle,
      deliver_calls: [{note: undefined, offer: payerOffer, secret}],
      delivered: [[1, payerOffer]],
      invoices: ['CANCELED', 'SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[1, asKey(2)]],
      settled_offers: [payerOffer],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      cancel_delay_ms: 75,
      steps: [
        {received: [from(2)]},
        {made: [rival(true, payerOffer)]},
        {held: [0]},
      ],
    },
    description: 'A payment whose secret cannot be sent is not settled',
    expected: {
      ...idle,
      invoices: ['SETTLED', 'CANCELED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {
      offer,
      cancel_delay_ms: 75,
      invoices: [{...toSend}, {...toOpen}],
    },
    description: 'A payment being canceled at the start is not settled',
    expected: {
      ...idle,
      idled: 1,
      invoices: ['CANCELED', 'SETTLED'],
      settled: [[1, undefined]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
      started: 0,
    },
  },
  {
    args: {
      offer,
      canceled_first: {},
      steps: [{received: [from(2)]}, {held: [0]}, {received: [from(3)]}],
    },
    description: 'A payment that another service canceled is not a sale',
    expected: {
      ...idle,
      errors: [[503, 'TradePaymentCanceledByAnotherService']],
      invoices: ['CANCELED', 'OPEN'],
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
    },
  },
  {
    args: {
      offer,
      canceled_first: {
        sold: [madeBefore('SETTLED', secret, undefined, nowSeconds())],
      },
      steps: [{received: [from(2)]}, {held: [0]}, {received: [from(3)]}],
    },
    description: 'A canceled payment is not sold when the secret sold',
    expected: {
      ...idle,
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['CANCELED', 'SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      sold: 1,
    },
  },
  {
    args: {
      offer,
      is_settled_first: true,
      steps: [{received: [from(2)]}, {held: [0]}],
    },
    description: 'A payment that another service settled first is a sale',
    expected: {
      ...idle,
      invoices: ['SETTLED'],
      secrets: [secret],
      sent: [sent(0)],
      settled: [[0, asKey(2)]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
    },
  },
  {
    args: {offer, received_early: [from(2), from(3), from(4)]},
    description: 'Few requests wait for the record to be checked',
    expected: {
      ...idle,
      invoices: ['OPEN', 'OPEN'],
      secrets: [secret, secret],
      sent: [sent(0), sent(1)],
    },
  },
  {
    args: {offer, is_counting: true},
    description: 'What is left to sell is given when the service starts',
    expected: {...idle, ...fresh, lookups: {early: 0, listed: 1}},
  },
  {
    args: {
      offer,
      invoices: [
        madeBefore('SETTLED', 'a', undefined, 1700000000),
        rivalOf(2, 'b'),
      ],
      is_counting: true,
      lookup_delay_ms: 10,
      secrets: ['a', 'b', 'c', lapsed],
    },
    description: 'Secrets sold, held and left are counted after the lookup',
    expected: {
      ...idle,
      counts: [{held: 1, left: 1, sold: 1}],
      invoices: ['SETTLED', 'SETTLED'],
      lookups: {early: 0, listed: 2},
      settled: [[1, undefined]],
      sold_mtokens: ['1000'],
      sold_secrets: ['b'],
    },
  },
  {
    args: {
      offer,
      is_counting: true,
      is_new: true,
      steps: [{received: [from(2)]}],
    },
    description: 'A new trade starts selling without looking up invoices',
    expected: {
      ...idle,
      ...fresh,
      invoices: ['OPEN'],
      lookups: {early: 1, listed: 0},
      secrets: [secret],
      sent: [sent(0)],
    },
  },
  {
    args: {
      offer,
      is_counting: true,
      lookup_delay_ms: 50,
      received_early: [from(2)],
    },
    description: 'A request that waits for a slow lookup is answered after it',
    expected: {
      ...idle,
      ...fresh,
      invoices: ['OPEN'],
      lookups: {early: 0, listed: 1},
      secrets: [secret],
      sent: [sent(0)],
    },
  },
  {
    args: {
      offer,
      invoices: [madeBefore('SETTLED', secret, undefined, 1700000000)],
      is_counting: true,
      lookup_delay_ms: 50,
      received_early: [from(2)],
    },
    description: 'A secret sold before is not sold while the lookup is slow',
    expected: {
      ...idle,
      counts: [],
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['SETTLED'],
      lookups: {early: 0, listed: 1},
      sold: 1,
      started: 0,
    },
  },
  {
    args: {
      offer,
      invoices: [madeBefore('ACCEPTED')],
      is_counting: true,
      lookup_delay_ms: 50,
      received_early: [from(3)],
    },
    description: 'A payment held before is sold only after a slow lookup',
    expected: {
      ...idle,
      counts: [{held: 1, left: 0, sold: 0}],
      idled: 1,
      invoice_errors: [[undefined, 'TradeSold']],
      invoices: ['SETTLED'],
      lookups: {early: 0, listed: 2},
      settled: [[0, undefined]],
      sold: 1,
      sold_mtokens: ['1000'],
      sold_secrets: [secret],
      started: 0,
    },
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, async () => {
    deliverCalls.splice(0);
    pathRequests.splice(0);

    const served = await serve(args);

    // The requests for payment paths are checked when there are any
    const withPaths = !pathRequests.length ? served : {
      ...served,
      path_requests: pathRequests,
    };

    // The sales sent with a deliver function are checked when there are any
    const got = !deliverCalls.length ? withPaths : {
      ...withPaths,
      deliver_calls: deliverCalls,
    };

    deepStrictEqual(got, expected, 'Got expected result');
  });
});
