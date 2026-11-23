const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const {createOffer} = require('invoices');
const {createSignedInvoice} = require('invoices');
const {createSignedInvoiceRequest} = require('invoices');
const {createUnsignedInvoice} = require('invoices');
const {createUnsignedInvoiceRequest} = require('invoices');
const {pointFromScalar} = require('tiny-secp256k1');
const {signSchnorr} = require('tiny-secp256k1');

const offers = require('./../../offers');
const sealTradeSecret = require('./../../trades/seal_trade_secret');

const id = '49cc2209d036c94d6e522c73af1fb6332a22a86b8a7722613864f5616bcaa9e4';
const preimage = '0e'.repeat(32);
const secret = 'The cake is in the oven';

// Get the public key of a secret of 32 bytes of a number
const asKey = n => {
  return Buffer.from(pointFromScalar(Buffer.alloc(32, n))).toString('hex');
};

// Make a signed invoice for the payment hash, with records
const makeInvoice = records => {
  const {offer} = createOffer({description: 'trade', issuer_id: asKey(1)});

  const request = createSignedInvoiceRequest({
    encoded: createUnsignedInvoiceRequest({
      offer,
      mtokens: '1000',
      payer_id: asKey(2),
    })
    .encoded,
    secret: Buffer.alloc(32, 2).toString('hex'),
  });

  const unsigned = createUnsignedInvoice({
    id,
    records,
    encoded: request.encoded,
    paths: [{
      base_fee_mtokens: '1000',
      cltv_delta: 144,
      fee_rate: 100,
      hops: [{encrypted_data: '00', relay_key: asKey(3)}],
      introduction_node: asKey(4),
      key: asKey(5),
      max_htlc_mtokens: '100000000',
      min_htlc_mtokens: '1000',
    }],
  });

  const signature = signSchnorr(
    Buffer.from(unsigned.hash, 'hex'),
    Buffer.alloc(32, 1)
  );

  return createSignedInvoice({
    encoded: unsigned.encoded,
    signature: Buffer.from(signature).toString('hex'),
  })
  .invoice;
};

// An invoice with the secret sealed to the preimage
const sealed = makeInvoice([{
  type: '3000805807',
  value: sealTradeSecret({preimage, secret}).encoded,
}]);

// An invoice with the secret sealed to another preimage
const unopened = makeInvoice([{
  type: '3000805807',
  value: sealTradeSecret({secret, preimage: '0f'.repeat(32)}).encoded,
}]);

// An invoice without a secret
const unsealed = makeInvoice([]);

// The invoices that the seller sends, or errors for them, the payments that
// are made, or errors for them, the invoices that are saved, with whether
// they were paid when they were saved, and the records added to invoice
// requests, and whether the requests were sent in large onion messages
const getErrors = [];
const getInvoices = [];
const largeRequests = [];
const payErrors = [];
const payments = [];
const requestRecords = [];
const savedInvoices = [];

mock.method(offers, 'getOfferInvoice', (args, cbk) => {
  largeRequests.push(args.is_large);
  requestRecords.push(args.records);

  const err = getErrors.shift();

  // The seller can answer with an error, like when its secret was taken
  if (!!err) {
    return cbk(err);
  }

  return cbk(null, {
    id,
    invoice: getInvoices.shift(),
    payer_id: asKey(2),
    payer_key_index: 1,
  });
});

// Save an invoice, noting whether it was paid already
const saveInvoice = (args, cbk) => {
  savedInvoices.push({
    id: args.id,
    invoice: args.invoice,
    is_paid: !!payments.length,
  });

  return cbk();
};

mock.method(offers, 'payOfferInvoice', (args, cbk) => {
  payments.push(args.invoice);

  const err = payErrors.shift();

  // A payment can fail, like when another buyer bought the secret first
  if (!!err) {
    return cbk(err);
  }

  return cbk(null, {id, fee_mtokens: '1', mtokens: '1000', secret: preimage});
});

const method = require('./../../trades/buy_trade_secret');

// Buy a secret from the seller that sends an invoice, and see what was paid
const buy = async ({invoice, get_errors, pay_errors, ...args}) => {
  getErrors.splice(0, getErrors.length, ...(get_errors || []));
  getInvoices.splice(0, getInvoices.length, invoice, invoice, invoice);
  largeRequests.splice(0);
  payErrors.splice(0, payErrors.length, ...(pay_errors || []));
  payments.splice(0);
  requestRecords.splice(0);
  savedInvoices.splice(0);

  const bought = await method(args);

  const [isLarge] = largeRequests;
  const [records] = requestRecords;

  return {
    ...bought,
    records,
    is_large: isLarge,
    is_paid: payments.includes(invoice),
    tries: requestRecords.length,
  };
};

// The request record that says that the buyer can open the secret
const tradeRecord = {type: '2000805809', value: ''};

// A payment that LND could not be reached for, which can still succeed
const dropped = [503, 'UnexpectedErrorWhenPayingViaRoute', {
  failures: [[503, 'UnexpectedErrorWhenPayingViaRoute', {err: {}}]],
}];

// A payment that failed, like when another buyer bought the secret first
const lost = [404, 'UnknownPaymentHash', {
  failures: [[404, 'UnknownPaymentHash', {index: 1}]],
}];

