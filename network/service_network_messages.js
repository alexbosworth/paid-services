const {subscribeToMessages} = require('ln-service');

const getPathId = require('./get_path_id');
const getPathOutbound = require('./get_path_outbound');
const {largeOnionBytes} = require('./constants');
const regularReplyBytes = require('./regular_reply_bytes');
const returnNetworkResponse = require('./return_network_response');
const subscriptionRejectionError = require('./subscription_rejection_error');

const defaultDelayMs = 1000 * 30;
const endedError = [503, 'NetworkMessagesSubscriptionEnded'];
const failedReplyBytes = err => [400, 'FailedToGetRegularReplyBytes', {err}];
const {isArray} = Array;
const isDelay = n => Number.isSafeInteger(n) && n > 0;
const isHex = n => typeof n === 'string' && /^([0-9a-f]{2})+$/i.test(n);
const isLargeOnion = onion => !!onion && onion.length / 2 === largeOnionBytes;
const isUnsupported = err => Array.isArray(err) && err[0] === 501;
const stoppedError = [503, 'ServiceStoppedBeforeReplyWasSent'];

/** Get a listener for onion messages received over the network

  Listeners are added for a message payload record type, and are passed the
  messages that arrive on one of the `ids` paths, or on any path when none
  are given. A `reply` function is only given for messages with a reply path.

  `is_large` is true for a message that arrived in a large onion message,
  false for one of the regular size, and not set when the size is not known.
  A reply sent with `is_regular` is only sent when it fits in an onion
  message of the regular size. `reply_bytes` gives the most bytes of such a
  reply that fit, or -1 when no reply fits.

  When the stream of messages fails or ends, the `error` listener is told and
  the stream is subscribed to again after `delay`, keeping the message
  listeners. The `end` listener is called, after the `error` listener, only
  when subscribing again cannot help: LND without onion messages, or a
  subscription that LND rejects. After the service stops, a reply that was
  being prepared is not sent, its callback is given an error, and nothing is
  reported to the error listener.

  {
    [delay]: <Resubscribe After Delay Milliseconds Number> // Default: 30000
    [ids]: [<Accepted Path Identifier Hex String>]
    lnd: <Authenticated LND API Object>
  }

  @returns
  {
    end: <Add a Service Ended Function>
    error: <Add an Error Listener Function>
    message: <Add A Message Listener For Payload Type Function>
    receivers: <Get Count of Message Listeners Function>
    stop: <Stop Listening Function> ({}) => {};
  }

    message:
    {
      type: <Message Payload Record Type Number String>
    }

    @returns via cbk
    {
      [is_large]: <Received In a Large Onion Message Bool>
      [path_id]: <Received On Blinded Path Identifier Hex String>
      reply_hops: <Reply Path Hops Count Number>
      value: <Message Payload Hex String>
      via: <Received Via Peer Public Key Hex String>
    }
    {
      [reply]: <Send Reply Through Reply Path Function>
      [reply_bytes]: <Get Most Reply Bytes For Regular Size Function>
    }

      reply:
      {
        [is_regular]: <Only Send In Onion Message Of Regular Size Bool>
        type: <Reply Payload Record Type Number String>
        value: <Reply Payload Hex String>
      }

      @returns via optional cbk
      {}

      reply_bytes:
      {
        type: <Reply Payload Record Type Number String>
      }

      @returns via cbk
      {
        bytes: <Most Reply Payload Bytes For Regular Size, -1 For None Number>
      }
*/
module.exports = ({delay, ids, lnd}) => {
  if (delay !== undefined && !isDelay(delay)) {
    throw new Error('ExpectedDelayMillisecondsToServiceNetworkMessages');
  }

  if (!!ids && !isArray(ids)) {
    throw new Error('ExpectedArrayOfPathIdsToServiceNetworkMessages');
  }

  if (!!ids && !ids.every(isHex)) {
    throw new Error('ExpectedHexPathIdsToServiceNetworkMessages');
  }

  // Path ids are compared in lowercase
  const accepted = !ids ? undefined : ids.map(id => id.toLowerCase());

  const listeners = {};
  const service = {end: () => {}, error: () => {}};

  let isStopped = false;
  let sub;
  let timer;

  // Stop listening, and tell the caller, when subscribing again cannot help
  const ended = err => {
    // Exit early when the service was already stopped
    if (isStopped) {
      return;
    }

    isStopped = true;

    // Removing the listeners cancels the subscription
    sub.removeAllListeners();

    service.error(err);

    return service.end();
  };

  // Subscribe again after the stream fails, keeping the message listeners
  const failed = err => {
    // Exit early when the service was already stopped
    if (isStopped) {
      return;
    }

    // Removing the listeners cancels the subscription, and a stream that
    // sends an end after its error is not heard, so it is subscribed to
    // again once
    sub.removeAllListeners();

    // The wait to subscribe again starts before the error listener is told,
    // so that a listener that stops the service calls it off
    timer = setTimeout(() => {
      timer = undefined;

      // Subscribing can throw, when there is nothing to subscribe with
      try {
        return subscribe();
      } catch (err) {
        return ended([503, 'FailedToSubscribeToNetworkMessages', {err}]);
      }
    },
    delay || defaultDelayMs);

    return service.error(err);
  };

  // Handle a message that arrived on the stream
  const onMessage = received => {
    const {message} = received;

    // Exit early when there is no message payload
    if (!message) {
      return;
    }

    // Exit early when nothing is listening for this type
    if (!listeners[message.type]) {
      return;
    }

    const {encrypted, key, reply} = received;

    let route;

    // The route to the reply path, the hops and key to send over and the
    // outbound hops to reach them, is found once for a message
    const getRoute = () => {
      // Exit early when the route was already found or is being found
      if (!!route) {
        return route;
      }

      const lookup = getPathOutbound({
        lnd,
        path: {
          hops: reply.inbound,
          introduction_edge: reply.introduction_edge,
          introduction_node: reply.introduction_node,
          key: reply.key,
        },
      });

      route = lookup;

      // A failed lookup is not kept, so that a later reply can try again
      lookup.catch(() => {
        if (route === lookup) {
          route = undefined;
        }
      });

      return lookup;
    };

    // Send a reply message back through the reply path
    const sendReply = (args, cbk) => {
      const response = {type: args.type, value: args.value};

      const done = err => {
        // Exit early when the caller is told how the reply went
        if (!!cbk) {
          return !!err ? cbk(err) : cbk(null, {});
        }

        // Exit early when the reply was sent, or when the service stopped
        if (!err || isStopped) {
          return;
        }

        return service.error([503, 'ErrorSendingNetworkReply', {err}]);
      };

      // Exit early when the service already stopped
      if (isStopped) {
        return setImmediate(() => done(stoppedError));
      }

      // The caller is told outside of the promise chain, so that a throw in
      // the caller is not taken as a failure to send
      return getRoute()
        .then(res => {
          // Exit early when the service stopped while the route was found
          if (isStopped) {
            throw stoppedError;
          }

          return returnNetworkResponse({
            lnd,
            reply,
            is_regular: args.is_regular,
            message: response,
            route: res,
          });
        })
        .then(() => setImmediate(() => done()), err => {
          return setImmediate(() => done(err));
        });
    };

    // Get the most bytes of a reply that fit in a regular size message
    const replyBytes = ({type}, cbk) => {
      // Exit early when the service already stopped
      if (isStopped) {
        return setImmediate(() => cbk(stoppedError));
      }

      // The caller is told outside of the promise chain, so that it is only
      // called once, even when it throws
      return getRoute()
        .then(res => regularReplyBytes({
          type,
          inbound: res.hops,
          key: res.key,
          outbound: res.outbound,
        }))
        .then(res => setImmediate(() => cbk(null, res)), err => {
          // A route failure is an error array, otherwise encoding failed
          const error = isArray(err) ? err : failedReplyBytes(err);

          return setImmediate(() => cbk(error));
        });
    };

    // Decrypt the path id to check which path the message arrived on
    return getPathId({encrypted, key, lnd}, (err, res) => {
      // Exit early when the service stopped while the path id was decrypted
      if (isStopped) {
        return;
      }

      if (!!err) {
        return service.error([503, 'FailedToGetNetworkMessagePathId', {err}]);
      }

      // Path ids are compared in lowercase
      const pathId = !res.id ? undefined : res.id.toLowerCase();

      // Exit early when the message did not arrive on an accepted path
      if (!!accepted && !accepted.includes(pathId)) {
        return;
      }

      const msg = {
        is_large: !received.onion ? undefined : isLargeOnion(received.onion),
        path_id: pathId,
        reply_hops: !reply ? Number() : reply.inbound.length,
        value: message.value,
        via: received.via,
      };

      // Call the listener to tell it about the message, and report a
      // listener that throws, so that a message cannot end the process
      try {
        return listeners[message.type](msg, {
          reply: !reply ? undefined : sendReply,
          reply_bytes: !reply ? undefined : replyBytes,
        });
      } catch (err) {
        return service.error([503, 'UnexpectedErrorInMessageListener', {err}]);
      }
    });
  };

  // Subscribe to the stream of messages
  const subscribe = () => {
    sub = subscribeToMessages({lnd});

    // The stream can close normally, which is subscribed to again
    sub.on('end', () => failed(endedError));

    sub.on('error', err => {
      // LND without onion messages has no stream to subscribe to again
      if (isUnsupported(err)) {
        return ended(err);
      }

      const {error} = subscriptionRejectionError({err});

      // A rejected subscription would be rejected again
      if (!!error) {
        return ended(error);
      }

      return failed([503, 'NetworkMessagesSubscriptionFailed', {err}]);
    });

    sub.on('message_received', onMessage);
  };

  subscribe();

  return {
    end: cbk => service.end = cbk,
    error: cbk => service.error = cbk,
    message: ({type}, cbk) => listeners[type] = cbk,
    receivers: () => sub.listenerCount('message_received'),
    stop: ({}) => {
      isStopped = true;

      // Subscribing again is called off when it is being waited for
      clearTimeout(timer);

      return sub.removeAllListeners();
    },
  };
};
