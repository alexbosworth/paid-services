const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {getIdentity} = require('ln-service');
const {returnResult} = require('asyncjs-util');
const {sendMessage} = require('ln-service');
const {subscribeToMessages} = require('ln-service');

const getPathId = require('./get_path_id');
const getPathOutbound = require('./get_path_outbound');

const defaultTimeoutMs = 1000 * 30;
const {isArray} = Array;
const isFunction = n => typeof n === 'function';
const isHops = n => n === undefined || (Number.isSafeInteger(n) && n > 0);
const isPublicKey = n => typeof n === 'string' && /^[0-9A-F]{66}$/i.test(n);
const {isSafeInteger} = Number;
const isThenable = n => !!n && typeof n.catch === 'function';
const isTimeout = n => Number.isSafeInteger(n) && n > 0;
const isTries = n => n === undefined || (isSafeInteger(n) && n > 0);

/** Send an onion message over a blinded path and wait for its reply

  The reply is the first message of one of the reply `types` that arrives on
  the reply path of the message. The request fails when no reply arrives
  within the `timeout`.

  Give `tries` to send the message again when no reply arrives within the
  `timeout`, up to that many sends in all, and `resending` to be told before
  each send after the first. A reply to any of the sends is the reply. A
  `resending` that throws, or rejects, does not stop the request. A send
  again that fails does not stop a request that can still get a reply to an
  earlier send: its failure is the error once no tries are left.

  The reply path goes back along the route of the message, through the nodes
  that relayed it, ending at self, so that the recipient can reach it. When
  self only takes messages from peers with a channel, the message goes out
  over a channel, so that the reply comes back over one. A reply path of more
  than `max_reply_hops` keeps the hops nearest self, and the recipient routes
  to its start.

  A path that starts at self is sent from the next node of the path, and the
  reply path goes back from there.

  {
    [is_large]: <Send In a Large Onion Message Bool>
    lnd: <Authenticated LND API Object>
    [max_reply_hops]: <Maximum Reply Path Hops Count Number>
    message: {
      type: <Message Payload Record Type Number String>
      value: <Message Payload Hex String>
    }
    path: {
      hops: [{
        encrypted_data: <Encrypted Recipient Data Hex String>
        relay_key: <Blinded Relaying Node Public Key Hex String>
      }]
      [introduction_edge]: <Introduction Node Edge Format Channel Id String>
      [introduction_node]: <Introduction Node Public Key Hex String>
      key: <First Hop Path Key Public Key Hex String>
    }
    [resending]: <Sending Again Function> ({attempt, tries}) => {}
    [timeout]: <Reply Timeout Milliseconds Number> // Default: 30000
    [tries]: <Send the Message Up To Times Number> // Default: 1
    types: [<Reply Message Payload Record Type Number String>]
  }

  @throws error via cbk or Promise
  [0, NetworkRequestTimeout]
  [501, ExpectedLndSupportingOnionMessagesToRequestNetworkReply]

  @returns via cbk or Promise
  {
    reply: {
      type: <Reply Message Payload Record Type Number String>
      value: <Reply Message Payload Hex String>
    }
  }

    resending:
    {
      attempt: <Send Number, Starting From 2 Number>
      tries: <Sends In All Number>
    }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedLndToRequestNetworkReply']);
        }

        if (!args.message) {
          return cbk([400, 'ExpectedMessageToRequestNetworkReply']);
        }

        if (!args.path || !isArray(args.path.hops) || !args.path.key) {
          return cbk([400, 'ExpectedBlindedPathToRequestNetworkReply']);
        }

        if (!args.path.hops.length) {
          return cbk([400, 'ExpectedBlindedPathToRequestNetworkReply']);
        }

        if (!args.path.introduction_edge && !args.path.introduction_node) {
          return cbk([400, 'ExpectedPathIntroductionToRequestNetworkReply']);
        }

        // A node introduction is looked up as a public key
        if (!!args.path.introduction_node) {
          if (!isPublicKey(args.path.introduction_node)) {
            return cbk([400, 'ExpectedIntroductionKeyToRequestNetworkReply']);
          }
        }

        if (!!args.path.introduction_edge) {
          if (typeof args.path.introduction_edge !== 'string') {
            return cbk([400, 'ExpectedIntroductionEdgeToRequestNetworkReply']);
          }
        }

        if (!isHops(args.max_reply_hops)) {
          return cbk([400, 'ExpectedMaximumReplyHopsToRequestNetworkReply']);
        }

        if (!!args.resending && !isFunction(args.resending)) {
          return cbk([400, 'ExpectedResendingFunctionToRequestNetworkReply']);
        }

        if (args.timeout !== undefined && !isTimeout(args.timeout)) {
          return cbk([400, 'ExpectedPositiveTimeoutToRequestNetworkReply']);
        }

        if (!isTries(args.tries)) {
          return cbk([400, 'ExpectedPositiveTriesToRequestNetworkReply']);
        }

        if (!isArray(args.types) || !args.types.length) {
          return cbk([400, 'ExpectedReplyTypesToRequestNetworkReply']);
        }

        return cbk();
      },

      // Get the self identity key to use as the end of the reply path
      getIdentity: ['validate', ({}, cbk) => {
        return getIdentity({lnd: args.lnd}, cbk);
      }],

      // Determine the outbound hops to reach the path introduction node
      getOutbound: ['validate', ({}, cbk) => {
        return getPathOutbound({
          is_expecting_reply: true,
          lnd: args.lnd,
          path: args.path,
        },
        cbk);
      }],

      // The reply path goes back the way the message went, ending at self
      replyPath: [
        'getIdentity',
        'getOutbound',
        ({getIdentity, getOutbound}, cbk) =>
      {
        const {outbound} = getOutbound;

        // The outbound hops end at the introduction node of the hops that are
        // sent, which is the recipient itself when there is a single hop
        const isRecipient = getOutbound.hops.length === 1;

        const relays = !isRecipient ? outbound : outbound.slice(0, -1);

        const hops = relays.slice().reverse().concat(getIdentity.public_key);

        // Exit early when the reply path has no more hops than allowed
        if (!args.max_reply_hops || hops.length <= args.max_reply_hops) {
          return cbk(null, {hops});
        }

        // The hops nearest self are kept, which the recipient cannot find on
        // its own, and it routes to the start of the reply path
        return cbk(null, {hops: hops.slice(-args.max_reply_hops)});
      }],

      // Listen to incoming onion messages
      subscribe: ['getIdentity', 'getOutbound', asyncify(({}) => {
        // Subscribing throws when LND does not support onion messages
        try {
          return subscribeToMessages({lnd: args.lnd});
        } catch (err) {
          throw [
            501,
            'ExpectedLndSupportingOnionMessagesToRequestNetworkReply',
            {err},
          ];
        }
      })],

      // Send the message and wait for the reply
      request: [
        'getOutbound',
        'replyPath',
        'subscribe',
        ({getOutbound, replyPath, subscribe}, cbk) =>
      {
        const sends = [];
        const tell = args.resending || (() => {});
        const tries = args.tries || 1;
        let failure;
        let isFinished = false;
        let timer;

        // Stop listening and waiting and return the result
        const finished = (err, res) => {
          // Exit early when the request already finished
          if (isFinished) {
            return;
          }

          isFinished = true;

          clearTimeout(timer);

          subscribe.removeAllListeners();

          return cbk(err, res);
        };

        // Send the message with a reply path back the way it goes, and wait
        // for a reply, sending again when none arrives and tries are left
        const send = () => {
          const sending = sendMessage({
            inbound: getOutbound.hops,
            is_large: !!args.is_large || undefined,
            key: getOutbound.key,
            lnd: args.lnd,
            message: args.message,
            outbound: getOutbound.outbound,
            reply: replyPath.hops,
          });

          sends.push(sending);

          // A send that fails when it is the only send ends the request, as
          // nothing went out. Otherwise the failure is kept, as another send
          // can still be replied to.
          sending.catch(err => {
            // Exit early when another send can still get a reply
            if (sends.length > 1) {
              failure = err;

              return;
            }

            return finished(err);
          });

          timer = setTimeout(() => {
            // Exit early when no tries are left, so things have gone on
            // too long, or a send again failed
            if (sends.length >= tries) {
              return finished(failure || [0, 'NetworkRequestTimeout']);
            }

            // The caller is told that the message is sent again. A caller
            // that throws or rejects does not stop the request.
            try {
              const told = tell({tries, attempt: sends.length + 1});

              // A caller that rejects later is not a failure of the request
              if (isThenable(told)) {
                told.catch(() => {});
              }
            } catch (err) {}

            // Exit early when the request finished while the caller was told
            if (isFinished) {
              return;
            }

            return send();
          },
          args.timeout || defaultTimeoutMs);
        };

        // An error on the subscription
        subscribe.on('error', err => {
          return finished([503, 'NetworkReplyListenerFailed', {err}]);
        });

        // The subscription closed, so no reply can arrive
        subscribe.on('end', () => {
          return finished([503, 'NetworkReplyListenerEnded']);
        });

        // Wait for a reply message
        subscribe.on('message_received', received => {
          // Exit early when there is no message
          if (!received.message) {
            return;
          }

          // Exit early when the message is not one of the reply types
          if (!args.types.includes(received.message.type)) {
            return;
          }

          // Check the reply arrived on the reply path of a send
          return getPathId({
            encrypted: received.encrypted,
            key: received.key,
            lnd: args.lnd,
          },
          (err, res) => {
            // Exit early and keep waiting when the message cannot be read,
            // since it can be from anyone
            if (!!err || !res.id) {
              return;
            }

            const reply = {
              type: received.message.type,
              value: received.message.value,
            };

            // The reply is taken once the send it is for is known to have
            // its reply path, without waiting for the other sends. A failure
            // to send is handled when sending.
            return sends.forEach(sending => sending.then(sent => {
              // Exit early when the reply is not on the path of this send
              if (sent.reply !== res.id) {
                return;
              }

              return finished(null, {reply});
            },
            () => {}));
          });
        });

        return send();
      }],
    },
    returnResult({reject, resolve, of: 'request'}, cbk));
  });
};
