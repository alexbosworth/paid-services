const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const {asKey} = require('./fixtures/make_trade_invoice');
const {id} = require('./fixtures/make_trade_invoice');
const {makeInvoice} = require('./fixtures/make_trade_invoice');
const offers = require('./../../offers');
const {preimage} = require('./fixtures/make_trade_invoice');
const sealTradeSecret = require('./../../trades/seal_trade_secret');

const secret = 'The cake is in the oven';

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
// requests, and whether the requests were sent in large onion messages, and
// the confirmations that payments were made with
const confirms = [];
const getErrors = [];
const getInvoices = [];
const largeRequests = [];
const payErrors = [];
const payments = [];
const requestRecords = [];
const resends = [];
const savedInvoices = [];

mock.method(offers, 'getOfferInvoice', (args, cbk) => {
  largeRequests.push(args.is_large);
  requestRecords.push(args.records);

  // The seller is slow, so the request is sent again when the buyer can be
  // told of it
  if (!!args.resending) {
    args.resending({attempt: 2, tries: args.tries});
  }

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
  confirms.push(args.confirm);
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
  confirms.splice(0);
  getErrors.splice(0, getErrors.length, ...(get_errors || []));
  getInvoices.splice(0, getInvoices.length, invoice, invoice, invoice);
  largeRequests.splice(0);
  payErrors.splice(0, payErrors.length, ...(pay_errors || []));
  payments.splice(0);
  requestRecords.splice(0);
  resends.splice(0);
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

// Confirm a payment
const confirm = ({}, cbk) => cbk(null, {is_confirmed: true});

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
      resending: n => resends.push(n),
      tries: 3,
    },
    description: 'The buyer is told when a slow seller is asked again',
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
    resent: [{attempt: 2, tries: 3}],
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
      lnd: {},
      max_fee_mtokens: '10',
      offer: 'lno1',
      resending: 'told',
    },
    description: 'Resending is told to a function',
    error: [400, 'ExpectedResendingFunctionToBuyTradeSecret'],
  },
  {
    args: {lnd: {}, max_fee_mtokens: '10', offer: 'lno1', tries: 1.5},
    description: 'Tries are a whole number',
    error: [400, 'ExpectedPositiveTriesToBuyTradeSecret'],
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
  {
    args: {confirm: 'confirm', lnd: {}, offer: 'lno1'},
    description: 'Confirming a payment is a function',
    error: [400, 'ExpectedConfirmFunctionToBuyTradeSecret'],
  },
  {
    args: {confirm, lnd: {}, max_fee_mtokens: 'x', offer: 'lno1'},
    description: 'A fee limit given with a confirmation is millitokens',
    error: [400, 'ExpectedMaxFeeMillitokensToBuyTradeSecret'],
  },
  {
    args: {confirm, invoice: sealed, lnd: {}, offer: 'lno1'},
    confirmed: [confirm],
    description: 'A payment can be confirmed in place of a fee limit',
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
];

tests.forEach(({
  args,
  confirmed,
  description,
  error,
  expected,
  paid,
  resent,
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

    // The confirmation that the payment was made with is checked when given
    if (!!confirmed) {
      deepStrictEqual(confirms, confirmed, 'Got expected confirmations');
    }

    // The invoices that were saved are checked when they are given
    if (!!saved) {
      deepStrictEqual(savedInvoices, saved, 'Got expected saved invoices');
    }

    // The times the seller was asked again are checked when they are given
    if (!!resent) {
      deepStrictEqual(resends, resent, 'Got expected resends');
    }
  });
});
