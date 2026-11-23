const EventEmitter = require('events');
const {randomBytes} = require('crypto');

const {acceptsChannelOpen} = require('ln-sync');
const {cancelHodlInvoice} = require('ln-service');
const {getInvoice} = require('ln-service');
const {subscribeToInvoice} = require('ln-service');

const acceptTrade = require('./accept_trade');
const finalizeTrade = require('./finalize_trade');
const {makePeerRequest} = require('./../p2p');
const {servicePeerRequests} = require('./../p2p');
const {serviceTypeReceiveChannelSale} = require('./../service_types');
const {serviceTypeRequestChannelSale} = require('./../service_types');
const {serviceTypeRequestTrades} = require('./../service_types');
const {serviceTypeReceiveTrades} = require('./../service_types');

const chanDescription = capacity => `${(capacity / 1e8).toFixed(8)} channel`;
const descRecord = description => ({type: '2', value: description});
const events = 'details end failure opening_channel settled trade'.split(' ');
const findIdRecord = records => records.find(n => n.type === '0');
const findRequestIdRecord = records => records.find(n => n.type === '1');
const hashHexLength = 64;
const idBackType = '0';
const idRecord = id => ({type: '1', value: id});
const postOpenTradeTimeoutMs = 1000 * 30;
const sumOf = arr => arr.reduce((sum, n) => sum + n, 0);
const tradeSecretType = '1';
const utf8AsHex = utf8 => Buffer.from(utf8).toString('hex');

