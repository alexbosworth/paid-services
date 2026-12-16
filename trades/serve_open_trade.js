const asyncAuto = require('async/auto');
const asyncQueue = require('async/queue');
const {getIdentity} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const cancelTradeInvoices = require('./cancel_trade_invoices');
const convertFiatAmount = require('./convert_fiat_amount');
const getRelayingPeers = require('./get_relaying_peers');
const getTradeRecord = require('./get_trade_record');
const getTradeSecrets = require('./get_trade_secrets');
const mtokensAsText = require('./mtokens_as_text');
const paymentPathsFromPeer = require('./payment_paths_from_peer');
const refusalNotes = require('./serve_refusal_notes');
const {serveMaxRestartDelayMs} = require('./constants');
const {serveRefusalQuietMs} = require('./constants');
const {serveRestartDelayMs} = require('./constants');
const serviceTradeOffer = require('./service_trade_offer');
const tradeOfferSummary = require('./trade_offer_summary');

const backoff = n => serveRestartDelayMs * 2 ** n;
const checking = 'Looking up past sales. Buyers are answered once it is done';
const countOf = secrets => secrets.filter(isUnsold).length;
const ended = 'NetworkMessagesSubscriptionEnded';
const expired = 'The offer expired';
const forSale = (n, price) => `${n} ${nounFor(n)} at ${price} each`;
const {hasOwn} = Object;
const heldNote = 'A payment held when you stop settles when you sell again';
const idleNote = () => `${noneNow}. ${whyNone}`;
const {isArray} = Array;
const isLapsed = n => !n.is_sold && !!n.is_expired;
const isPassing = err => isArray(err) && passes(err);
const isQuiet = at => !!at && now() - at < serveRefusalQuietMs;
const isRivalCancel = err => isArray(err) && messageOf(err) === rivalCancel;
const isUnsold = n => !n.is_sold && !n.is_expired;
const lapsedNote = n => `${n} ${nounFor(n)} expired unsold. ${restock}`;
const {max} = Math;
const maxWaitMs = 1000 * 60 * 60 * 24;
const messageOf = ([, message]) => message;
const {min} = Math;
const msUntil = date => new Date(date) - new Date();
const newTrade = 'Create a new trade to keep selling';
const noneLeft = () => `Nothing is left to sell. ${restock}`;
const noneNow = 'No secret can be sold right now';
const noRelay = "The peer of this trade cannot pass buyers' requests to you";
const nounFor = n => n === 1 ? 'secret' : 'secrets';
const {now} = Date;
const openNote = () => `Invoices of this trade can still be paid. ${toCancel}`;
const passes = ([code, message]) => code >= 500 && message !== ended;
const restartNote = ms => `Selling stopped. Starting again in ${ms / 1e3}s`;
const restartWait = n => min(backoff(n), serveMaxRestartDelayMs);
const restock = 'Use Add secrets in Manage Trade';
const rivalCancel = 'TradePaymentCanceledByAnotherService';
const rivalNote = () => `A payment went back to its buyer. ${twoWindows}`;
const share = 'Give the offer to buyers';
const soldOut = 'All secrets are sold. Use Add secrets in Manage Trade';
const stopWith = 'Press Ctrl+C to stop';
const toCancel = 'Enter its record in Manage Trade to cancel them';
const toFix = 'Connect to the peer and its channel, or create a new trade';
const twoWindows = 'This trade also sells in another window: stop it there';
const unsold = n => `${expired} with ${n} ${nounFor(n)} unsold. ${newTrade}`;
const waitFor = date => min(max(msUntil(date), 0), maxWaitMs);
const whyNone = 'Each one left is being paid for, or expires too soon';

