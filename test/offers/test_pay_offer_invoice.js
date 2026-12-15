const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const {blindedPathFromHops} = require('bolt04');
const {createOffer} = require('invoices');
const lnService = require('ln-service');
const {makeLnd} = require('mock-lnd');

const makeInvoice = require('./fixtures/make_invoice');
const makeRequest = require('./fixtures/make_request');

// The routes that were paid over
const payments = [];

// A route is found for an invoice, and paying over a route succeeds
mock.method(lnService, 'payViaRoutes', ({routes}, cbk) => {
  payments.push(...routes);

  return cbk(null, {fee_mtokens: '2', secret: '0e'.repeat(32)});
});

mock.method(lnService, 'probeForRoute', ({}, cbk) => {
  return cbk(null, {route: {fee_mtokens: '2'}});
});

const method = require('./../../offers/pay_offer_invoice');

const issuer = '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f';
const node = '0256b328b30c8bf5839e24058747879408bdb36241dc9c2e7c619faa12b2920967';

// A payment path into the recipient that starts at a node or at an edge
const paymentPath = start => {
  const blinded = blindedPathFromHops({hops: [node]});

  return {
    base_fee_mtokens: '1',
    cltv_delta: 40,
    fee_rate: 1,
    hops: blinded.path,
    key: blinded.key,
    max_htlc_mtokens: '1000000',
    min_htlc_mtokens: '1',
    ...start,
  };
};

// Make an invoice of an offer for a network over payment paths
const makeOfferInvoice = args => {
  const blinded = blindedPathFromHops({hops: [node]});

  const {encoded} = makeRequest({
    mtokens: '1000',
    network: args.network,
    offer: createOffer({
      issuer_id: issuer,
      networks: [args.network],
      paths: [{
        hops: blinded.path,
        introduction_node: node,
        key: blinded.key,
      }],
    })
    .offer,
  });

  return makeInvoice({
    encoded,
    created_at: args.created_at,
    expires_at: args.expires_at,
    features: args.features,
    paths: args.paths,
  })
  .invoice;
};

// The fee of the route that was found is asked about
const isRouteFee = args => args.fee_mtokens === '2' && args.mtokens === '1000';

// An invoice that can be paid
const payable = makeOfferInvoice({
  network: 'bitcoin',
  paths: [paymentPath({introduction_node: node})],
});

// Pay an invoice, and see what was paid and how many routes were paid over
const pay = async args => {
  payments.splice(0);

  const paid = await method(args);

  return {
    fee_mtokens: paid.fee_mtokens,
    mtokens: paid.mtokens,
    routes: payments.length,
    secret: paid.secret,
  };
};

// Make a fake LND that fails to look up channels
const makeTestLnd = () => {
  const lnd = makeLnd({});

  lnd.default.getChanInfo = ({}, cbk) => cbk({details: 'unexpected error'});

  return lnd;
};

