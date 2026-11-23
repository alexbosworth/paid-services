const {deepStrictEqual} = require('node:assert/strict');
const EventEmitter = require('node:events');
const {mock} = require('node:test');
const {test} = require('node:test');

const lnService = require('ln-service');
const lnSync = require('ln-sync');

const p2p = require('./../../p2p');

const acceptPath = require.resolve('./../../trades/accept_trade');
const finalizePath = require.resolve('./../../trades/finalize_trade');
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const tradeId = Buffer.alloc(32, 1).toString('hex');

// What the trade service is given by the stubs of a test
const state = {};

// Start a test with nothing made, canceled, or accepted
const reset = () => {
  state.accepted = [];
  state.canceled = [];
  state.checking = [];
  state.finalizing = [];
  state.isCancelable = true;
  state.isHoldingChecks = false;
  state.isOpenable = true;
  state.made = 0;
  state.subs = {};

  return;
};

require(acceptPath);
require(finalizePath);

// Accepting a trade is noted
require.cache[acceptPath].exports = (args, cbk) => {
  state.accepted.push({cancel: args.cancel, from: args.from});

  return cbk(null, {});
};

// Finalizing a trade waits to be finished by the test
require.cache[finalizePath].exports = (args, cbk) => {
  state.made++;

  const id = `hold${state.made}`;

  return state.finalizing.push(() => cbk(null, {id, trade: `trade-${id}`}));
};

// The service of peer requests gives its request handler to the test
mock.method(p2p, 'servicePeerRequests', () => ({
  end: () => {},
  request: ({}, handler) => state.handler = handler,
  stop: () => {},
}));

// Invoice subscriptions are kept by invoice id
mock.method(lnService, 'subscribeToInvoice', ({id}) => {
  state.subs[id] = new EventEmitter();

  return state.subs[id];
});

// Canceled invoices are noted, and canceling fails when the test says so
mock.method(lnService, 'cancelHodlInvoice', ({id}, cbk) => {
  if (!state.isCancelable) {
    return cbk([503, 'FailedToCancel']);
  }

  state.canceled.push(id);

  return cbk();
});

// A channel can be opened when the test says so, and a check can be held
// until the test lets it finish
mock.method(lnSync, 'acceptsChannelOpen', ({}, cbk) => {
  const isOpenable = state.isOpenable;

  const finish = () => cbk(isOpenable ? null : [503, 'CannotOpen']);

  if (state.isHoldingChecks) {
    return state.checking.push(finish);
  }

  return finish();
});

const method = require('./../../trades/service_trade_requests');

// Ask for the trade as a peer and note the answer
const ask = ({answers, from}) => {
  return state.handler({from, records: [{type: '0', value: tradeId}]}, {
    failure: ([, message]) => answers.push(`${from}: ${message}`),
    success: ({records}) => answers.push(`${from}: ${records[0].value}`),
  });
};

// Take the steps of a test against a trade service
const run = async ({channel, steps}) => {
  reset();

  const answers = [];

  const service = method({
    channel,
    description: 'description',
    expires_at: new Date(Date.now() + 60000).toISOString(),
    id: tradeId,
    lnd: {},
    request: () => {},
    secret: 'secret',
    tokens: 1,
  });

  service.on('failure', () => {});

  const actions = {
    ask: from => ask({answers, from}),
    cancel: id => state.subs[id].emit('invoice_updated', {is_canceled: true}),
    cancelable: isCancelable => state.isCancelable = isCancelable,
    check: () => state.checking.shift()(),
    checks: isHolding => state.isHoldingChecks = isHolding,
    finish: () => state.finalizing.shift()(),
    hold: id => state.subs[id].emit('invoice_updated', {id, is_held: true}),
    openable: isOpenable => state.isOpenable = isOpenable,
  };

  await steps.reduce(async (previous, [action, value]) => {
    await previous;

    actions[action](value);

    return await nextTurn();
  },
  Promise.resolve());

  service.removeAllListeners();

  return {
    answers,
    accepted: state.accepted,
    canceled: state.canceled,
    made: state.made,
  };
};