/** Serve an open trade until its secrets are sold, or its offer expires

  The offer and each sale are logged. The result is given once every secret
  is sold or the offer has expired, or as an error when serving cannot go
  on. `request` is used to convert a price in a currency. A record that is
  new is shown before it is served, with the `keep_private` note about
  saving it.

  The offer is logged as soon as selling starts, and what is for sale once
  the past sales of the trade are looked up. Give `is_new` only for a trade
  that was just created, to skip that lookup, as a secret that sold before
  would be sold again.

  {
    [is_new]: <Trade Was Just Created Bool>
    [keep_private]: <Note About Saving the Record That is Shown String>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    record: <Trade Service Record Hex String>
    request: <Request Function>
    [stop_old]: <Note About Stopping the Record That Was Replaced String>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToServeOpenTrade']);
        }

        if (!args.logger) {
          return cbk([400, 'ExpectedWinstonLoggerToServeOpenTrade']);
        }

        if (!args.record) {
          return cbk([400, 'ExpectedServiceRecordToServeOpenTrade']);
        }

        if (!args.request) {
          return cbk([400, 'ExpectedRequestFunctionToServeOpenTrade']);
        }

        return cbk();
      },

      // Show a new record before anything can fail, as the trade cannot be
      // managed without it
      show: ['validate', ({}, cbk) => {
        // Exit early when the record is one that the seller has
        if (!args.keep_private) {
          return cbk();
        }

        args.logger.info({
          service_record: args.record,
          keep_private: args.keep_private,
          stop_old: args.stop_old,
        });

        return cbk();
      }],

      // Get the identity key of the node, to know where the offer starts
      getIdentity: ['show', ({}, cbk) => getIdentity({lnd: args.lnd}, cbk)],

      // Read the trade of the record, which this node made
      getTrade: ['show', ({}, cbk) => {
        return getTradeRecord({lnd: args.lnd, record: args.record}, cbk);
      }],

      // What the offer sells, its price, and when it expires
      summary: ['getTrade', ({getTrade}, cbk) => {
        try {
          const summary = tradeOfferSummary({offer: getTrade.offer});

          // An offer that expired is not answered, so it cannot be served
          if (summary.is_expired) {
            return cbk([400, 'ExpectedUnexpiredOfferToServeOpenTrade']);
          }

          return cbk(null, summary);
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // The peer that the offer starts at, when it does not start at the
      // node, as the node is one that buyers cannot find
      peer: ['getIdentity', 'summary', ({getIdentity, summary}, cbk) => {
        const id = summary.introduction_node;

        // Exit early when the offer starts at the node
        if (!id || id === getIdentity.public_key) {
          return cbk(null, {});
        }

        return cbk(null, {id});
      }],

      // Check that buyers can still reach the node through the peer
      reachable: ['peer', ({peer}, cbk) => {
        // Exit early when buyers reach the node itself
        if (!peer.id) {
          return cbk();
        }

        return getRelayingPeers({lnd: args.lnd}, (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          // Exit early when the peer can pass on requests and payments
          if (res.ids.includes(peer.id)) {
            return cbk();
          }

          // Say why the offer cannot be bought from
          args.logger.info({unreachable: noRelay, instead: toFix});

          return cbk([503, 'ExpectedPeerToReachNodeToServeOpenTrade']);
        });
      }],

      // Sell the secrets of the trade until nothing is left to sell
      serve: [
        'getTrade',
        'peer',
        'reachable',
        'summary',
        ({getTrade, peer, summary}, cbk) =>
      {
        const service = {invoices: 0, refusals: new Map(), restarts: 0};

        // Make the path to pay an invoice over, starting at the peer
        const getPaths = (request, cbk) => {
          return paymentPathsFromPeer({
            cltv_delta: request.cltv_delta,
            id: request.id,
            lnd: args.lnd,
            mtokens: request.mtokens,
            peer: peer.id,
          },
          cbk);
        };

        // What is shown is in the order it happens, before serving ends
        const events = asyncQueue((task, cbk) => task(cbk));

        // Get the secrets of the trade, or nothing when that fails
        const getSecrets = cbk => {
          return getTradeSecrets({
            lnd: args.lnd,
            record: args.record,
          },
          (err, res) => {
            if (!!err) {
              args.logger.error({err});

              return cbk();
            }

            return cbk(res.secrets);
          });
        };

        // Stop serving, one time
        const finish = err => {
          // Exit early when serving already ended
          if (!!service.is_ended) {
            return;
          }

          service.is_ended = true;

          clearTimeout(service.expiry_timer);
          clearTimeout(service.restart_timer);

          service.sub.stop({});

          return cbk(err);
        };

        // Stop serving once the offer expires, as buyers can no longer be
        // sent invoices for it. A long wait is made in steps, as a timer
        // has a longest wait
        const waitForExpiry = () => {
          // Exit early when the offer does not expire, or serving ended
          if (!summary.expires_at || !!service.is_ended) {
            return;
          }

          service.expiry_timer = setTimeout(() => {
            // Exit early when the offer has more time
            if (msUntil(summary.expires_at) > 0) {
              return waitForExpiry();
            }

            return events.push(cbk => getSecrets(secrets => {
              const count = !secrets ? undefined : countOf(secrets);

              // What is left unsold is said when it is known
              const note = !count ? `${expired}. ${newTrade}` : unsold(count);

              args.logger.info({expired: note});

              // The invoices of the trade are canceled, so that no payment
              // is held on them once selling stops
              return cancelTradeInvoices({
                created_at: getTrade.created_at,
                key: getTrade.key,
                lnd: args.lnd,
                service_id: getTrade.service_id,
              },
              (err, res) => {
                // An invoice that is not canceled can still be paid, and
                // its payment is held until the trade is managed again
                if (!!err || !!res.failed) {
                  args.logger.info({not_canceled: openNote()});
                }

                finish();

                return cbk();
              });
            }));
          },
          waitFor(summary.expires_at));
        };

        // Say that buyers are being turned away, at most once in a while
        // for each reason, so that many refusals do not fill the screen
        const refuse = message => {
          // Exit early when this is not a refusal that the seller can act on
          if (!hasOwn(refusalNotes, message)) {
            return;
          }

          const note = refusalNotes[message];

          const refusal = service.refusals.get(message) || {times: 0};

          refusal.times += 1;

          service.refusals.set(message, refusal);

          // Exit early when this refusal was said a short while ago
          if (isQuiet(refusal.said_at)) {
            return;
          }

          args.logger.info({
            turned_away: note,
            times: refusal.times,
            invoices_sent: service.invoices,
          });

          return service.refusals.set(message, {said_at: now(), times: 0});
        };

        // Serve the trade. A service that ends on a failure that can pass,
        // like LND being away during a sale, is started again after a wait,
        // and a payment that was held in the meantime is settled then
        const start = () => {
          // Only buyers that can open the secret themselves are sold to
          const sub = serviceTradeOffer({
            convert_fiat: ({amount, currency}, cbk) => {
              return convertFiatAmount({
                amount,
                currency,
                request: args.request,
              },
              cbk);
            },
            get_payment_paths: !peer.id ? undefined : getPaths,
            // A new trade has no invoices to look up, but one that is
            // started again can have them by now
            is_new: !service.sub && !!args.is_new,
            lnd: args.lnd,
            record: args.record,
          });

          service.err = undefined;
          service.sub = sub;

          sub.end(() => {
            const err = service.err || [503, 'ServiceOfOpenTradeEnded'];

            // Exit early when starting again cannot help, or serving ended
            if (!isPassing(err) || !!service.is_ended) {
              return finish(err);
            }

            const wait = restartWait(service.restarts);

            service.restarts += 1;

            args.logger.info({restarting: restartNote(wait)});

            service.restart_timer = setTimeout(start, wait);

            return;
          });

          sub.error(err => {
            // Exit early when another service of the trade canceled a
            // payment: selling goes on, and the seller is told what to do
            if (isRivalCancel(err)) {
              return args.logger.info({payment_returned: rivalNote()});
            }

            service.err = err;

            return args.logger.error({err});
          });

          // Nothing can be sold for now, so the seller is told why
          sub.idle(() => events.push(cbk => {
            service.is_started = true;

            args.logger.info({not_selling: idleNote()});

            return cbk();
          }));

          sub.invoice(() => service.invoices += 1);

          sub.invoice_error(({message}) => refuse(message));

          // Show what is for sale, now that past sales are known
          sub.start(({left}) => events.push(cbk => {
            // Exit early when the service was started again
            if (!!service.is_started) {
              service.restarts = 0;

              args.logger.info({selling_again: stopWith});

              return cbk();
            }

            service.is_started = true;

            args.logger.info({for_sale: forSale(left, summary.price)});

            return cbk();
          }));

          // Look up the secret of a sale to show what was sold
          sub.settled(({id, mtokens}) => events.push(cbk => {
            return getSecrets(secrets => {
              const sale = (secrets || []).find(n => n.sale_id === id) || {};

              // The amount is not shown when it is not known
              const received = !mtokens ? {} : mtokensAsText({mtokens});

              args.logger.info({
                sold: sale.secret,
                received: received.text,
                remaining: !secrets ? undefined : countOf(secrets),
                payment: id,
              });

              return cbk();
            });
          }));

          // Nothing is left to sell, so stop until the trade is restocked
          sub.sold(() => events.push(cbk => {
            return getSecrets(secrets => {
              // Exit early when it is not known what sold and what expired
              if (!secrets) {
                args.logger.info({nothing_left: noneLeft()});

                finish();

                return cbk();
              }

              const lapsed = secrets.filter(isLapsed).length;

              const unsoldNote = {not_sold: lapsedNote(lapsed)};

              // A secret that expired was not sold, so it is not said to be
              args.logger.info(!lapsed ? {sold_out: soldOut} : unsoldNote);

              finish();

              return cbk();
            });
          }));

          return;
        };

        // The service listens for requests from when it is started, and
        // holds them until it knows what sold already
        start();

        // The offer is in the record, so it is shown before the service
        // looks up the past sales of the trade, which can take a while
        args.logger.info({
          share,
          offer: getTrade.offer,
          expires: summary.expires_at,
          selling: stopWith,
          if_stopped: heldNote,
        });

        // Buyers wait while past sales are looked up, so that nothing is
        // sold before it is known what sold already
        if (!args.is_new) {
          args.logger.info({status: checking});
        }

        return waitForExpiry();
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
