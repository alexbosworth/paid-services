const {deepStrictEqual, rejects} = require('node:assert/strict');
const {mock} = require('node:test');
const {test} = require('node:test');

const {expired} = require('./fixtures/request_offer_invoice');
const {fromNodeSix} = require('./fixtures/request_offer_invoice');
const {good} = require('./fixtures/request_offer_invoice');
const network = require('./../../network');
const {path} = require('./fixtures/request_offer_invoice');
const {pathTo} = require('./fixtures/request_offer_invoice');
const {refusal} = require('./fixtures/request_offer_invoice');
const replyInvoiceError = require('./../../offers/reply_invoice_error');
const {request} = require('./fixtures/request_offer_invoice');
const {unissuedRequest} = require('./fixtures/request_offer_invoice');

const attemptsAfter = n => Array.from({length: n - 1}, (_, i) => i + 2);
const ended = [503, 'NetworkReplyListenerEnded'];

// Reply to a request with the reply the fake LND has, noting that it was sent
const fakeReply = (args, cbk) => {
  args.lnd.sent.push(args.message.value);

  return args.lnd.reply(args, cbk);
};

// Replies are faked so that no onion messages are sent
mock.method(network, 'requestNetworkReply', fakeReply);

const method = require('./../../offers/request_offer_invoice');

// The recipient replies with a message of a type
const replyWith = (type, value) => ({}, cbk) => {
  return cbk(null, {reply: {type, value}});
};

// An invoice error that says that the invoice did not fit in a regular reply
const tooLarge = replyInvoiceError({
  is_reply_too_large: true,
  message: 'InvoiceTooLarge',
})
.encoded;

// The recipient replies that its invoice is too large to a regular request,
// and with a reply to a large request
const replyToLarge = reply => (args, cbk) => {
  // Exit early when the request is of the regular size
  if (!args.is_large) {
    return replyWith('68', tooLarge)(args, cbk);
  }

  return reply(args, cbk);
};

// What the caller was told as the request was sent again
const told = [];

// Tell the caller of the request being sent again
const tellCaller = n => told.push(n);

// A slow recipient is sent the request a number of times before it replies,
// when the request is sent with the tries that it expects. There is no reply
// to a request sent with other tries.
const sentTimes = ({reply, times, tries}) => (args, cbk) => {
  // Exit early when the request is not sent with the expected tries
  if (args.tries !== tries) {
    return cbk(ended);
  }

  // The request is sent again before the reply comes
  attemptsAfter(times).forEach(attempt => {
    return args.resending({attempt, tries: args.tries});
  });

  return reply(args, cbk);
};

// A recipient that says its invoice is too large to a regular request with 3
// tries, after it was sent a number of times, and is sent the large request
// with the tries that are left a number of times before it replies
const slowLarge = ({large, regular, left}) => (args, cbk) => {
  // Exit early when the request is of the regular size
  if (!args.is_large) {
    return sentTimes({
      reply: replyWith('68', tooLarge),
      times: regular,
      tries: 3,
    })(args, cbk);
  }

  return sentTimes({
    reply: replyWith('66', good.encoded),
    times: large,
    tries: left,
  })(args, cbk);
};

// Make a fake LND that replies to a request
const makeLnd = reply => ({reply, sent: []});

// Summarize a reply by the messages of its errors and its invoice
const summary = reply => {
  const err = !!reply.err ? {err: reply.err[1]} : {};
  const error = !!reply.error ? {error: reply.error[1]} : {};
  const invoice = !!reply.invoice ? {invoice: reply.invoice.invoice} : {};
  const isReply = !!reply.is_reply ? {is_reply: true} : {};

  return {...err, ...error, ...invoice, ...isReply};
};

// Request an invoice and see what replies there are and if a request was sent
const requestInvoice = async args => {
  told.splice(0);

  const replies = await method(args);

  const got = {replies: replies.map(summary), sent: args.lnd.sent.length};

  // What the caller was told is checked when it was told anything
  return !told.length ? got : {...got, told: told.slice()};
};

// Make arguments to request an invoice
const makeArgs = ({replies, reply}) => ({
  path,
  request,
  lnd: makeLnd(reply),
  replies: replies || [],
  timeout: 1,
});

