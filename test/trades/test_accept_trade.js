const {deepStrictEqual} = require('node:assert/strict');
const {mock} = require('node:test');
const {rejects} = require('node:assert/strict');
const {test} = require('node:test');

const lnService = require('ln-service');

// What LND is asked to do in a test, and the cancels that are still to fail
const state = {};

// Cancels are noted, and a cancel fails for as many times as the test says
mock.method(lnService, 'cancelHodlInvoice', ({id}, cbk) => {
  if (!!state.failures[id]) {
    state.failures[id]--;

    return cbk([503, 'FailedToCancel']);
  }

  state.calls.push(`cancel ${id}`);

  return cbk();
});

mock.method(lnService, 'getInvoice', ({}, cbk) => {
  return cbk(null, {is_canceled: state.isCanceled});
});

mock.method(lnService, 'settleHodlInvoice', ({}, cbk) => {
  state.calls.push('settle');

  return cbk();
});

const method = require('./../../trades/accept_trade');

const makeArgs = overrides => {
  const args = {cancel: ['b'], from: 'from', id: 'a', lnd: {}, secret: '00'};

  Object.keys(overrides).forEach(key => args[key] = overrides[key]);

  return args;
};

const tests = [
  {
    args: makeArgs({}),
    description: 'The anchor is canceled after the others, then it settles',
    expected: {calls: ['cancel b', 'cancel a', 'settle']},
  },
  {
    args: makeArgs({}),
    description: 'A cancel that fails is tried again',
    expected: {calls: ['cancel b', 'cancel a', 'settle']},
    failures: {a: 1, b: 2},
  },
  {
    args: makeArgs({cancel: ['b', 'c']}),
    description: 'The anchor stays open when an invoice cannot be canceled',
    error: [503, 'FailedToCancel'],
    expected: {calls: ['cancel c']},
    failures: {b: 3},
  },
  {
    args: makeArgs({}),
    description: 'Nothing settles when the anchor cannot be canceled',
    error: [503, 'FailedToCancel'],
    expected: {calls: ['cancel b']},
    failures: {a: 3},
  },
  {
    args: makeArgs({}),
    description: 'A trade that is over is not accepted',
    error: [404, 'OpenTradeNotFound'],
    expected: {calls: []},
    isCanceled: true,
  },
  {
    args: makeArgs({cancel: undefined}),
    description: 'Invoices to cancel are required',
    error: [400, 'ExpectedArrayOfIdsToCancelToAcceptTrade'],
    expected: {calls: []},
  },
];

tests.forEach(({args, description, error, expected, failures, isCanceled}) => {
  return test(description, async () => {
    state.calls = [];
    state.failures = failures || {};
    state.isCanceled = !!isCanceled;

    if (!!error) {
      await rejects(method(args), error, 'Got expected error');
    } else {
      await method(args);
    }

    deepStrictEqual({calls: state.calls}, expected, 'Got expected calls');

    return;
  });
});