/** Service requests for an open trade

  The maximum expiration date is three weeks

  Either a channel or secret to sell is required
  Either a direct price in tokens or a price expression is required

  {
    [channel]: <Sell Channel With Capacity Tokens Number>
    [description]: <Trade Description String>
    expires_at: <Trade Expires At ISO 8601 Date String>
    id: <Trade Id Hex String>
    lnd: <Authenticated LND API Object>
    [price]: <Trade Price String>
    request: <Request Function>
    [secret]: <Secret Payload String>
    [tokens]: <Trade Price Tokens Number>
  }

  // Return details
  @event 'details'
  {
    to: <Public Key Id Hex String>
  }

  // Service ended
  @event 'end'

  // Encountered a failure
  @event 'failure'
  [<Failure Code Number>, <Failure Code String>]

  // Traded a channel open
  @event 'opening_channel'
  {
    fee_tokens_per_vbyte: <Chain Fee Rate Number>
    transaction_id: <Channel Funding Transaction Id Hex String>
    transaction_vout: <Channel Funding Transaction Output Index Number>
  }

  // Received payment
  @event 'settled'
  {
    to: <Public Key Id Hex String>
  }

  // Return finalized trade
  @event 'trade'
  {
    to: <Public Key Id Hex String>
  }

  @returns
  <Service Event Emitter Object>
*/
module.exports = args => {
  if (!args.channel && !args.secret) {
    throw new Error('ExpectedChannelOrSecretToEncryptToServiceTradeRequests');
  }

  if (!args.channel && !args.description) {
    throw new Error('ExpectedTradeDescriptionToServiceTradeRequests');
  }

  if (!args.id) {
    throw new Error('ExpectedTradeIdToServiceTradeRequests');
  }

  if (args.id.length !== hashHexLength) {
    throw new Error('ExpectedShorterRequestIdValueToServiceTradeRequests');
  }

  if (!args.lnd) {
    throw new Error('ExpectedAuthenticatedLndToServiceTradeRequests');
  }

  if (!args.price && !args.tokens) {
    throw new Error('ExpectedTokensOrPriceForTradeToServiceTradeRequests');
  }

  if (!args.request) {
    throw new Error('ExpectedRequestFunctionToServiceTradeRequests');
  }

  const asking = new Set();
  const emitter = new EventEmitter();
  const holds = [];
  const service = servicePeerRequests({lnd: args.lnd});
  let isClosed = false;

  // Stop keeping a hold invoice for a peer
  const forget = hold => {
    hold.sub.removeAllListeners();

    // Exit early when the hold is already forgotten
    if (!holds.includes(hold)) {
      return;
    }

    return holds.splice(holds.indexOf(hold), 1);
  };

  // Stop the service when there are no more listeners
  emitter.on('removeListener', () => {
    // Exit early when there are still listeners on an event
    if (!!sumOf(events.map(n => emitter.listenerCount(n)))) {
      return;
    }

    return service.stop({});
  });

  const sub = subscribeToInvoice({id: args.id, lnd: args.lnd});

  sub.on('invoice_updated', invoice => {
    if (!invoice.is_canceled) {
      return;
    }

    isClosed = true;

    holds.forEach(n => n.sub.removeAllListeners());

    return service.stop({});
  });

  // Notify when the service ends
  service.end(() => emitter.emit('end', {}));

  // Basic trade description
  const basicTradeRecords = [
    idRecord(args.id),
    descRecord(utf8AsHex(args.description || chanDescription(args.channel))),
  ];

  const requestType = (() => {
    // Exit early when the trade is a channel sale
    if (!!args.channel) {
      return serviceTypeRequestChannelSale;
    }

    return serviceTypeRequestTrades;
  })();

  // Wait for a request for the open trade
  service.request({type: requestType}, (req, res) => {
    const {failure, success} = res;
    const requestTradeId = findIdRecord(req.records);

    // Exit early when the trade requested is unrelated
    if (!!requestTradeId && requestTradeId.value !== args.id) {
      return;
    }

    const requestIdRecord = findRequestIdRecord(req.records);

    // A trade request either is for a specific trade or has a pingback id
    if (!requestTradeId && !requestIdRecord) {
      return emitter.emit('failure', [400, 'ExpectedRequestTradeOrRequestId']);
    }

    // Exit early when the trade is expired
    if (args.expires_at < new Date().toISOString()) {
      service.stop({});

      return;
    }

    // Exit early and ping peer with trade when this is an open ended query
    if (!requestTradeId) {
      emitter.emit('details', {to: req.from});

      const reqIdRecord = {type: idBackType, value: requestIdRecord.value};

      const records = [].concat(basicTradeRecords).concat(reqIdRecord);

      return getInvoice({id: args.id, lnd: args.lnd}, (err, res) => {
        if (!!err || !!res.is_canceled) {
          return;
        }

        const receiveType = (() => {
          // Exit early when the trade is a channel sale
          if (!!args.channel) {
            return serviceTypeReceiveChannelSale;
          }

          return serviceTypeReceiveTrades;
        })();

        // Ping the node with trade details
        return makePeerRequest({
          records,
          lnd: args.lnd,
          timeout: postOpenTradeTimeoutMs,
          to: req.from,
          type: receiveType,
        },
        err => {
          if (!!err) {
            failure([503, 'FailedToDeliverTradeInfo']);

            return emitter.emit(
              'failure',
              [503, 'FailedToDeliverTradeInfo', {err}]
            );
          }

          return success({});
        });
      });
    }

    // Answer with a trade, when a channel that is sold can still be opened
    const answer = hold => {
      // Exit early when the trade is not a channel sale
      if (!args.channel) {
        return success({records: [hold.record]});
      }

      // One check at a time is made for a peer
      asking.add(req.from);

      return acceptsChannelOpen({
        capacity: args.channel,
        lnd: args.lnd,
        partner_public_key: req.from,
      },
      err => {
        asking.delete(req.from);

        // Exit early when the trade sold or ended during the check
        if (isClosed) {
          return failure([503, 'TradeIsNoLongerOpen']);
        }

        // Exit early when the invoice was canceled during the check
        if (!err && !holds.includes(hold)) {
          return failure([503, 'TradeIsNoLongerOpen']);
        }

        // Exit early when the peer paid during the check: the check that is
        // made of its payment decides what happens to the invoice
        if (hold.is_paid) {
          return failure([503, 'TradeRequestInProgress']);
        }

        // Exit early when the channel can be opened
        if (!err) {
          return success({records: [hold.record]});
        }

        emitter.emit('failure', [503, 'FailedOpenAttempt', {err}]);

        // The peer is not left with an invoice for a channel it cannot get
        cancelHodlInvoice({id: hold.id, lnd: args.lnd}, err => {
          // Exit early when the invoice is still open: it is kept, so that
          // it is canceled when the trade is sold
          if (!!err) {
            return;
          }

          return forget(hold);
        });

        return failure([503, 'CannotOpenChannel']);
      });
    };

    // Exit early when the trade sold or ended
    if (isClosed) {
      return failure([503, 'TradeIsNoLongerOpen']);
    }

    // Exit early when a trade is being made or checked for the peer
    if (asking.has(req.from)) {
      return failure([503, 'TradeRequestInProgress']);
    }

    const held = holds.find(n => n.from === req.from);

    // Exit early when the peer paid and its payment is being checked
    if (!!held && held.is_paid) {
      return failure([503, 'TradeRequestInProgress']);
    }

    // Exit early when the peer has a trade to pay, which it is sent again
    if (!!held) {
      return answer(held);
    }

    asking.add(req.from);

    // Make a finalized trade secret for the peer
    emitter.emit('trade', ({to: req.from}));

    // Create a trade secret for the requesting peer and return that
    return finalizeTrade({
      channel: args.channel,
      description: args.description,
      expires_at: args.expires_at,
      id: args.id,
      is_hold: true,
      lnd: args.lnd,
      price: args.price,
      request: args.request,
      secret: args.secret,
      to: req.from,
      tokens: args.tokens,
    },
    (err, res) => {
      asking.delete(req.from);

      if (!!err) {
        emitter.emit('failure', err);

        return failure([503, 'FailedToFinalizeTrade']);
      }

      // Exit early when the trade was sold or canceled in the meantime, so
      // the invoice that was made for the peer is not left open
      if (isClosed) {
        cancelHodlInvoice({id: res.id, lnd: args.lnd}, () => {});

        return failure([503, 'TradeIsNoLongerOpen']);
      }

      // Create a record for the encoded trade
      const record = {type: tradeSecretType, value: res.trade};

      // Add hold invoice to set of held invoices, only one should settle
      const sub = subscribeToInvoice({id: res.id, lnd: args.lnd});

      const hold = {record, sub, from: req.from, id: res.id};

      // Add sub to list of holds
      holds.push(hold);

      // Wait for the invoice to be paid
      sub.on('invoice_updated', updated => {
        // Exit early when the invoice is over, and the peer can ask again
        if (updated.is_canceled) {
          return forget(hold);
        }

        // Exit early when the payment is not held yet
        if (!updated.is_held) {
          return;
        }

        // Exit early when the payment is already being checked
        if (hold.is_paid) {
          return;
        }

        hold.is_paid = true;

        // Sell the trade to the peer
        const sell = () => {
          isClosed = true;

          // Do not accept any more bids
          service.stop({});

          // Stop listening to invoice events
          holds.forEach(hold => hold.sub.removeAllListeners());

          // Settle the held invoice with the preimage
          return acceptTrade({
            cancel: holds.filter(n => n.id !== hold.id).map(n => n.id),
            channel: args.channel,
            from: req.from,
            id: args.id,
            lnd: args.lnd,
            secret: res.secret,
          },
          (err, res) => {
            if (!!err) {
              return emitter.emit('failure', err);
            }

            emitter.emit('settled', {to: req.from});

            if (!!res.opening_channel) {
              emitter.emit('opening_channel', res.opening_channel);
            }

            return emitter.emit('end', {});
          });
        };

        // Exit early when there is no channel to open for the peer
        if (!args.channel) {
          return sell();
        }

        // The trade stays open for others while the channel open is checked
        return acceptsChannelOpen({
          capacity: args.channel,
          lnd: args.lnd,
          partner_public_key: req.from,
        },
        err => {
          // Exit early when the trade ended in the meantime: pay back the peer
          if (isClosed) {
            return cancelHodlInvoice({id: hold.id, lnd: args.lnd}, () => {});
          }

          // Exit early when the invoice was canceled during the check
          if (!holds.includes(hold)) {
            return;
          }

          // Exit early when the channel can be opened
          if (!err) {
            return sell();
          }

          emitter.emit('failure', [503, 'FailedOpenAttempt', {err}]);

          // Pay back the peer, and the trade stays open for the others
          return cancelHodlInvoice({id: hold.id, lnd: args.lnd}, err => {
            // Exit early when still held: a sale cancels this invoice
            if (!!err) {
              return;
            }

            return forget(hold);
          });
        });
      });

      // Return details about the trade, when a channel sale can be opened
      return answer(hold);
    });
  });

  return emitter;
};