const tests = [
  {
    args: {...makeArgs({}), lnd: undefined},
    description: 'LND is expected',
    error: [400, 'ExpectedLndToRequestOfferInvoice'],
  },
  {
    args: {...makeArgs({}), path: undefined},
    description: 'An offer path is expected',
    error: [400, 'ExpectedOfferPathToRequestOfferInvoice'],
  },
  {
    args: {...makeArgs({}), replies: undefined},
    description: 'Replies are expected',
    error: [400, 'ExpectedRepliesToRequestOfferInvoice'],
  },
  {
    args: {...makeArgs({}), request: undefined},
    description: 'An invoice request is expected',
    error: [400, 'ExpectedInvoiceRequestToRequestOfferInvoice'],
  },
  {
    args: {...makeArgs({}), timeout: undefined},
    description: 'A timeout is expected',
    error: [400, 'ExpectedTimeoutToRequestOfferInvoice'],
  },
  {
    args: makeArgs({reply: replyWith('66', good.encoded)}),
    description: 'An invoice is added to the replies',
    expected: {replies: [{invoice: good.invoice}], sent: 1},
  },
  {
    args: makeArgs({reply: replyWith('68', refusal)}),
    description: 'An invoice error is added to the replies',
    expected: {replies: [{error: 'OfferInvoiceRequestFailed'}], sent: 1},
  },
  {
    args: makeArgs({reply: replyWith('66', expired.encoded)}),
    description: 'A reply that is not a good invoice is a failure',
    expected: {
      replies: [{err: 'ExpectedUnexpiredInvoiceForOffer', is_reply: true}],
      sent: 1,
    },
  },
  {
    args: {
      ...makeArgs({reply: replyWith('66', fromNodeSix.encoded)}),
      path: pathTo(5),
      request: unissuedRequest,
    },
    description: 'An invoice from the end of another path is a failure',
    expected: {
      replies: [{
        err: 'ExpectedInvoiceSignedByFinalNodeOfOfferPathUsed',
        is_reply: true,
      }],
      sent: 1,
    },
  },
  {
    args: {
      ...makeArgs({reply: replyWith('66', fromNodeSix.encoded)}),
      path: pathTo(6),
      request: unissuedRequest,
    },
    description: 'An invoice from the end of the path sent over is added',
    expected: {replies: [{invoice: fromNodeSix.invoice}], sent: 1},
  },
  {
    args: makeArgs({reply: replyToLarge(replyWith('66', good.encoded))}),
    description: 'A request is sent again, large, when its reply did not fit',
    expected: {replies: [{invoice: good.invoice}], sent: 2},
  },
  {
    args: makeArgs({reply: replyToLarge(({}, cbk) => cbk(ended))}),
    description: 'No reply to the large request is a failure',
    expected: {replies: [{err: 'NetworkReplyListenerEnded'}], sent: 2},
  },
  {
    args: {
      ...makeArgs({reply: replyWith('68', tooLarge)}),
      is_large: true,
    },
    description: 'A large request is not sent again',
    expected: {replies: [{error: 'OfferInvoiceRequestFailed'}], sent: 1},
  },
  {
    args: makeArgs({reply: ({}, cbk) => cbk(ended)}),
    description: 'No reply is a failure',
    expected: {replies: [{err: 'NetworkReplyListenerEnded'}], sent: 1},
  },
  {
    args: makeArgs({
      replies: [{err: ended}],
      reply: replyWith('66', good.encoded),
    }),
    description: 'A reply is added after the replies over other paths',
    expected: {
      replies: [{err: 'NetworkReplyListenerEnded'}, {invoice: good.invoice}],
      sent: 1,
    },
  },
  {
    args: makeArgs({
      replies: [{error: [503, 'OfferInvoiceRequestFailed', {}]}],
      reply: replyWith('66', good.encoded),
    }),
    description: 'No request is sent after the recipient answered',
    expected: {replies: [{error: 'OfferInvoiceRequestFailed'}], sent: 0},
  },
  {
    args: {
      ...makeArgs({reply: slowLarge({large: 2, left: 2, regular: 1})}),
      resending: tellCaller,
      tries: 3,
    },
    description: 'A large request is sent again with the tries that are left',
    expected: {
      replies: [{invoice: good.invoice}],
      sent: 2,
      told: [{attempt: 3, tries: 3}],
    },
  },
  {
    args: {
      ...makeArgs({reply: slowLarge({large: 1, left: 1, regular: 3})}),
      resending: tellCaller,
      tries: 3,
    },
    description: 'A large request is sent once when no tries are left',
    expected: {
      replies: [{invoice: good.invoice}],
      sent: 2,
      told: [{attempt: 2, tries: 3}, {attempt: 3, tries: 3}],
    },
  },
];

tests.forEach(({args, description, error, expected}) => {
  test(description, async () => {
    if (!!error) {
      await rejects(method(args), error, 'Got error');
    } else {
      deepStrictEqual(await requestInvoice(args), expected, 'Got result');
    }
  });
});
