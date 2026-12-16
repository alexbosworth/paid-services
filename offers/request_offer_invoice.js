const asyncAuto = require('async/auto');
const asyncReflect = require('async/reflect');
const {returnResult} = require('asyncjs-util');

const checkOfferInvoiceReply = require('./check_offer_invoice_reply');
const isReplyTooLarge = require('./is_reply_too_large');
const {requestNetworkReply} = require('./../network');
const {typeInvoice} = require('./constants');
const {typeInvoiceError} = require('./constants');
const {typeInvoiceRequest} = require('./constants');

const isAnswered = replies => replies.some(n => !!n.error || !!n.invoice);
const {isArray} = Array;
const {max} = Math;
const triesLeft = (tries, used) => max(tries - used, 1);

/** Send an invoice request over an offer path and add the reply to replies

  No request is sent when the recipient already answered over another path,
  with an invoice, or with an invoice error that says why there is no invoice.

  A path that gives no reply, or a reply that is not a good invoice, is added
  as a failure, so that the request can be sent over the next path.

  The reply path goes back along the route of the request.

  A request that is not sent large is sent once more in a large onion message
  when the recipient answers that its reply was too large for a regular one.

  Give `tries` to send the request over the path again when no reply arrives
  within the `timeout`, and `resending` to be told before each send again.
  A request sent large uses the tries left, and is sent at least once.

  {
    [is_large]: <Send Request In a Large Onion Message Bool>
    lnd: <Authenticated LND API Object>
    path: {
      hops: [{
        encrypted_data: <Encrypted Recipient Data Hex String>
        relay_key: <Blinded Relaying Node Public Key Hex String>
      }]
      introduction_node: <Introduction Node Public Key Hex String>
      key: <First Hop Path Key Public Key Hex String>
    }
    replies: [<Reply Object>]
    request: {
      encoded: <Signed Invoice Request TLV Stream Hex String>
      mtokens: <Requested Millitokens String>
      request: <BOLT 12 Invoice Request String>
    }
    [resending]: <Sending Again Function> ({attempt, tries}) => {}
    timeout: <Wait For Reply Milliseconds Number>
    [tries]: <Send the Request Up To Times Number>
  }

  @returns via cbk or Promise
  [{
    [err]: [<Failure Code Number>, <Failure Message String>, <Details Object>]
    [error]: [<Error Code Number>, <Error Message String>, <Details Object>]
    [invoice]: {
      expires_at: <Invoice Expires At ISO 8601 Date String>
      features: [{
        bit: <BOLT 09 Feature Bit Number>
        is_required: <Feature Support is Required To Pay Bool>
        type: <Feature Type String>
      }]
      id: <Payment Hash Hex String>
      invoice: <BOLT 12 Invoice String>
      mtokens: <Invoice Amount Millitokens String>
      paths: [<Invoice Payment Path Object>]
    }
    [is_reply]: <Failure Is a Recipient Reply Bool>
  }]
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    // The sends of the request over the path so far
    const sent = {count: 1};

    // Tell the caller that the request is sent again, when it wants to know
    const tell = n => !args.resending ? undefined : args.resending(n);

    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToRequestOfferInvoice']);
        }

        if (!args.path) {
          return cbk([400, 'ExpectedOfferPathToRequestOfferInvoice']);
        }

        if (!isArray(args.replies)) {
          return cbk([400, 'ExpectedRepliesToRequestOfferInvoice']);
        }

        if (!args.request) {
          return cbk([400, 'ExpectedInvoiceRequestToRequestOfferInvoice']);
        }

        if (!args.timeout) {
          return cbk([400, 'ExpectedTimeoutToRequestOfferInvoice']);
        }

        return cbk();
      },

      // Send the request over the path, unless the recipient already answered
      getReply: ['validate', asyncReflect(({}, cbk) => {
        // Exit early when there is no need to send the request again
        if (isAnswered(args.replies)) {
          return cbk();
        }

        return requestNetworkReply({
          is_large: args.is_large,
          lnd: args.lnd,
          message: {type: typeInvoiceRequest, value: args.request.encoded},
          path: args.path,
          resending: n => {
            // The sends are counted, so that a large send uses the rest
            sent.count = n.attempt;

            return tell(n);
          },
          timeout: args.timeout,
          tries: args.tries,
          types: [typeInvoice, typeInvoiceError],
        },
        cbk);
      })],

      // Send the request once more, large, when its reply did not fit
      getLarge: ['getReply', asyncReflect(({getReply}, cbk) => {
        // Exit early when there was no reply, or the request was sent large
        if (!getReply.value || !!args.is_large) {
          return cbk();
        }

        const {reply} = getReply.value;

        // Exit early when the reply is not an invoice error
        if (reply.type !== typeInvoiceError) {
          return cbk();
        }

        // Exit early when the invoice error is about something else
        if (!isReplyTooLarge({encoded: reply.value}).is_reply_too_large) {
          return cbk();
        }

        // The large request is sent at once, as the recipient answers, and
        // its sends go on from the sends so far
        return requestNetworkReply({
          is_large: true,
          lnd: args.lnd,
          message: {type: typeInvoiceRequest, value: args.request.encoded},
          path: args.path,
          resending: n => tell({
            attempt: sent.count + n.attempt,
            tries: args.tries,
          }),
          timeout: args.timeout,
          tries: triesLeft(args.tries || 1, sent.count),
          types: [typeInvoice, typeInvoiceError],
        },
        cbk);
      })],

      // The reply to the large request is the answer when there is one
      answer: ['getLarge', 'getReply', ({getLarge, getReply}, cbk) => {
        // Exit early when the request was sent again, large
        if (!!getLarge.error || !!getLarge.value) {
          return cbk(null, getLarge);
        }

        return cbk(null, getReply);
      }],

      // Add the reply over the path to the replies
      replies: ['answer', ({answer}, cbk) => {
        // Exit early when the request was not sent
        if (!answer.error && !answer.value) {
          return cbk(null, args.replies);
        }

        // Exit early when there was no reply, so the next path is tried
        if (!!answer.error) {
          return cbk(null, [].concat(args.replies, {err: answer.error}));
        }

        const {reply} = answer.value;

        const {error, invoice} = checkOfferInvoiceReply({
          reply,
          path: args.path,
          request: args.request,
        });

        // Exit early when the recipient said why there is no invoice
        if (!!error && reply.type === typeInvoiceError) {
          return cbk(null, [].concat(args.replies, {error}));
        }

        const failure = {err: error, is_reply: true};

        // Exit early when the reply is not a good invoice
        if (!!error) {
          return cbk(null, [].concat(args.replies, failure));
        }

        return cbk(null, [].concat(args.replies, {invoice}));
      }],
    },
    returnResult({reject, resolve, of: 'replies'}, cbk));
  });
};
