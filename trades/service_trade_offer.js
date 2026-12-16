const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const asyncify = require('async/asyncify');
const asyncRetry = require('async/retry');
const {cancelHodlInvoice} = require('ln-service');
const {getInvoice} = require('ln-service');
const {getPublicKey} = require('ln-service');
const {parseOffer} = require('invoices');
const {settleHodlInvoice} = require('ln-service');
const {subscribeToInvoice} = require('ln-service');

const buyerDetailsOfInvoice = require('./buyer_details_of_invoice');
const {cancelRetryTimes} = require('./constants');
const {currencyInvoiceExpiryMs} = require('./constants');
const decodeTradeOfferRecord = require('./decode_trade_offer_record');
const {defaultMaxRequestsPerHour} = require('./constants');
const {defaultMaxUnpaidInvoicesPerHour} = require('./constants');
const {deliverRetryTimes} = require('./constants');
const {derivedKeyFamily} = require('./../offers');
const findTradeInvoices = require('./find_trade_invoices');
const {firstDeliverDelayMs} = require('./constants');
const {firstRecheckDelayMs} = require('./constants');
const fitPayerNote = require('./fit_payer_note');
const {getRecordKey} = require('./../service_records');
const holdInvoiceForTrade = require('./hold_invoice_for_trade');
const {invoiceExpiryMs} = require('./constants');
const {invoicePathsToFit} = require('./../offers');
const isTradeOffer = require('./is_trade_offer');
const {maxExpiryCheckDelayMs} = require('./constants');
const {maxInvoiceRequestBytes} = require('./constants');
const {maxRecheckDelayMs} = require('./constants');
const {maxWaitingRequests} = require('./constants');
const nextTradeSecret = require('./next_trade_secret');
const {offerForRequest} = require('./../offers');
const payerOfferForRequest = require('./payer_offer_for_request');
const {readRecordKeyIndex} = require('./../service_records');
const {redeliverWindowMs} = require('./constants');
const {replyInvoiceError} = require('./../offers');
const {requestKey} = require('./../offers');
const {requestsWindowMs} = require('./constants');
const sealTradeSecret = require('./seal_trade_secret');
const {serviceNetworkMessages} = require('./../network');
const {settleRetryTimes} = require('./constants');
const {sharedResult} = require('./../offers');
const {signInvoiceForRequest} = require('./../offers');
const {tlvStreamRecords} = require('./../offers');
const tradeInvoiceAmount = require('./trade_invoice_amount');
const tradeInvoicePreimage = require('./trade_invoice_preimage');
const tradeSecretId = require('./trade_secret_id');
const {typeInvoice} = require('./constants');
const {typeInvoiceError} = require('./constants');
const {typeInvoiceRequest} = require('./constants');
const {typeInvoiceRequestPayerNote} = require('./constants');
const {typeInvoiceRequestTradeSecret} = require('./constants');
const {typeInvoiceTradeSecret} = require('./constants');
const {unpaidInvoices} = require('./../offers');
const {unpaidWindowMs} = require('./constants');

const asMs = date => new Date(date).getTime();
const byteLength = hex => hex.length / 2;
const cancelWait = n => laterBy(firstRecheckDelayMs, n);
const cancelRetry = {interval: cancelWait, times: cancelRetryTimes};
const codeNotFound = 5;
const delayUntil = ms => Math.min(ms - Date.now(), maxExpiryCheckDelayMs);
const earliest = numbers => Math.min(...numbers);
const errorDetails = err => Array.isArray(err) && err[2] || {};
const errorMessage = err => Array.isArray(err) && err[1];
const expiresAt = ms => new Date(Date.now() + ms).toISOString();
const expiryMs = date => !date ? undefined : asMs(date);
const failedToCreate = 'FailedToCreateInvoice';
const failedToDeliver = 'FailedToDeliverTradeSecret';
const isExpired = offer => parseOffer({offer}).is_expired;
const isFunction = n => typeof n === 'function';
const isGone = err => lookupError(err).code === codeNotFound;
const isMtokens = n => typeof n === 'string' && /^[1-9]\d*$/.test(n);
const isPast = ms => !!ms && ms <= Date.now();
const isRecent = date => !!date && asMs(date) > Date.now() - redeliverWindowMs;
const isRefused = err => Array.isArray(err) && err[0] === 400;
const isTooLarge = err => Array.isArray(err) && err[0] === 413;
const isTradeRecord = n => n.type === typeInvoiceRequestTradeSecret;
const laterBy = (ms, n) => Math.min(ms * 2 ** n, maxRecheckDelayMs);
const lengthSignatureRecord = 66;
const lookupError = err => errorDetails(err).err || {};
const msFromNow = ms => Date.now() + ms;
const nextDelay = ms => Math.min(ms * 2, maxRecheckDelayMs);
const noteField = typeInvoiceRequestPayerNote;
const now = () => Date.now();
const payerRequiredMessage = 'TradeSecretPayerRequired';
const soldMessage = 'TradeSold';
const takenMessage = 'TradeSecretUnavailable';
const tooLarge = {is_too_large: true, message: 'InvoiceTooLarge'};
const tooLongNoteMessage = 'PayerNoteTooLong';
const tradeField = typeInvoiceRequestTradeSecret;
const uniq = items => Array.from(new Set(items));
const willExpire = n => !n.is_sold && !!n.expires_at && !isPast(n.expires_at);

