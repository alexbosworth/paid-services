const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');

const {id} = require('./fixtures/make_trade_invoice');
const {makeInvoice} = require('./fixtures/make_trade_invoice');
const {preimage} = require('./fixtures/make_trade_invoice');
const sealTradeSecret = require('./../../trades/seal_trade_secret');

const secret = 'The cake is in the oven';

// The payments of the node, by payment hash
const payments = {};

mock.method(lnService, 'getPayment', (args, cbk) => {
  // Exit early when the node did not make the payment
  if (!payments[args.id]) {
    return cbk([404, 'SentPaymentNotFound']);
  }

  // Exit early when the payment cannot be looked up
  if (!!payments[args.id].err) {
    return cbk(payments[args.id].err);
  }

  return cbk(null, payments[args.id]);
});

const method = require('./../../trades/recover_trade_secret');

// An invoice with the secret sealed to the preimage
const sealed = makeInvoice([{
  type: '3000805807',
  value: sealTradeSecret({preimage, secret}).encoded,
}]);

// Recover the secret of an invoice of a payment, and get what was logged
const recover = async ({invoice, payment}) => {
  const logged = [];

  payments[id] = payment;

  await method({invoice, lnd: {}, logger: {info: n => logged.push(n)}});

  return logged;
};

const tests = [
  {
    args: {
      invoice: sealed,
      payment: {is_confirmed: true, payment: {secret: preimage}},
    },
    description: 'The secret of a paid invoice is opened again',
    expected: [{payment: id, secret_purchased: secret}],
  },
  {
    args: {invoice: sealed, payment: {is_pending: true}},
    description: 'A payment in flight has no secret yet',
    error: [503, 'PaymentOfTradeInvoiceIsStillPending', {id}],
  },
  {
    args: {invoice: sealed, payment: {is_failed: true}},
    description: 'A payment that failed has no secret',
    error: [404, 'PaymentOfTradeInvoiceDidNotComplete', {id}],
  },
  {
    args: {invoice: sealed},
    description: 'An invoice that was not paid by the node has no secret',
    error: [404, 'PaymentOfTradeInvoiceDidNotComplete', {id}],
  },
  {
    args: {invoice: sealed, payment: {err: [503, 'UnexpectedPaymentError']}},
    description: 'A payment that cannot be looked up is not said to be unpaid',
    error: [503, 'UnexpectedPaymentError'],
  },
  {
    args: {
      invoice: sealed,
      payment: {is_confirmed: true, payment: {secret: '0f'.repeat(32)}},
    },
    description: 'A secret is opened with the preimage of its invoice',
    error: [400, 'ExpectedPaymentPreimageOfInvoiceToOpenTradeSecret'],
  },
  {
    args: {invoice: makeInvoice([])},
    description: 'An invoice without a trade secret is not looked up',
    error: [400, 'ExpectedTradeSecretInInvoiceToRecover'],
  },
  {
    args: {invoice: 'lni1'},
    description: 'An invoice that cannot be read is not looked up',
    error: [400, 'ExpectedValidInvoiceToGetTradeSecret'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      return await rejects(recover(args), error, 'Got error');
    }

    deepStrictEqual(await recover(args), expected, 'Got expected secret');
  });
});
