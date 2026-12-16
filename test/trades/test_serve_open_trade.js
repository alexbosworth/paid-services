const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');

const {makeOffer} = require('./fixtures/serve_trade_offer');
const tradeConstants = require('./../../trades/constants');
const tradeNotes = require('./../../trades/serve_refusal_notes');

const alsoSells = 'This trade also sells in another window: stop it there';
const byRecord = 'Enter its record in Manage Trade to cancel them';
const cancelPath = require.resolve('./../../trades/cancel_trade_invoices');
const checking = 'Looking up past sales. Buyers are answered once it is done';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const expired = 'The offer expired';
const heldNote = 'A payment held when you stop settles when you sell again';
const inMs = ms => new Date(Date.now() + ms).toISOString();
const invoiced = {cltv_delta: 80, id: '01', mtokens: '1'};
const newTrade = 'Create a new trade to keep selling';
const node = '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f';
const noneNow = 'No secret can be sold right now';
const noRelay = "The peer of this trade cannot pass buyers' requests to you";
const offer = makeOffer({});
const offerPath = require.resolve('./../../trades/service_trade_offer');
const openNote = `Invoices of this trade can still be paid. ${byRecord}`;
const other = '02989c0b76cb563971fdc9bef31ec06c3560f3249d6ee9e5d83c57625596e05f6f';
const pathsPath = require.resolve('./../../trades/payment_paths_from_peer');
const recordPath = require.resolve('./../../trades/get_trade_record');
const relaysPath = require.resolve('./../../trades/get_relaying_peers');
const request = ({}, cbk) => cbk();
const restock = 'Use Add secrets in Manage Trade';
const returned = `A payment went back to its buyer. ${alsoSells}`;
const secretsPath = require.resolve('./../../trades/get_trade_secrets');
const soldOut = 'All secrets are sold. Use Add secrets in Manage Trade';
const whyNone = 'Each one left is being paid for, or expires too soon';

// The listeners of the service, the errors of looking up secrets, the
// identity of the node, the offer of the record, the payment paths that
// were asked for, the arguments of the service, whether each service was
// told the trade is new, and how many times the service was stopped
const canceling = {};
const failures = [];
const identity = {};
const paths = [];
const relays = [];
const service = {};
const serving = {};
const starts = [];
const stops = [];

mock.method(lnService, 'getIdentity', ({}, cbk) => cbk(null, identity));

// A service that ends is started again quickly
tradeConstants.serveRestartDelayMs = 1;

const stubbed = [
  cancelPath,
  offerPath,
  pathsPath,
  recordPath,
  relaysPath,
  secretsPath,
];

stubbed.forEach(path => require(path));

// The invoices of the trade are canceled, other than ones that cannot be
require.cache[cancelPath].exports = ({}, cbk) => {
  return cbk(null, {failed: canceling.failed, returned: 0});
};

// The peers that the node can be reached through
require.cache[relaysPath].exports = ({}, cbk) => {
  return cbk(null, {ids: relays.slice()});
};

require.cache[pathsPath].exports = ({lnd, ...args}, cbk) => {
  paths.push(args);

  return cbk(null, {paths: []});
};

require.cache[recordPath].exports = ({}, cbk) => {
  return cbk(null, {offer: serving.offer});
};

// Two secrets were sold, each in the payment it is named after, and one is
// for sale
require.cache[secretsPath].exports = ({}, cbk) => {
  // The secrets take a moment to look up
  return setImmediate(() => {
    // Exit early when the secrets cannot be looked up
    if (!!failures.length) {
      return cbk(failures.slice().shift());
    }

    return cbk(null, {
      secrets: [
        {is_sold: true, sale_id: 'id1', secret: 'a'},
        {is_sold: true, sale_id: 'id2', secret: 'b'},
        {is_expired: canceling.is_lapsed, secret: 'c'},
      ],
    });
  });
};

require.cache[offerPath].exports = args => {
  serving.get_payment_paths = args.get_payment_paths;

  starts.push(args.is_new);

  return {
    end: cbk => service.end = cbk,
    error: cbk => service.error = cbk,
    idle: cbk => service.idle = cbk,
    invoice: cbk => service.invoice = cbk,
    invoice_error: cbk => service.invoice_error = cbk,
    settled: cbk => service.settled = cbk,
    sold: cbk => service.sold = cbk,
    start: cbk => service.start = cbk,
    stop: ({}) => stops.push(true),
  };
};

const method = require('./../../trades/serve_open_trade');

// What was shown to the seller
const logged = [];

// The offer of a trade, which can expire in a moment or have expired
const offerOf = args => {
  // Exit early when the offer does not expire soon
  if (!args.expires_in_ms) {
    return offer;
  }

  return makeOffer({expires_at: inMs(args.expires_in_ms)});
};