/** Service requests to buy the secrets of a trade offer, each by one buyer

  The `record` is from `createTradeOffer` or `updateTradeSecrets`. When it
  is not a record of this node for a trade offer, an error is emitted and
  the service ends. To change the secrets, like to restock, stop the
  service and start it again with the record from `updateTradeSecrets`.

  Each request is sent an invoice of its own, which expires in an hour, or
  in 30 minutes for a price in a currency, which needs `convert_fiat`. The
  first payment that is held for a secret buys it, and the other invoices
  for the secret are canceled, also those of another service of the trade,
  so that a secret is sold once when two services run at once. Secrets sold
  before, and payments held while the service was stopped, are known again
  when the service starts, by looking through the invoices of the node made
  since the trade was created. Requests wait until then. Give `is_new` only
  for a trade that was just created, which has no invoices yet, to start
  without that lookup, as a secret that sold before would be sold again. A
  secret with an expiry is not sold once it has expired.

  Once every secret is sold or expired, `sold` is emitted, and requests are
  sent the invoice error `TradeSold` until the service is stopped.

  A buyer that says it can open the secret, like `buyTradeSecret`, opens it
  from the paid invoice. The service never pays anyone on its own. Give
  `deliver` to also sell to regular buyers that give a bLIP 42 payer offer,
  and `is_note_acceptable` to also sell to regular buyers whose payer note
  is a way to reach them, like a contact handle. Once the payment of such a
  buyer is settled, `deliver` is given the secret, and the payer offer or
  note to send it to. Other requests are sent the invoice error
  `TradeSecretPayerRequired`, or `note_hint` when notes are accepted.

  Delivery is tried again when it fails, and the sales of the last day are
  given to `deliver` again when the service starts, in case delivery was
  cut short, so `deliver` can be given a sale more than once.

  Invoices have one blinded payment path that starts at this node, padded
  out with dummy hops, so an invoice shows the identity of this node. To
  keep it private, give `get_payment_paths` to make paths that start at
  another node, ending at this node with the given `id` as the final hop
  path id.

  A listener that throws does not stop the service.

  {
    [convert_fiat]: <Convert Fiat Function> ({amount, currency}, cbk) => {}
    [deliver]: <Deliver Secret Function> ({id, secret}, cbk) => {}
    [get_payment_paths]: <Get Payment Paths Function>
    [is_new]: <Trade Was Just Created And Has No Invoices Bool>
    [is_note_acceptable]: <Is Note Acceptable Function> ({note}, cbk) => {}
    lnd: <Authenticated LND API Object>
    [note_hint]: <Payer Note Needed Invoice Error Message String>
    record: <Service Record Hex String>
  }

  @throws
  <Error>

  @returns
  {
    delivered: <Add a Secret Delivered Listener Function>
    end: <Add a Service Ended Listener Function>
    error: <Add an Error Listener Function>
    idle: <Add a Nothing to Sell For Now Listener Function>
    invoice: <Add an Invoice Sent Listener Function>
    invoice_error: <Add an Invoice Error Sent Listener Function>
    settled: <Add a Trade Sold Now Listener Function>
    sold: <Add a Nothing Left to Sell Listener Function>
    start: <Add a Service Started Listener Function>
    stop: <Stop Servicing Function> ({}) => {}
  }

    convert_fiat:
    {
      amount: <Amount in Currency Minor Units Number>
      currency: <ISO 4217 Currency Code String>
    }

    @returns via cbk
    {
      mtokens: <Millitokens String>
    }

    delivered:
    @returns via cbk
    {
      id: <Payment Hash Hex String>
      [offer]: <BOLT 12 Buyer Payer Offer String>
      [payer_note]: <Buyer Payer Note String>
    }

    deliver:
    {
      [contact_secret]: <bLIP 42 Contact Secret of Buyer Hex String>
      id: <Settled Payment Hash Hex String>
      [note]: <Buyer Payer Note String>
      [offer]: <BOLT 12 Buyer Payer Offer String>
      secret: <Sold Trade Secret String>
    }

    @returns via cbk
    {}

    get_payment_paths:
    {
      cltv_delta: <Final CLTV Delta Of Invoice Number>
      id: <Invoice Payment Address As Final Hop Path Id Hex String>
      mtokens: <Invoice Amount Millitokens String>
    }

    @returns via cbk
    {
      paths: [{
        base_fee_mtokens: <Accumulated Base Fee Millitokens String>
        cltv_delta: <Accumulated CLTV Expiry Delta Number>
        fee_rate: <Accumulated Fee Rate Millitokens Per Million Number>
        hops: [{
          encrypted_data: <Encrypted Recipient Data Hex String>
          relay_key: <Blinded Relaying Node Public Key Hex String>
        }]
        introduction_node: <Introduction Node Public Key Hex String>
        key: <First Hop Path Key Public Key Hex String>
        max_htlc_mtokens: <Maximum HTLC Millitokens String>
        min_htlc_mtokens: <Minimum HTLC Millitokens String>
      }]
    }

    is_note_acceptable:
    {
      note: <Buyer Payer Note String>
    }

    @returns via cbk
    {
      is_acceptable: <Secret Can Be Delivered To the Payer Note Bool>
    }

    start:
    @returns via cbk
    {
      held: <Secrets With a Held Payment Being Settled Count Number>
      left: <Secrets Not Sold, Not Expired, With No Held Payment Count Number>
      offer: <BOLT 12 Trade Offer String>
      sold: <Secrets Sold Count Number>
    }

    idle:
    @returns via cbk
    {
      held: <Secrets With a Held Payment Being Settled Count Number>
      left: <Secrets Not Sold, Not Expired, With No Held Payment Count Number>
      offer: <BOLT 12 Trade Offer String>
      sold: <Secrets Sold Count Number>
    }

    invoice:
    @returns via cbk
    {
      expires_at: <Invoice Expires At ISO 8601 Date String>
      id: <Payment Hash Hex String>
      invoice: <BOLT 12 Invoice String>
      is_repeat: <Invoice Was Sent Again For a Repeated Request Bool>
      mtokens: <Invoice Amount Millitokens String>
      payer_id: <Buyer Payer Public Key Hex String>
    }

    invoice_error:
    @returns via cbk
    {
      [erroneous_field]: <Erroneous Request Record Type Number String>
      message: <Error Message String>
      [payer_id]: <Buyer Payer Public Key Hex String>
    }

    settled:
    @returns via cbk
    {
      id: <Payment Hash Hex String>
      [mtokens]: <Received Millitokens String>
      [payer_id]: <Buyer Payer Public Key Hex String>
      [payer_note]: <Buyer Payer Note String>
      [payer_offer]: <Buyer BOLT 12 Payer Offer String>
    }

    sold:
    @returns via cbk
    {}
*/
module.exports = args => {
  if (!!args.convert_fiat && !isFunction(args.convert_fiat)) {
    throw new Error('ExpectedConvertFiatFunctionToServiceTradeOffer');
  }

  if (!!args.deliver && !isFunction(args.deliver)) {
    throw new Error('ExpectedDeliverFunctionToServiceTradeOffer');
  }

  if (!!args.get_payment_paths && !isFunction(args.get_payment_paths)) {
    throw new Error('ExpectedPaymentPathsFunctionToServiceTradeOffer');
  }

  if (!!args.is_note_acceptable && !isFunction(args.is_note_acceptable)) {
    throw new Error('ExpectedIsNoteAcceptableFunctionToServiceTradeOffer');
  }

  // A note that is a way to deliver the secret is delivered to by the caller
  if (!!args.is_note_acceptable && !args.deliver) {
    throw new Error('ExpectedDeliverFunctionToDeliverToPayerNotes');
  }

  if (!args.lnd) {
    throw new Error('ExpectedLndToServiceTradeOffer');
  }

  if (!!args.note_hint && typeof args.note_hint !== 'string') {
    throw new Error('ExpectedNoteHintStringToServiceTradeOffer');
  }

  if (!args.record || typeof args.record !== 'string') {
    throw new Error('ExpectedTradeRecordToServiceTradeOffer');
  }

  // Payment hashes of the invoices that are being canceled
  const canceling = new Set();
  // Invoices of the trade that can be paid, by payment hash
  const invoices = new Map();
  // Secret ids of the invoices being made
  const making = [];
  // The ids of the secrets to sell, in the order of the round
  const order = [];
  // Requests that have invoices, by request key
  const pending = new Map();
  // Secrets to sell, by secret id
  const secrets = new Map();
  // Timers to check invoices again after their subscriptions were lost
  const timers = new Set();
  const service = {
    delivered: () => {},
    end: () => {},
    error: () => {},
    idle: () => {},
    invoice: () => {},
    invoice_error: () => {},
    settled: () => {},
    sold: () => {},
    start: () => {},
  };
  const waiting = [];

  let answeredCount = 0;
  let isChecked = false;
  let isSoldOut = false;
  let isStopped = false;
  // The position in the round of the secret chosen last
  let round = -1;
  let state;

  const messages = serviceNetworkMessages({lnd: args.lnd});

  // Tell a listener about an event apart from the code that found it, so
  // that a listener that throws cannot stop the service or crash it
  const emit = (eventName, details) => process.nextTick(() => {
    try {
      return service[eventName](details);
    } catch (err) {
      // Exit early when the error listener threw, as it cannot be told
      if (eventName === 'error') {
        return;
      }

      return emit('error', [
        500,
        'UnexpectedErrorInListener',
        {err, event: eventName},
      ]);
    }
  });

  // Stop listening for requests and for payments
  const stopListening = () => {
    isStopped = true;

    invoices.forEach(n => !!n.sub && n.sub.removeAllListeners());

    // Invoices are not checked again once the service stops
    timers.forEach(timer => clearTimeout(timer));

    return messages.stop({});
  };

  // Stop servicing the offer
  const finish = () => {
    // Exit early when the service was already stopped
    if (isStopped) {
      return;
    }

    stopListening();

    return emit('end');
  };

  // Stop servicing the offer when there is a problem
  const failed = err => {
    // Exit early when the service was already stopped
    if (isStopped) {
      return;
    }

    emit('error', err);

    return finish();
  };

  // Call a function, telling the error listener when it throws, so that an
  // unexpected failure handling a request is an error, and is not thrown
  const guard = fn => (...results) => {
    // Exit early when the service stopped, so that nothing more is sent
    if (isStopped) {
      return;
    }

    try {
      return fn(...results);
    } catch (err) {
      return emit('error', [503, 'FailedToHandleRequest', {err}]);
    }
  };

  // An invoice is no longer being canceled: the caller is told that nothing
  // is left to sell once no invoice is, as a caller that stops then would
  // leave a payment held on an invoice that was still to be canceled
  const canceled = id => {
    canceling.delete(id);

    return noteWhenSold();
  };

  // Cancel a hold invoice again after a wait, waiting longer each time it
  // fails, so that a payment is not left held on an invoice that is not sold
  const cancelAgain = ({delay, id, tries}) => {
    const timer = setTimeout(guard(() => {
      timers.delete(timer);

      return cancelHodlInvoice({id, lnd: args.lnd}, guard(err => {
        // Exit early when the invoice was canceled
        if (!err) {
          return canceled(id);
        }

        // Exit early when canceling failed every time
        if (tries === cancelRetryTimes) {
          emit('error', [503, 'FailedToCancelTradeInvoice', {err, id}]);

          return canceled(id);
        }

        return cancelAgain({id, delay: nextDelay(delay), tries: tries + 1});
      }));
    }),
    delay);

    return timers.add(timer);
  };

  // Cancel hold invoices of the trade, so that their payments fail back
  const cancel = (ids, cbk) => {
    ids.forEach(id => canceling.add(id));

    return asyncEach(ids, (id, cbk) => {
      return cancelHodlInvoice({id, lnd: args.lnd}, err => {
        // An invoice that cannot be canceled is not sold, and it is canceled
        // again later: a sale does not wait for it
        if (!!err && !isStopped) {
          cancelAgain({id, delay: firstRecheckDelayMs, tries: 2});

          return cbk();
        }

        // Exit early when the service stopped, as nobody is told anything
        if (isStopped) {
          return cbk();
        }

        canceled(id);

        return cbk();
      });
    },
    cbk);
  };

  // A secret can be sold when it is given, and it is not sold or being sold
  const isAvailable = id => secrets.has(id) && !secrets.get(id).sale_id;

  // Stop watching an invoice that can no longer be paid. Its request is
  // forgotten, so that it is sent a new invoice when it is sent again, and
  // it no longer counts as unpaid when the secret of the invoice was sold
  const release = id => {
    const invoice = invoices.get(id);

    invoices.delete(id);

    // Exit early when the invoice was not watched for a request
    if (!invoice || !invoice.key) {
      return;
    }

    const entry = pending.get(invoice.key);

    // Exit early when the request was sent another invoice since
    if (!entry || entry.id !== id) {
      return;
    }

    pending.delete(invoice.key);

    // Exit early when the invoice expired, as it counts until its hour ends
    if (isAvailable(invoice.secret_id)) {
      return;
    }

    return state.unpaid.free({key: invoice.key});
  };

  // A secret expires by a time when it has an expiry that is not after it
  const expiresBy = (id, ms) => {
    const expiry = secrets.get(id).expires_at;

    return !!expiry && expiry <= ms;
  };

  // A secret can go in an invoice when it is for sale until the invoice
  // expires
  const isForSaleUntil = (id, ms) => isAvailable(id) && !expiresBy(id, ms);

  // Invoices for a price in a currency expire sooner
  const invoiceLifetimeMs = () => {
    // Exit early when the price is in millitokens
    if (!state.price.currency) {
      return invoiceExpiryMs;
    }

    return currencyInvoiceExpiryMs;
  };

  // Nothing can be sold now when no secret can go in a new invoice
  const isNoneLeft = () => {
    const until = msFromNow(invoiceLifetimeMs());

    return !order.some(id => isForSaleUntil(id, until));
  };

  // The trade is over when every secret is sold, or expired and not being
  // sold
  const isOver = () => order.every(id => {
    const secret = secrets.get(id);

    return !!secret.is_sold || (isPast(secret.expires_at) && !secret.sale_id);
  });

  // Count the secrets that sold, that have a held payment being settled, and
  // that are left to sell
  const tally = () => {
    const all = order.map(id => secrets.get(id));

    const sold = all.filter(n => !!n.is_sold);

    const unsold = all.filter(n => !n.is_sold);

    const held = unsold.filter(n => !!n.sale_id);

    const left = unsold.filter(n => !n.sale_id && !isPast(n.expires_at));

    return {held: held.length, left: left.length, sold: sold.length};
  };

  // Count the invoices for a secret, including the ones being made
  const openFor = id => {
    const open = [];

    invoices.forEach(n => n.secret_id === id && open.push(n));

    const beingMade = making.filter(n => n === id);

    return open.length + beingMade.length;
  };

  // Choose the secret for a new invoice by round robin, from the secrets
  // that are for sale until the invoice expires
  const chooseSecret = untilMs => {
    const chosen = nextTradeSecret({
      after: round,
      secrets: order.map(id => ({
        id,
        is_available: isForSaleUntil(id, untilMs),
        open: openFor(id),
      })),
    });

    // Exit early when there is no secret to choose
    if (!chosen.id) {
      return {};
    }

    round = chosen.position;

    return {id: chosen.id};
  };

  // Give a sold secret to the caller to deliver to its buyer, as the
  // service never pays anyone on its own
  const deliver = (sale, cbk) => {
    // Exit early when there is no way to deliver the secret, like after a
    // restart without a deliver function
    if (!args.deliver) {
      return cbk([400, 'ExpectedDeliverFunctionToDeliverTradeSecret']);
    }

    try {
      return args.deliver(sale, err => cbk(err));
    } catch (err) {
      return cbk(err);
    }
  };

  // Tell the caller once nothing is left to sell, as requests are then
  // answered with TradeSold until the service is stopped
  const noteWhenSold = () => {
    // Exit early when a secret is left to sell, or the caller was told
    if (!isOver() || isSoldOut) {
      return;
    }

    // Exit early when an invoice is still being canceled: the caller is told
    // once it was canceled, or could not be
    if (!!canceling.size) {
      return;
    }

    isSoldOut = true;

    return emit('sold', {});
  };

  // Deliver a sold secret to its buyer, waiting longer each time it fails
  const deliverSale = sale => {
    let tries = 0;

    const attempt = delayMs => deliver(sale, guard(err => {
      tries += 1;

      // Exit early when the secret was delivered
      if (!err) {
        return emit('delivered', {
          id: sale.id,
          offer: sale.offer,
          payer_note: sale.note,
        });
      }

      // Exit early when delivering failed every time
      if (tries === deliverRetryTimes) {
        return emit('error', [503, failedToDeliver, {err, id: sale.id}]);
      }

      const timer = setTimeout(guard(() => {
        timers.delete(timer);

        return attempt(nextDelay(delayMs));
      }),
      delayMs);

      return timers.add(timer);
    }));

    return attempt(firstDeliverDelayMs);
  };

  // Open the buyer details that are sealed in the memo of an invoice
  const buyerOf = invoice => buyerDetailsOfInvoice({
    invoice,
    key: state.key,
    service_id: state.service_id,
  });

  // A buyer that the secret is sent to after it pays cannot be sold to
  // without a way to send the secret, like when the invoice was made by a
  // service of the trade that had one
  const isUndelivered = invoice => {
    const buyer = buyerOf(invoice);

    const isSent = !!buyer.payer_offer || !!buyer.is_note_delivery;

    return !args.deliver && isSent;
  };

  // Tell of a sale on an invoice that this service does not watch, like one
  // that another service of the trade made, and send its secret
  const soldOn = ({sale, text}) => {
    const buyer = buyerOf(sale);

    emit('settled', {
      id: sale.id,
      mtokens: sale.held_mtokens,
      payer_id: buyer.payer_id,
      payer_note: buyer.note,
      payer_offer: buyer.payer_offer,
    });

    // Exit early when the buyer opens the secret itself
    if (!buyer.payer_offer && !buyer.is_note_delivery) {
      return;
    }

    return deliverSale({
      contact_secret: buyer.contact_secret,
      id: sale.id,
      note: buyer.note,
      offer: buyer.payer_offer,
      secret: text,
    });
  };

  // The payment preimage of an invoice of the trade
  const preimageOf = ({nonce}) => tradeInvoicePreimage({
    nonce,
    key: state.key,
    service_id: state.service_id,
  })
  .preimage;

  // Sell a secret to the payment that is held on an invoice for it
  const sell = ({id, mtokens}) => {
    const invoice = invoices.get(id);

    // Exit early and cancel a payment held on an invoice that is not watched
    if (!invoice) {
      return cancel([id], () => {});
    }

    const secret = secrets.get(invoice.secret_id);

    // Exit early when the sale is told about again
    if (secret.sale_id === id) {
      return;
    }

    // Exit early and cancel a payment held after the secret was sold
    if (!!secret.sale_id) {
      return cancel([id], () => {});
    }

    // Exit early and cancel a payment held after the secret expired
    if (isPast(secret.expires_at)) {
      return cancel([id], () => {});
    }

    secret.sale_id = id;

    // The other invoices for the secret that this service made
    const others = [];

    invoices.forEach((n, otherId) => {
      // Invoices for other secrets can still be paid
      if (otherId === id || n.secret_id !== invoice.secret_id) {
        return;
      }

      return others.push(otherId);
    });

    return asyncAuto({
      // Find the invoices for the secret in LND, as another service of the
      // trade, like one that was not stopped when the secrets of the trade
      // were changed, can have made invoices for the secret
      findRivals: cbk => {
        // A lookup that fails is tried again, waiting longer each time
        return asyncRetry(cancelRetry, cbk => {
          return findTradeInvoices({
            created_at: state.created_at,
            key: state.key,
            lnd: args.lnd,
            service_id: state.service_id,
          },
          cbk);
        },
        (err, res) => {
          if (!!err) {
            return cbk([503, 'FailedToFindInvoicesOfTradeSecret', {err, id}]);
          }

          return cbk(null, res.invoices.filter(n => {
            return n.id !== id && n.secret_id === invoice.secret_id;
          }));
        });
      },

      // The sale of the secret on another invoice, when there is one, the
      // invoice to settle, and the other invoices for the secret that can
      // still be paid
      rivals: ['findRivals', ({findRivals}, cbk) => {
        const open = findRivals.filter(n => !n.is_canceled && !n.is_confirmed);
        const sale = findRivals.find(n => n.is_confirmed) || {};

        // Payments held on other invoices of this service are canceled, as
        // the first payment that this service is told of is the one it sells.
        // A payment whose secret could not be sent is never the one to settle
        const held = open
          .filter(n => n.is_held && !invoices.has(n.id) && !isUndelivered(n))
          .map(n => n.id);

        // When payments are held on invoices of more than one service of the
        // trade, every service settles the same one, the first by its id,
        // so that the services do not cancel the payments of each other
        const [first] = held.concat(id).sort();

        const [winner] = open.filter(n => n.id === first);

        const ids = open.map(n => n.id).concat(others).concat(id);

        try {
          return cbk(null, {
            open: uniq(ids).filter(n => n !== first),
            winner,
            preimage: !winner ? invoice.preimage : preimageOf(winner),
            sale_id: sale.id,
            settle_id: first,
          });
        } catch (err) {
          return cbk([503, 'FailedToDeriveTradeInvoicePreimage', {err, id}]);
        }
      }],

      // Cancel the other invoices first, so that their payments fail back
      // before the sale settles, and nothing settles when one stays open.
      // An invoice that is canceled can never settle, so when two services
      // sell the secret at once, at most one of their invoices settles
      cancelOthers: ['rivals', ({rivals}, cbk) => {
        // Exit early when the secret was sold on another invoice
        if (!!rivals.sale_id) {
          return cbk();
        }

        return asyncEach(rivals.open, (other, cbk) => {
          // A cancel that fails is tried again, waiting longer each time
          return asyncRetry(cancelRetry, cbk => {
            return cancelHodlInvoice({id: other, lnd: args.lnd}, err => {
              // Exit early when LND no longer has the invoice to be paid
              if (!err || isGone(err)) {
                return cbk();
              }

              return cbk(err);
            });
          },
          err => {
            if (!!err) {
              const failure = {err, id: other};

              return cbk([503, 'FailedToCancelTradeInvoice', failure]);
            }

            return cbk();
          });
        },
        cbk);
      }],

      // Settle the held payment
      settle: ['cancelOthers', 'rivals', ({rivals}, cbk) => {
        // Exit early when the secret was sold on another invoice
        if (!!rivals.sale_id) {
          return cbk();
        }

        return asyncRetry(settleRetryTimes, cbk => {
          return settleHodlInvoice({
            lnd: args.lnd,
            secret: rivals.preimage,
          },
          cbk);
        },
        err => {
          // Exit early when the held payment was settled
          if (!err) {
            return cbk(null, {is_settled: true});
          }

          const settled = rivals.settle_id;

          return getInvoice({id: settled, lnd: args.lnd}, (lookupErr, res) => {
            // Another service of the trade that watches the invoice can have
            // settled the payment first, and then the secret was sold
            if (!lookupErr && !!res.is_confirmed) {
              return cbk(null, {is_settled: true});
            }

            // Another service of the trade can have canceled the invoice,
            // when it did not see the payment that was held on it
            if (!lookupErr && !!res.is_canceled) {
              return cbk(null, {is_lost: true});
            }

            return cbk([503, 'FailedToSettleTradePayment', {err, id}]);
          });
        });
      }],

      // Find out if the secret was sold on another invoice, when the
      // payment to settle was canceled by another service of the trade
      recover: ['settle', ({settle}, cbk) => {
        // Exit early when the payment was settled, or the secret was sold
        if (!settle || !settle.is_lost) {
          return cbk(null, {});
        }

        return asyncRetry(cancelRetry, cbk => {
          return findTradeInvoices({
            created_at: state.created_at,
            key: state.key,
            lnd: args.lnd,
            service_id: state.service_id,
          },
          cbk);
        },
        (err, res) => {
          if (!!err) {
            return cbk([503, 'FailedToFindInvoicesOfTradeSecret', {err, id}]);
          }

          const [sale] = res.invoices.filter(n => {
            return n.is_confirmed && n.secret_id === invoice.secret_id;
          });

          return cbk(null, {sale_id: !sale ? undefined : sale.id});
        });
      }],
    },
    (err, res) => {
      // Exit early when the sale failed: the service stops, and a payment
      // that is still held is sold when the service is started again
      if (!!err) {
        return failed(err);
      }

      const isLost = !!res.settle && !!res.settle.is_lost;
      const isSettled = !!res.settle && !!res.settle.is_settled;
      const settled = res.rivals.settle_id;

      // The payment of another service was settled here when it was the
      // first. Nothing was settled here when the secret had sold before
      const elsewhere = settled !== id && isSettled ? settled : undefined;

      const saleId = res.rivals.sale_id || res.recover.sale_id || elsewhere;

      // Exit early when the secret was sold on another invoice: the payments
      // that are held for it are failed back, and the secret is not sold
      // again
      if (!!saleId) {
        const unsold = res.rivals.open.concat(settled).concat(id);

        secret.is_sold = true;
        secret.sale_id = saleId;

        cancel(uniq(unsold).filter(n => n !== saleId), () => {});

        // A payment that was settled here on an invoice of another service
        // is a sale that this service tells of, and sends the secret of
        if (!!elsewhere) {
          soldOn({sale: res.rivals.winner, text: secret.secret});
        }

        return noteWhenSold();
      }

      // Exit early when another service of the trade canceled the payment
      // and nothing was sold: the payment failed back to the buyer, and the
      // secret is for sale again
      if (isLost) {
        secret.sale_id = undefined;

        invoice.sub.removeAllListeners();
        release(id);

        const lost = [503, 'TradePaymentCanceledByAnotherService', {id}];

        return emit('error', lost);
      }

      secret.is_sold = true;

      // The sold invoice is no longer watched, and is no longer unpaid
      invoice.sub.removeAllListeners();
      release(id);

      emit('settled', {
        id,
        mtokens,
        payer_id: invoice.payer_id,
        payer_note: invoice.payer_note,
        payer_offer: invoice.payer_offer,
      });

      // The secret is sent once the payment is settled, so that the buyer
      // cannot get the secret and then have its payment fail back
      if (!!invoice.payer_offer || !!invoice.is_note_delivery) {
        deliverSale({
          id,
          contact_secret: invoice.payer_contact_secret,
          note: invoice.payer_note,
          offer: invoice.payer_offer,
          secret: secret.secret,
        });
      }

      return noteWhenSold();
    });
  };

  // Check the trade again when its next secret expires, so that the caller
  // is told once every secret is sold or expired
  const checkExpiries = () => {
    // Exit early when the service stopped
    if (isStopped) {
      return;
    }

    // Exit early when nothing is left to sell
    if (isOver()) {
      return noteWhenSold();
    }

    const left = order.map(id => secrets.get(id)).filter(willExpire);

    // Exit early when the secrets left to sell do not expire
    if (!left.length) {
      return;
    }

    const next = earliest(left.map(n => n.expires_at));

    // A long wait is made in steps, as a timer has a longest wait
    const timer = setTimeout(guard(() => {
      timers.delete(timer);

      return checkExpiries();
    }),
    delayUntil(next));

    // Waiting for an expiry alone does not keep the process running
    timer.unref();

    return timers.add(timer);
  };

  // Watch an invoice of the trade for a payment that is held
  const watch = watched => {
    const {id} = watched;

    const sub = subscribeToInvoice({id, lnd: args.lnd});

    invoices.set(id, {
      sub,
      is_note_delivery: !!watched.is_note_delivery,
      key: watched.key,
      payer_contact_secret: watched.payer_contact_secret,
      payer_id: watched.payer_id,
      payer_note: watched.payer_note,
      payer_offer: watched.payer_offer,
      preimage: watched.preimage,
      secret_id: watched.secret_id,
    });

    // Stop watching an invoice that can no longer be paid
    const forget = () => {
      sub.removeAllListeners();

      return release(id);
    };

    sub.on('invoice_updated', guard(invoice => {
      // Exit early when the invoice was canceled, like when it expired
      if (!!invoice.is_canceled) {
        return forget();
      }

      // Exit early when the invoice has no payment held
      if (!invoice.is_held) {
        return;
      }

      return sell({id, mtokens: invoice.held_mtokens});
    }));

    // Look the invoice up until LND answers, waiting longer each time, then
    // watch it again, or sell it when a payment was held in the meantime
    const recheck = delayMs => {
      const timer = setTimeout(guard(() => {
        timers.delete(timer);

        // Exit early when the invoice is no longer watched, like when sold
        if (!invoices.has(id)) {
          return;
        }

        return getInvoice({id, lnd: args.lnd}, guard((err, res) => {
          // Exit early when LND no longer has the invoice, like when it was
          // canceled and then deleted
          if (isGone(err)) {
            return release(id);
          }

          // LND is tried again until it can be reached
          if (!!err) {
            return recheck(nextDelay(delayMs));
          }

          // Exit early when the invoice cannot be paid
          if (!!res.is_canceled || !!res.is_confirmed) {
            return release(id);
          }

          // Exit early when the invoice is still waiting for a payment
          if (!res.is_held) {
            return watch(watched);
          }

          return sell({id, mtokens: res.held_mtokens});
        }));
      }),
      delayMs);

      timers.add(timer);
    };

    // A subscription that fails or ends, like when LND restarts, is checked
    // again, so that a payment held in the meantime is not missed
    const lost = err => {
      sub.removeAllListeners();

      emit('error', [503, 'TradeInvoiceSubscriptionFailed', {err, id}]);

      return recheck(firstRecheckDelayMs);
    };

    sub.on('end', guard(() => lost()));
    sub.on('error', guard(err => lost(err)));
  };

  // Read the record and check it before servicing requests, starting after
  // the listeners for the service have been added
  process.nextTick(() => asyncAuto({
    // Get the key the record was sealed with
    getRecordKey: cbk => {
      let index;

      try {
        index = readRecordKeyIndex({record: args.record}).index;
      } catch (err) {
        return cbk([400, err.message]);
      }

      return getRecordKey({index, lnd: args.lnd}, cbk);
    },

    // Check the record was made by this node and read it
    decode: ['getRecordKey', asyncify(({getRecordKey}) => {
      try {
        return decodeTradeOfferRecord({
          key: getRecordKey.key,
          record: args.record,
        });
      } catch (err) {
        throw [400, err.message];
      }
    })],

    // Check the offer is a trade offer, priced in a way that can be paid
    trade: ['decode', asyncify(({decode}) => {
      const trade = isTradeOffer({offer: decode.offer});

      if (!trade.is_trade_offer) {
        throw [400, 'ExpectedTradeOfferInTradeRecord'];
      }

      const offer = parseOffer({offer: decode.offer});

      // A price in a currency is converted to millitokens to be paid
      if (!!offer.currency && !args.convert_fiat) {
        throw [400, 'ExpectedConvertFiatFunctionToServiceCurrencyTrade'];
      }

      return {offer, service_id: trade.service_id};
    })],

    // Get the ids of the secrets to sell, which name them in invoice memos
    loadSecrets: [
      'decode',
      'getRecordKey',
      asyncify(({decode, getRecordKey}) =>
    {
      return decode.secrets.map(entry => ({
        expires_at: entry.expires_at,
        id: tradeSecretId({key: getRecordKey.key, secret: entry.secret}).id,
        secret: entry.secret,
      }));
    })],

    // Get the signing key of the offer
    getKey: ['decode', ({decode}, cbk) => {
      return getPublicKey({
        family: derivedKeyFamily,
        index: decode.key_index,
        lnd: args.lnd,
      },
      (err, res) => {
        if (!!err) {
          return cbk([503, 'FailedToGetTradeOfferSigningKey', {err}]);
        }

        return cbk(null, res);
      });
    }],

    // Check the signing key is the offer issuer id
    checkKey: ['getKey', 'trade', ({getKey, trade}, cbk) => {
      if (getKey.public_key !== trade.offer.issuer_id) {
        return cbk([400, 'ExpectedKeyIndexForTradeOfferIssuerId']);
      }

      return cbk();
    }],

    // Find the invoices of the trade made before, to know if it was sold
    findInvoices: [
      'checkKey',
      'decode',
      'getRecordKey',
      'trade',
      ({decode, getRecordKey, trade}, cbk) =>
    {
      // Exit early when the trade was just created, as it has no invoices
      if (!!args.is_new) {
        return cbk(null, {invoices: []});
      }

      return findTradeInvoices({
        created_at: decode.created_at,
        key: getRecordKey.key,
        lnd: args.lnd,
        service_id: trade.service_id,
      },
      cbk);
    }],

    // Keep what is needed to service requests
    state: [
      'decode',
      'getRecordKey',
      'trade',
      ({decode, getRecordKey, trade}, cbk) =>
    {
      return cbk(null, {
        // Every request to pay that is answered is counted
        answered: unpaidInvoices({
          max: decode.max_requests_per_hour || defaultMaxRequestsPerHour,
          ms: requestsWindowMs,
        }),
        created_at: decode.created_at,
        key: getRecordKey.key,
        key_index: decode.key_index,
        offer: decode.offer,
        // Requests are answered on the paths of the offer
        offers: decode.path_ids.map(id => {
          return {offer: decode.offer, path_id: id};
        }),
        price: trade.offer,
        service_id: trade.service_id,
        unpaid: unpaidInvoices({
          max: decode.max_unpaid_invoices_per_hour || (
            defaultMaxUnpaidInvoicesPerHour
          ),
          ms: unpaidWindowMs,
        }),
      });
    }],
  },
  (err, res) => {
    isChecked = true;

    // Exit early when the service stopped while the record was checked
    if (isStopped) {
      return;
    }

    if (!!err) {
      return failed(err);
    }

    state = res.state;

    // The secrets are sold in the order of the record, each one once
    res.loadSecrets.forEach(n => {
      secrets.set(n.id, {expires_at: expiryMs(n.expires_at), secret: n.secret});

      return order.push(n.id);
    });

    const found = res.findInvoices.invoices;

    // Secrets that were sold before are not sold again
    const sales = found.filter(n => n.is_confirmed && secrets.has(n.secret_id));

    sales.forEach(n => {
      secrets.get(n.secret_id).is_sold = true;
      secrets.get(n.secret_id).sale_id = n.id;
    });

    // Sales from the last day to a payer offer or a payer note are sent
    // again, in case sending was cut short when the service stopped
    const recent = sales
      .filter(n => isRecent(n.confirmed_at))
      .map(n => ({sale: n, buyer: buyerOf(n)}))
      .filter(n => !!n.buyer.payer_offer || !!n.buyer.is_note_delivery);

    recent.forEach(({buyer, sale}) => deliverSale({
      contact_secret: buyer.contact_secret,
      id: sale.id,
      note: buyer.note,
      offer: buyer.payer_offer,
      secret: secrets.get(sale.secret_id).secret,
    }));

    // Invoices made before that can still be paid
    const open = found.filter(n => !n.is_canceled && !n.is_confirmed);

    // When every secret was sold or expired, nothing is left to pay for
    const isLeft = !isOver();

    const isForSale = n => isLeft && secrets.has(n.secret_id);

    // Invoices for secrets that are no longer for sale are canceled, so that
    // nothing is sold that is no longer for sale, and so are invoices whose
    // secret could not be sent, so that their payments go back
    const dropped = open.filter(n => !isForSale(n) || isUndelivered(n));

    cancel(dropped.map(n => n.id), () => {});

    const kept = open.filter(n => isForSale(n) && !isUndelivered(n));

    // The invoices for secrets in the record are watched, with their preimages
    kept.forEach(n => {
      const {preimage} = tradeInvoicePreimage({
        key: state.key,
        nonce: n.nonce,
        service_id: state.service_id,
      });

      const buyer = buyerOf(n);

      return watch({
        preimage,
        id: n.id,
        is_note_delivery: buyer.is_note_delivery,
        payer_contact_secret: buyer.contact_secret,
        payer_id: buyer.payer_id,
        payer_note: buyer.note,
        payer_offer: buyer.payer_offer,
        secret_id: n.secret_id,
      });
    });

    const held = kept.filter(n => n.is_held);

    // Payments that were held while the service was stopped are sold
    held.forEach(n => sell({id: n.id, mtokens: n.held_mtokens}));

    // Exit early when a listener stopped the service
    if (isStopped) {
      return;
    }

    // The caller is told once every secret is sold or expired
    checkExpiries();

    // Exit early when a listener stopped the service
    if (isStopped) {
      return;
    }

    // What sold and what is left is known now, after the lookup
    const started = {...tally(), offer: state.offer};

    // The offer can be shown again when there is a secret to put in invoices
    if (!isNoneLeft()) {
      emit('start', started);
    }

    // The caller is told when nothing is for sale for now, and the trade is
    // not over: every secret left is being paid for, or expires too soon
    // to go in a new invoice
    if (isNoneLeft() && !isOver()) {
      emit('idle', started);
    }

    // Requests that arrived while the record was checked are handled now
    return process.nextTick(() => {
      return waiting.splice(0).forEach(handle => handle());
    });
  }));

  messages.end(() => failed([503, 'NetworkMessagesSubscriptionEnded']));
  messages.error(err => emit('error', err));

  // Convert the price of the trade to millitokens when it is in a currency
  const convertPrice = cbk => {
    // Exit early when the price is in millitokens
    if (!state.price.currency) {
      return cbk(null, {});
    }

    return args.convert_fiat({
      amount: Number(state.price.amount),
      currency: state.price.currency,
    },
    (err, res) => {
      if (!!err) {
        return cbk([503, 'FailedToConvertTradePrice', {err}]);
      }

      if (!res || !isMtokens(res.mtokens)) {
        return cbk([503, 'ExpectedConvertedMillitokensForTradePrice']);
      }

      return cbk(null, {mtokens: res.mtokens});
    });
  };

  // Make the hold invoice for a request, priced at the price of the trade
  const makeInvoice = (request, buyer, cbk) => {
    return convertPrice((err, res) => {
      if (!!err) {
        return cbk(err);
      }

      const amount = tradeInvoiceAmount({
        converted_mtokens: res.mtokens,
        offer_mtokens: state.price.mtokens,
        request_mtokens: request.mtokens,
      });

      // Exit early when the request is for too little
      if (!!amount.error) {
        return cbk([400, amount.error.message, amount.error]);
      }

      const expires = expiresAt(invoiceLifetimeMs());

      // The secret of the invoice is for sale until the invoice expires
      const chosen = chooseSecret(asMs(expires));

      // Exit early when every secret is sold, or being sold
      if (!chosen.id) {
        return cbk([400, soldMessage]);
      }

      // The secret is counted for the invoice while the invoice is made
      making.push(chosen.id);

      return holdInvoiceForTrade({
        buyer,
        expires_at: expires,
        get_payment_paths: args.get_payment_paths,
        key: state.key,
        lnd: args.lnd,
        mtokens: amount.mtokens,
        secret_id: chosen.id,
        service_id: state.service_id,
      },
      (err, res) => {
        const index = making.indexOf(chosen.id);

        // The invoice is made, so it no longer counts as being made
        making.splice(index, 1);

        if (!!err) {
          return cbk(err);
        }

        return cbk(null, {...res, secret_id: chosen.id});
      });
    });
  };

  // Handle an invoice request received for the offer
  const handleRequest = incoming => {
    const {received} = incoming;

    // Exit early when there is no way to send back an invoice
    if (!incoming.reply) {
      return;
    }

    // Exit early when the offer expired, as an expired offer is not answered
    if (isExpired(state.offer)) {
      return;
    }

    const {error, request} = offerForRequest({
      offers: state.offers,
      path_id: received.path_id,
      value: received.value,
    });

    // Exit early when the request was not received on an offer path
    if (!error && !request) {
      return;
    }

    // Exit early when too many requests have been answered
    if (!state.answered.take({key: String(++answeredCount)})) {
      return;
    }

    // A reply is never in a larger onion message than its request
    const isRegular = !received.is_large;

    // A request of a size that is not known is answered as a regular one
    const isKnownRegular = received.is_large === false;

    const payerId = !request ? undefined : request.payer_id;

    // Send a reply over the reply path of the request
    const send = ({type, value}, cbk) => {
      return incoming.reply({type, value, is_regular: isRegular}, cbk);
    };

    // Send back an invoice error and tell the listener about it once sent
    const sendError = err => {
      const {encoded} = replyInvoiceError({
        erroneous_field: err.erroneous_field,
        is_reply_too_large: !!err.is_too_large && isKnownRegular,
        message: err.message,
        suggested_value: err.suggested_value,
      });

      return send({type: typeInvoiceError, value: encoded}, guard(sendErr => {
        if (!!sendErr) {
          return emit('error', [503, 'ErrorSendingInvoiceError', {sendErr}]);
        }

        return emit('invoice_error', {
          erroneous_field: err.erroneous_field,
          message: err.message,
          payer_id: payerId,
        });
      }));
    };

    // Exit early when every secret is sold, or being sold
    if (isNoneLeft()) {
      return sendError({message: soldMessage});
    }

    // Exit early and send back an error when the request is not valid
    if (!!error) {
      return sendError(error);
    }

    const {records} = tlvStreamRecords({encoded: received.value});

    // A buyer that can open the secret is not sent it
    const isAware = records.some(isTradeRecord);

    // The bLIP 42 payer offer of a regular buyer is a way to reach it
    const offered = payerOfferForRequest({
      records,
      networks: state.price.networks,
    });

    // A payer offer is only used when the caller delivers secrets
    const payer = !!args.deliver ? offered : {};

    // Ask the seller if the payer note of a regular buyer without a payer
    // offer is a way that the seller can deliver the secret to it
    const acceptNote = cbk => {
      // Exit early when the secret has another way to get to the buyer
      if (isAware || !!payer.offer) {
        return cbk(null, {});
      }

      // Exit early when there is no note, or the seller takes no notes
      if (!args.is_note_acceptable || !request.payer_note) {
        return cbk(null, {});
      }

      try {
        const note = request.payer_note;

        return args.is_note_acceptable({note}, (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          return cbk(null, {is_acceptable: !!res && !!res.is_acceptable});
        });
      } catch (err) {
        return cbk(err);
      }
    };

    // A seller that takes notes points the buyer at its note
    const requiredField = !args.is_note_acceptable ? tradeField : noteField;

    return acceptNote(guard((err, accepted) => {
      // A failure of the function itself is unexpected, as a note that is
      // not acceptable is told by its result
      if (!!err) {
        emit('error', [503, 'UnexpectedErrorInIsNoteAcceptable', {err}]);

        return sendError({message: failedToCreate});
      }

      // Exit early when the buyer did not say that it can open the secret, and
      // there is no way to get it to the buyer, so that a wallet that cannot
      // get the secret is never sent an invoice to pay
      if (!isAware && !payer.offer && !accepted.is_acceptable) {
        return sendError({
          erroneous_field: requiredField,
          message: args.note_hint || payerRequiredMessage,
        });
      }

      // A buyer that does not know to open the secret is sent it
      const reach = isAware ? {} : payer;

      const payerOffer = reach.offer;

      // The details of the buyer are kept with the invoice, for after a
      // restart, and its note only when the secret is sent to the buyer, as
      // a buyer that opens the secret has nothing to give in its note
      const buyer = {
        contact_secret: reach.contact_secret,
        is_note_delivery: !!accepted.is_acceptable,
        note: isAware ? undefined : request.payer_note,
        payer_id: payerId,
        payer_offer: payerOffer,
      };

      const note = fitPayerNote({...buyer, service_id: state.service_id});

      // Exit early when the note is too long to keep, suggesting a shorter one
      if (!note.is_fitting) {
        return sendError({
          erroneous_field: typeInvoiceRequestPayerNote,
          message: tooLongNoteMessage,
          suggested_value: note.suggested_value,
        });
      }

      // Exit early when the invoice would not fit in a large onion message
      if (byteLength(received.value) > maxInvoiceRequestBytes) {
        return sendError({message: 'InvoiceRequestTooLarge'});
      }

      // Get the most bytes an invoice can have in a reply to the request
      const getReplyBytes = cbk => {
        // Exit early when the reply can be in a large onion message
        if (!isRegular) {
          return cbk(null, {bytes: Infinity});
        }

        return incoming.reply_bytes({type: typeInvoice}, cbk);
      };

      return getReplyBytes(guard((err, res) => {
        if (!!err) {
          return emit('error', [503, 'FailedToGetReplySizeForInvoice', {err}]);
        }

        const {bytes} = res;

        // An invoice holds the records of its request, other than its signature
        if (byteLength(received.value) - lengthSignatureRecord > bytes) {
          return sendError(tooLarge);
        }

        const at = now();

        // Forget requests for invoices that have expired
        pending.forEach((entry, key) => {
          if (!!entry.expires_at && entry.expires_at <= at) {
            pending.delete(key);
          }
        });

        // A request that is sent again is for the same invoice
        const {key} = requestKey({encoded: received.value});

        const existing = pending.get(key);

        // Exit early when there are too many unpaid invoices
        if (!existing && !state.unpaid.take({key, now: at})) {
          return sendError({message: 'TooManyUnpaidInvoices'});
        }

        // Identical requests that arrive while the invoice is made share it
        const entry = existing || {
          invoice: sharedResult({
            start: cbk => makeInvoice(request, buyer, cbk),
          }),
          signed: {},
        };

        // Keep the request of a new invoice, and watch for its payment
        if (!existing) {
          pending.set(key, entry);

          entry.invoice.get(guard((err, res) => {
            if (!!err) {
              pending.delete(key);
              state.unpaid.free({key});

              // A request for too little is told so, and is not an error
              if (isRefused(err)) {
                return;
              }

              return emit('error', [503, 'FailedToCreateTradeInvoice', {err}]);
            }

            entry.expires_at = asMs(res.expires_at);
            entry.id = res.id;

            // Exit early and cancel an invoice for a secret that was sold while
            // the invoice was made, forgetting its request so that it is sent
            // a new invoice when it is sent again
            if (!isAvailable(res.secret_id)) {
              pending.delete(key);
              state.unpaid.free({key});

              return cancel([res.id], () => {});
            }

            return watch({
              key,
              id: res.id,
              is_note_delivery: buyer.is_note_delivery,
              payer_contact_secret: buyer.contact_secret,
              payer_id: payerId,
              payer_note: buyer.note,
              payer_offer: payerOffer,
              preimage: res.secret,
              secret_id: res.secret_id,
            });
          }));
        }

        return entry.invoice.get(guard((err, invoice) => {
          if (!!err) {
            return sendError({
              erroneous_field: errorDetails(err).erroneous_field,
              message: errorMessage(err) || failedToCreate,
              suggested_value: errorDetails(err).suggested_value,
            });
          }

          // Exit early when the secret was sold since the invoice was made
          if (!isAvailable(invoice.secret_id)) {
            return sendError({
              message: isNoneLeft() ? soldMessage : takenMessage,
            });
          }

          // The secret is sealed once to the preimage of the invoice
          entry.sealed = entry.sealed || sealTradeSecret({
            preimage: invoice.secret,
            secret: secrets.get(invoice.secret_id).secret,
          });

          const records = [{
            type: typeInvoiceTradeSecret,
            value: entry.sealed.encoded,
          }];

          const fit = invoicePathsToFit({
            bytes,
            invoice,
            records,
            request,
            paths: invoice.paths,
          });

          // Exit early when the invoice does not fit with one payment path
          if (!fit.count) {
            return sendError(tooLarge);
          }

          // An invoice is signed once for each number of paths
          const signing = entry.signed[fit.count] || sharedResult({
            start: cbk => signInvoiceForRequest({
              invoice,
              records,
              request,
              key_index: state.key_index,
              lnd: args.lnd,
              paths: invoice.paths.slice(Number(), fit.count),
            },
            cbk),
          });

          entry.signed[fit.count] = signing;

          return signing.get(guard((err, signed) => {
            if (!!err) {
              // A signature that failed can be tried again
              if (entry.signed[fit.count] === signing) {
                delete entry.signed[fit.count];
              }

              emit('error', [503, 'FailedToSignTradeInvoice', {err}]);

              return sendError({message: errorMessage(err) || failedToCreate});
            }

            const value = signed.encoded;

            return send({value, type: typeInvoice}, guard(err => {
              if (isTooLarge(err)) {
                return sendError(tooLarge);
              }

              if (!!err) {
                return emit('error', [503, 'ErrorSendingInvoice', {err}]);
              }

              return emit('invoice', {
                expires_at: signed.expires_at,
                id: signed.id,
                invoice: signed.invoice,
                is_repeat: !!existing,
                mtokens: signed.mtokens,
                payer_id: payerId,
              });
            }));
          }));
        }));
      }));
    }));
  };

  // Requests are only serviced once the record has been checked
  messages.message({type: typeInvoiceRequest}, (received, res) => {
    const handle = guard(() => {
      // Exit early when the record did not pass its checks
      if (!state) {
        return;
      }

      return handleRequest({
        received,
        reply: res.reply,
        reply_bytes: res.reply_bytes,
      });
    });

    // Exit early when too many requests wait for the record to be checked,
    // so that requests cannot pile up while the invoices are looked through
    if (!isChecked && waiting.length >= maxWaitingRequests) {
      return;
    }

    // Exit early when the record is still being checked
    if (!isChecked) {
      return waiting.push(handle);
    }

    return handle();
  });

  return {
    delivered: cbk => service.delivered = cbk,
    end: cbk => service.end = cbk,
    error: cbk => service.error = cbk,
    idle: cbk => service.idle = cbk,
    invoice: cbk => service.invoice = cbk,
    invoice_error: cbk => service.invoice_error = cbk,
    settled: cbk => service.settled = cbk,
    sold: cbk => service.sold = cbk,
    start: cbk => service.start = cbk,
    stop: ({}) => stopListening(),
  };
};