// A seller that did not reply on any path of its offer
const silent = [503, 'FailedToGetInvoiceForOffer', {
  failures: [[503, 'FailedToGetReplyToInvoiceRequest']],
}];

// A seller that is sold out, or whose secret was taken while it invoiced
const sold = [503, 'OfferInvoiceRequestFailed', {message: 'TradeSold'}];
const taken = [503, 'OfferInvoiceRequestFailed', {
  message: 'TradeSecretUnavailable',
}];

// A payment that ended with no known result
const unknown = [503, 'FailedToReceiveDiscreteFailureOrSuccess'];

const tests = [
  {
    args: {
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
    },
    description: 'A secret is bought by a buyer that says it can open it',
    expected: {
      id,
      preimage,
      secret,
      fee_mtokens: '1',
      invoice: sealed,
      is_paid: true,
      mtokens: '1000',
      payer_id: asKey(2),
      payer_key_index: 1,
      is_large: true,
      records: [tradeRecord],
      tries: 1,
    },
  },
  {
    args: {
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      save_invoice: saveInvoice,
    },
    description: 'The invoice is given to the caller to save before paying',
    expected: {
      id,
      preimage,
      secret,
      fee_mtokens: '1',
      invoice: sealed,
      is_paid: true,
      mtokens: '1000',
      payer_id: asKey(2),
      payer_key_index: 1,
      is_large: true,
      records: [tradeRecord],
      tries: 1,
    },
    saved: [{id, invoice: sealed, is_paid: false}],
  },
  {
    args: {
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      save_invoice: ({}, cbk) => cbk('err'),
    },
    description: 'An invoice that cannot be saved is not paid',
    error: [503, 'FailedToSaveInvoiceToBuyTradeSecret', {err: 'err'}],
  },
  {
    args: {
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      save_invoice: 'save',
    },
    description: 'Saving an invoice is a function',
    error: [400, 'ExpectedSaveInvoiceFunctionToBuyTradeSecret'],
  },
  {
    args: {
      invoice: unsealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
    },
    description: 'An invoice without a secret is not paid',
    error: [503, 'ExpectedTradeSecretInInvoice'],
  },
  {
    args: {
      invoice: unopened,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
    },
    description: 'A paid secret that cannot be opened has proof of payment',
    error: [503, 'FailedToOpenPaidTradeSecret', {
      id,
      preimage,
      err: new Error('ExpectedTradeSecretSealedToPaymentPreimage'),
      invoice: unopened,
    }],
    paid: [unopened],
  },
  {
    args: {
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      pay_errors: [lost],
    },
    description: 'A buyer that lost the secret to another buyer tries again',
    expected: {
      id,
      preimage,
      secret,
      fee_mtokens: '1',
      invoice: sealed,
      is_paid: true,
      mtokens: '1000',
      payer_id: asKey(2),
      payer_key_index: 1,
      is_large: true,
      records: [tradeRecord],
      tries: 2,
    },
  },
  {
    args: {
      get_errors: [taken],
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
    },
    description: 'A secret taken while it was invoiced is asked for again',
    expected: {
      id,
      preimage,
      secret,
      fee_mtokens: '1',
      invoice: sealed,
      is_paid: true,
      mtokens: '1000',
      payer_id: asKey(2),
      payer_key_index: 1,
      is_large: true,
      records: [tradeRecord],
      tries: 2,
    },
  },
  {
    args: {
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      pay_errors: [lost, lost, lost],
    },
    description: 'A buyer stops trying after losing 3 times',
    error: lost,
    paid: [sealed, sealed, sealed],
  },
  {
    args: {
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      pay_errors: [unknown],
    },
    description: 'A payment that may still be in flight is not tried again',
    error: unknown,
    paid: [sealed],
  },
  {
    args: {
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      pay_errors: [dropped],
    },
    description: 'A payment that LND failed to report is not tried again',
    error: dropped,
    paid: [sealed],
  },
  {
    args: {
      get_errors: [silent],
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
    },
    description: 'A seller that did not reply is not asked again',
    error: silent,
    tries: 1,
  },
  {
    args: {
      get_errors: [sold],
      invoice: sealed,
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
    },
    description: 'A trade that is sold is not asked again',
    error: sold,
  },
  {
    args: {lnd: {}, offer: 'lno1'},
    description: 'A fee limit is expected',
    error: [400, 'ExpectedMaxFeeMillitokensToBuyTradeSecret'],
  },
];

tests.forEach(({
  args,
  description,
  error,
  expected,
  paid,
  saved,
  tries,
}) => {
  test(description, async () => {
    if (!!error) {
      await rejects(buy(args), error, 'Got error');

      // The invoices asked for are counted when a count is given
      if (!!tries) {
        deepStrictEqual(requestRecords.length, tries, 'Got expected tries');
      }

      return deepStrictEqual(payments, paid || [], 'Got expected payments');
    }

    deepStrictEqual(await buy(args), expected, 'Got expected result');

    // The invoices that were saved are checked when they are given
    if (!!saved) {
      deepStrictEqual(savedInvoices, saved, 'Got expected saved invoices');
    }
  });
});