// Let the service start, once its record was read
const started = () => new Promise(resolve => setImmediate(resolve));

// Serve a trade that has events, as a node, and get what was logged, and
// the payment paths that were made for an invoice
const serve = async args => {
  canceling.failed = args.uncanceled || 0;
  canceling.is_lapsed = args.is_lapsed;
  failures.splice(0, failures.length, ...(args.failures || []));
  identity.public_key = args.identity || node;
  logged.splice(0);
  paths.splice(0);
  relays.splice(0, relays.length, ...(args.relays || []));
  serving.offer = offerOf(args);
  starts.splice(0);
  stops.splice(0);

  // The lines that show the offer and say that past sales are looked up are
  // in every run that serves, so they are only kept when they are looked for
  const isStart = n => !!n.share || !!n.status;

  const keep = n => !isStart(n) || !!args.is_showing_start;

  const log = n => !keep(n) ? undefined : logged.push(n);

  const logger = {error: log, info: log};

  // The error that serving ends with is kept until it is waited for
  const ended = method({
    logger,
    request,
    is_new: args.is_new,
    keep_private: args.keep_private,
    lnd: {},
    record: '00',
    stop_old: args.stop_old,
  })
  .then(() => undefined, err => err);

  await started();

  // An invoice is made with the payment paths of the service, when it has
  // a way of its own to make them
  if (!!serving.get_payment_paths) {
    serving.get_payment_paths(invoiced, () => {});
  }

  // The events of the service happen in steps, with a moment in between,
  // like for a service that ended to be started again
  for (const step of args.steps || [args.events || []]) {
    step.forEach(([event, details]) => service[event](details));

    await delay(20);
  }

  const err = await ended;

  if (!!err) {
    throw err;
  }

  const served = {
    logged: logged.slice(),
    paths: paths.slice(),
    stops: stops.length,
  };

  // Whether each service was told that the trade is new is checked when
  // the trade is said to be new
  if (args.is_new !== undefined) {
    return {...served, is_new: starts.slice()};
  }

  return served;
};

// The start of a service that sold two secrets and has one for sale
const begun = {offer, held: 0, left: 1, sold: 2};

// What is shown for sale once past sales are looked up
const forSale = {for_sale: '1 secret at 0.00000001 each'};

// What is shown when a trade starts to be served
const shown = {
  offer,
  expires: '2100-01-01T00:00:00.000Z',
  if_stopped: heldNote,
  selling: 'Press Ctrl+C to stop',
  share: 'Give the offer to buyers',
};

// What a buyer is told when too many invoices are unpaid
const unpaid = {message: 'TooManyUnpaidInvoices'};