const tests = [
  {
    args: {steps: [['ask', 'a'], ['finish'], ['ask', 'a']]},
    description: 'A peer that asks again is sent the trade it already has',
    expected: {
      accepted: [],
      answers: ['a: trade-hold1', 'a: trade-hold1'],
      canceled: [],
      made: 1,
    },
  },
  {
    args: {steps: [['ask', 'a'], ['ask', 'a'], ['finish']]},
    description: 'A peer that asks while its trade is made is told to wait',
    expected: {
      accepted: [],
      answers: ['a: TradeRequestInProgress', 'a: trade-hold1'],
      canceled: [],
      made: 1,
    },
  },
  {
    args: {
      steps: [['ask', 'a'], ['finish'], ['cancel', 'hold1'], ['ask', 'a']],
    },
    description: 'A peer with a canceled invoice gets a new trade',
    expected: {
      accepted: [],
      answers: ['a: trade-hold1'],
      canceled: [],
      made: 2,
    },
  },
  {
    args: {
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['ask', 'b'],
        ['hold', 'hold1'],
        ['finish'],
      ],
    },
    description: 'A trade made after the trade sold is canceled',
    expected: {
      accepted: [{cancel: [], from: 'a'}],
      answers: ['a: trade-hold1', 'b: TradeIsNoLongerOpen'],
      canceled: ['hold2'],
      made: 2,
    },
  },
  {
    args: {
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['ask', 'b'],
        ['finish'],
        ['hold', 'hold2'],
      ],
    },
    description: 'The other invoices are canceled when a trade sells',
    expected: {
      accepted: [{cancel: ['hold1'], from: 'b'}],
      answers: ['a: trade-hold1', 'b: trade-hold2'],
      canceled: [],
      made: 2,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['openable', false],
        ['ask', 'a'],
        ['finish'],
        ['ask', 'a'],
        ['finish'],
        ['openable', true],
        ['ask', 'a'],
        ['finish'],
      ],
    },
    description: 'A channel sale that cannot be opened leaves no invoice',
    expected: {
      accepted: [],
      answers: [
        'a: CannotOpenChannel',
        'a: CannotOpenChannel',
        'a: trade-hold3',
      ],
      canceled: ['hold1', 'hold2'],
      made: 3,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['openable', false],
        ['ask', 'a'],
      ],
    },
    description: 'A channel sale is checked again when it is sent again',
    expected: {
      accepted: [],
      answers: ['a: trade-hold1', 'a: CannotOpenChannel'],
      canceled: ['hold1'],
      made: 1,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['checks', true],
        ['ask', 'a'],
        ['ask', 'a'],
        ['check'],
      ],
    },
    description: 'One check at a time is made of a channel sale for a peer',
    expected: {
      accepted: [],
      answers: [
        'a: trade-hold1',
        'a: TradeRequestInProgress',
        'a: trade-hold1',
      ],
      canceled: [],
      made: 1,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['checks', true],
        ['ask', 'a'],
        ['cancel', 'hold1'],
        ['check'],
      ],
    },
    description: 'An invoice canceled during its check is not sent again',
    expected: {
      accepted: [],
      answers: ['a: trade-hold1', 'a: TradeIsNoLongerOpen'],
      canceled: [],
      made: 1,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['openable', false],
        ['cancelable', false],
        ['ask', 'a'],
        ['openable', true],
        ['cancelable', true],
        ['ask', 'b'],
        ['finish'],
        ['hold', 'hold2'],
      ],
    },
    description: 'An invoice that failed to cancel is canceled by a sale',
    expected: {
      accepted: [{cancel: ['hold1'], from: 'b'}],
      answers: ['a: trade-hold1', 'a: CannotOpenChannel', 'b: trade-hold2'],
      canceled: [],
      made: 2,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['ask', 'b'],
        ['finish'],
        ['openable', false],
        ['hold', 'hold1'],
        ['ask', 'a'],
        ['finish'],
        ['openable', true],
        ['hold', 'hold2'],
      ],
    },
    description: 'A paid channel sale that cannot open stays open for others',
    expected: {
      accepted: [{cancel: [], from: 'b'}],
      answers: ['a: trade-hold1', 'b: trade-hold2', 'a: CannotOpenChannel'],
      canceled: ['hold1', 'hold3'],
      made: 3,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['checks', true],
        ['hold', 'hold1'],
        ['ask', 'a'],
        ['check'],
      ],
    },
    description: 'A peer is not sent its trade while its payment is checked',
    expected: {
      accepted: [{cancel: [], from: 'a'}],
      answers: ['a: trade-hold1', 'a: TradeRequestInProgress'],
      canceled: [],
      made: 1,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['ask', 'b'],
        ['finish'],
        ['checks', true],
        ['hold', 'hold1'],
        ['hold', 'hold2'],
        ['check'],
        ['check'],
      ],
    },
    description: 'Only one of two paid channel sales is sold',
    expected: {
      accepted: [{cancel: ['hold2'], from: 'a'}],
      answers: ['a: trade-hold1', 'b: trade-hold2'],
      canceled: ['hold2'],
      made: 2,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['ask', 'b'],
        ['finish'],
        ['openable', false],
        ['cancelable', false],
        ['hold', 'hold1'],
        ['openable', true],
        ['cancelable', true],
        ['hold', 'hold2'],
      ],
    },
    description: 'A payment that failed to be returned is canceled by a sale',
    expected: {
      accepted: [{cancel: ['hold1'], from: 'b'}],
      answers: ['a: trade-hold1', 'b: trade-hold2'],
      canceled: [],
      made: 2,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['ask', 'b'],
        ['finish'],
        ['checks', true],
        ['hold', 'hold2'],
        ['ask', 'a'],
        ['check'],
        ['check'],
        ['ask', 'a'],
      ],
    },
    description: 'A check that ends after the trade sold sends no invoice',
    expected: {
      accepted: [{cancel: ['hold1'], from: 'b'}],
      answers: [
        'a: trade-hold1',
        'b: trade-hold2',
        'a: TradeIsNoLongerOpen',
        'a: TradeIsNoLongerOpen',
      ],
      canceled: [],
      made: 2,
    },
  },
  {
    args: {
      channel: 100000,
      steps: [
        ['ask', 'a'],
        ['finish'],
        ['checks', true],
        ['openable', false],
        ['ask', 'a'],
        ['openable', true],
        ['hold', 'hold1'],
        ['check'],
        ['check'],
      ],
    },
    description: 'A failed check of a sent trade does not cancel a payment',
    expected: {
      accepted: [{cancel: [], from: 'a'}],
      answers: ['a: trade-hold1', 'a: TradeRequestInProgress'],
      canceled: [],
      made: 1,
    },
  },
];

tests.forEach(({args, description, expected}) => {
  test(description, async () => {
    const res = await run(args);

    deepStrictEqual(res, expected, 'Got expected result');
  });
});