const tests = [
  {
    args: {},
    description: 'An invoice is expected',
    error: [400, 'ExpectedInvoiceToPayOfferInvoice'],
  },
  {
    args: {invoice: 'lni1'},
    description: 'LND is expected',
    error: [400, 'ExpectedLndToPayOfferInvoice'],
  },
  {
    args: {invoice: 'lni1', lnd: {}},
    description: 'A max fee is expected',
    error: [400, 'ExpectedMaxFeeMillitokensToPayOfferInvoice'],
  },
  {
    args: {invoice: 'lni1', lnd: {}, max_fee_mtokens: '-1'},
    description: 'A max fee is millitokens',
    error: [400, 'ExpectedMaxFeeMillitokensToPayOfferInvoice'],
  },
  {
    args: {invoice: 'lni1', lnd: {}, max_fee_mtokens: 0},
    description: 'A max fee is a string of millitokens, not a number',
    error: [400, 'ExpectedMaxFeeMillitokensToPayOfferInvoice'],
  },
  {
    args: {invoice: 'lni1', lnd: {}, max_fee_mtokens: ''},
    description: 'A max fee is not empty',
    error: [400, 'ExpectedMaxFeeMillitokensToPayOfferInvoice'],
  },
  {
    args: {invoice: 'lni1', lnd: {}, max_fee_mtokens: '0'},
    description: 'An invoice that cannot be read is not paid',
    error: [400, 'ExpectedValidInvoiceToPay'],
  },
  {
    args: {confirm: 'confirm', invoice: 'lni1', lnd: {}},
    description: 'Confirming a payment is a function',
    error: [400, 'ExpectedConfirmFunctionToPayOfferInvoice'],
  },
  {
    args: {confirm: ({}, cbk) => cbk(), invoice: 'lni1', lnd: {}},
    description: 'A max fee is not needed when the payment is confirmed',
    error: [400, 'ExpectedValidInvoiceToPay'],
  },
  {
    args: {
      confirm: ({}, cbk) => cbk(),
      invoice: 'lni1',
      lnd: {},
      max_fee_mtokens: 'x',
    },
    description: 'A max fee given with a confirmation is millitokens',
    error: [400, 'ExpectedMaxFeeMillitokensToPayOfferInvoice'],
  },
  {
    args: {
      confirm: (args, cbk) => cbk(null, {is_confirmed: isRouteFee(args)}),
      invoice: payable,
      lnd: makeTestLnd(),
    },
    description: 'A confirmed payment is paid over the route that was found',
    expected: {
      fee_mtokens: '2',
      mtokens: '1000',
      routes: 1,
      secret: '0e'.repeat(32),
    },
  },
  {
    args: {invoice: payable, lnd: makeTestLnd(), max_fee_mtokens: '10'},
    description: 'A payment is made without asking when there is a max fee',
    expected: {
      fee_mtokens: '2',
      mtokens: '1000',
      routes: 1,
      secret: '0e'.repeat(32),
    },
  },
  {
    args: {
      confirm: ({}, cbk) => cbk(null, {is_confirmed: false}),
      invoice: payable,
      lnd: makeTestLnd(),
    },
    description: 'A payment that is not confirmed is not made',
    error: [400, 'PaymentOfOfferInvoiceWasNotConfirmed'],
  },
  {
    args: {
      confirm: ({}, cbk) => cbk('err'),
      invoice: payable,
      lnd: makeTestLnd(),
    },
    description: 'A payment is not made when confirming it fails',
    error: [503, 'FailedToConfirmPaymentOfOfferInvoice', {err: 'err'}],
  },
  {
    args: {
      invoice: makeOfferInvoice({
        created_at: '2024-12-31T00:00:00.000Z',
        expires_at: '2025-01-01T00:00:00.000Z',
        network: 'bitcoin',
        paths: [paymentPath({introduction_node: node})],
      }),
      lnd: makeTestLnd(),
      max_fee_mtokens: '0',
    },
    description: 'An invoice that has expired is not paid',
    error: [400, 'ExpectedUnexpiredInvoiceToPay'],
  },
  {
    args: {
      invoice: makeOfferInvoice({
        network: 'regtest',
        paths: [paymentPath({introduction_node: node})],
      }),
      lnd: makeTestLnd(),
      max_fee_mtokens: '0',
    },
    description: 'An invoice is paid on the network of the node',
    error: [400, 'ExpectedInvoiceForNodeNetworkToPay'],
  },
  {
    args: {
      invoice: makeOfferInvoice({
        features: [{bit: 16}],
        network: 'bitcoin',
        paths: [paymentPath({introduction_node: node})],
      }),
      lnd: makeTestLnd(),
      max_fee_mtokens: '0',
    },
    description: 'An invoice that requires multi-part payment is not paid',
    error: [400, 'UnsupportedMultiPartPaymentRequiredToPayInvoice'],
  },
  {
    args: {
      invoice: makeOfferInvoice({
        features: [{bit: 17}],
        network: 'bitcoin',
        paths: [paymentPath({introduction_edge: '0x0x1x0'})],
      }),
      lnd: makeTestLnd(),
      max_fee_mtokens: '0',
    },
    description: 'An invoice that allows multi-part payment goes on to pay',
    error: [503, 'FailedToFindStartOfOfferInvoicePaymentPaths'],
  },
  {
    args: {
      invoice: makeOfferInvoice({
        network: 'bitcoin',
        paths: [paymentPath({introduction_edge: '0x0x1x0'})],
      }),
      lnd: makeTestLnd(),
      max_fee_mtokens: '0',
    },
    description: 'An invoice without paths that can be resolved is not paid',
    error: [503, 'FailedToFindStartOfOfferInvoicePaymentPaths'],
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      await rejects(pay(args), error, 'Got error');

      return deepStrictEqual(payments, [], 'Nothing was paid');
    }

    deepStrictEqual(await pay(args), expected, 'Got expected payment');
  });
});