const tests = [
  {
    args: {
      events: [
        ['start', begun],
        ['settled', {id: 'id1', mtokens: '2000000'}],
        ['error', [503, 'ErrorSendingInvoice']],
        ['settled', {id: 'id2', mtokens: '499'}],
        ['sold', {}],
      ],
    },
    description: 'Sales are logged before serving ends when all is sold',
    expected: {
      logged: [
        {err: [503, 'ErrorSendingInvoice']},
        forSale,
        {payment: 'id1', received: '0.00002000', remaining: 1, sold: 'a'},
        {
          payment: 'id2',
          received: '0.00000001 (499 millisatoshis)',
          remaining: 1,
          sold: 'b',
        },
        {sold_out: soldOut},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {
      events: [['start', begun], ['sold', {}]],
      is_showing_start: true,
      keep_private: 'Save the record',
      stop_old: 'Stop the old one',
    },
    description: 'A new record is shown before the trade is served',
    expected: {
      logged: [
        {
          keep_private: 'Save the record',
          service_record: '00',
          stop_old: 'Stop the old one',
        },
        shown,
        {status: checking},
        forSale,
        {sold_out: soldOut},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {
      events: [['start', begun], ['settled', {id: 'id1'}], ['sold', {}]],
      failures: [[503, 'Err']],
    },
    description: 'A trade is served when its secrets cannot be looked up',
    expected: {
      logged: [
        forSale,
        {err: [503, 'Err']},
        {
          payment: 'id1',
          received: undefined,
          remaining: undefined,
          sold: undefined,
        },
        {err: [503, 'Err']},
        {nothing_left: `Nothing is left to sell. ${restock}`},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {events: [['sold', {}]], identity: other, relays: [node]},
    description: 'An offer that starts at a peer is paid through the peer',
    expected: {
      logged: [{sold_out: soldOut}],
      paths: [{...invoiced, peer: node}],
      stops: 1,
    },
  },
  {
    args: {expires_in_ms: 1500},
    description: 'Serving ends when the offer expires, with what is unsold',
    expected: {
      logged: [{expired: `${expired} with 1 secret unsold. ${newTrade}`}],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {expires_in_ms: 1500, uncanceled: 1},
    description: 'An invoice that is not canceled at expiry is told of',
    expected: {
      logged: [
        {expired: `${expired} with 1 secret unsold. ${newTrade}`},
        {not_canceled: openNote},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {events: [['sold', {}]], is_lapsed: true},
    description: 'A secret that expired is not said to be sold',
    expected: {
      logged: [{not_sold: `1 secret expired unsold. ${restock}`}],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {events: [['idle', {...begun, held: 1, left: 0}], ['sold', {}]]},
    description: 'The seller is told why when nothing can be sold for now',
    expected: {
      logged: [{not_selling: `${noneNow}. ${whyNone}`}, {sold_out: soldOut}],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {identity: other, relays: [other]},
    description: 'A trade is not served when its peer no longer relays',
    error: [503, 'ExpectedPeerToReachNodeToServeOpenTrade'],
    logged: [{
      instead: 'Connect to the peer and its channel, or create a new trade',
      unreachable: noRelay,
    }],
  },
  {
    args: {expires_in_ms: -1000},
    description: 'An offer that expired is not served',
    error: [400, 'ExpectedUnexpiredOfferToServeOpenTrade'],
  },
  {
    args: {
      steps: [
        [['start', begun], ['error', [503, 'Err']], ['end']],
        [['start', begun], ['sold', {}]],
      ],
    },
    description: 'A service that ends on a failure is started again',
    expected: {
      logged: [
        {err: [503, 'Err']},
        {restarting: 'Selling stopped. Starting again in 0.001s'},
        forSale,
        {selling_again: 'Press Ctrl+C to stop'},
        {sold_out: soldOut},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {events: [['sold', {}]], is_showing_start: true},
    description: 'The offer is shown before past sales are looked up',
    expected: {
      logged: [shown, {status: checking}, {sold_out: soldOut}],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {
      events: [['start', {...begun, held: 1, left: 3, sold: 0}], ['sold', {}]],
    },
    description: 'What is for sale is counted by the service as it starts',
    expected: {
      logged: [
        {for_sale: '3 secrets at 0.00000001 each'},
        {sold_out: soldOut},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {
      is_new: true,
      is_showing_start: true,
      steps: [
        [['start', begun], ['error', [503, 'Err']], ['end']],
        [['start', begun], ['sold', {}]],
      ],
    },
    description: 'A new trade is not looked up, until it is started again',
    expected: {
      is_new: [true, false],
      logged: [
        shown,
        {err: [503, 'Err']},
        {restarting: 'Selling stopped. Starting again in 0.001s'},
        forSale,
        {selling_again: 'Press Ctrl+C to stop'},
        {sold_out: soldOut},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {events: [['sold', {}]], is_new: false},
    description: 'A trade that is resumed is looked up',
    expected: {
      is_new: [false],
      logged: [{sold_out: soldOut}],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {
      events: [
        ['invoice', {}],
        ['invoice_error', unpaid],
        ['invoice_error', {message: 'TradeSold'}],
        ['invoice_error', unpaid],
        ['sold', {}],
      ],
    },
    description: 'The seller is told once when buyers are turned away',
    expected: {
      logged: [
        {
          invoices_sent: 1,
          times: 1,
          turned_away: tradeNotes.TooManyUnpaidInvoices,
        },
        {sold_out: soldOut},
      ],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {
      events: [
        ['error', [503, 'TradePaymentCanceledByAnotherService', {id: 'id'}]],
        ['sold', {}],
      ],
    },
    description: 'The seller is told when another service cancels a payment',
    expected: {
      logged: [{payment_returned: returned}, {sold_out: soldOut}],
      paths: [],
      stops: 1,
    },
  },
  {
    args: {events: [['error', [400, 'Err']], ['end'], ['sold', {}]]},
    description: 'A service that ends for good gives the error that ended it',
    error: [400, 'Err'],
  },
  {
    args: {
      events: [['error', [503, 'NetworkMessagesSubscriptionEnded']], ['end']],
    },
    description: 'A service is not started again when LND has no messages',
    error: [503, 'NetworkMessagesSubscriptionEnded'],
  },
  {
    args: {request, lnd: {}, logger: {}},
    description: 'A record is expected',
    error: [400, 'ExpectedServiceRecordToServeOpenTrade'],
  },
];

tests.forEach(({args, description, error, expected, logged: shown}) => {
  test(description, async () => {
    if (!!error) {
      // Arguments are checked without a service
      const run = !!args.lnd ? method : serve;

      await rejects(run(args), error, 'Got error');

      // What the seller is told is checked when it is given
      return deepStrictEqual(logged, shown || logged, 'Got expected logs');
    }

    deepStrictEqual(await serve(args), expected, 'Got expected logs');
  });
});
