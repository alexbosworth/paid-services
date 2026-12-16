const {createHash} = require('node:crypto');
const EventEmitter = require('node:events');
const {mock} = require('node:test');

const {blindedPathFromHops} = require('bolt04');
const {createOffer} = require('invoices');
const {createSignedInvoiceRequest} = require('invoices');
const {createSignedRequest} = require('invoices');
const {createUnsignedInvoiceRequest} = require('invoices');
const {createUnsignedRequest} = require('invoices');
const {decodeTlvStream} = require('bolt01');
const {encodeTlvStream} = require('bolt01');
const {makeInvoice} = require('mock-lnd');
const {makeLnd} = require('mock-lnd');
const {makeOnionMessage} = require('mock-lnd');
const {parseInvoice} = require('invoices');
const {parseOffer} = require('invoices');
const {pointFromScalar} = require('tiny-secp256k1');
const {sign} = require('tiny-secp256k1');

const {addServiceLabel} = require('./../../../service_records');
const decodeRecord = require('./../../../trades/decode_trade_offer_record');
const {derivedKeyFamily} = require('./../../../offers/constants');
const encodeRecord = require('./../../../trades/encode_trade_offer_record');
const network = require('./../../../network');
const openTradeSecret = require('./../../../trades/open_trade_secret');
const {recordKeyFamily} = require('./../../../service_records/constants');
const tradeConstants = require('./../../../trades/constants');
const tradeInvoicePreimage =
  require('./../../../trades/trade_invoice_preimage');
const tradeMemo = require('./../../../trades/trade_memo');
const tradeSecretId = require('./../../../trades/trade_secret_id');

const bufferAsHex = buffer => Buffer.from(buffer).toString('hex');
const contactSecretType = '2000001729';
const createdAt = '2026-11-20T00:00:00.000Z';
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const elapsedMs = start => msNow() - start;
const hexAsBuffer = hex => Buffer.from(hex, 'hex');
const identity = '031b84c5567b126440995d3ed5aaba0565d71e1834604819ff9c17f5e9d5dd078f';
const inMs = ms => new Date(Date.now() + ms).toISOString();
const isFunction = n => typeof n === 'function';
const isLoopBusy = () => process.getActiveResourcesInfo().some(isWaiting);
const isWaiting = type => type === 'Immediate' || type === 'Timeout';
const issuer = '0362c0a046dacce86ddd0343c6d3c7c79c2208ba0d9c9cf24a6d046d21d21f90f7';
const maxSettleMs = 5000;
const msNow = () => performance.now();
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const pathId = '01'.repeat(32);
const payerOfferType = '2000001731';
const peer = '02989c0b76cb563971fdc9bef31ec06c3560f3249d6ee9e5d83c57625596e05f6f';
const recordKey = '10cff2d5d00662949d667fbd2f6e6e98c1c74f91623e3ead060f3e9557de877c';
const secret = 'The cake is in the oven';
const secretIdOf = n => tradeSecretId({key: recordKey, secret: n}).id;
const serviceId = '0d'.repeat(16);
const tradeRecordType = '2000805809';
const sha256 = n => createHash('sha256').update(n).digest();
const {serviceNetworkMessages} = network;

// The stream of messages is subscribed to again quickly after it fails
mock.method(network, 'serviceNetworkMessages', args => {
  return serviceNetworkMessages({...args, delay: 1});
});

// Delivery is tried again quickly after it fails
tradeConstants.firstDeliverDelayMs = 1;

// Canceling an invoice is given up on after few tries
tradeConstants.cancelRetryTimes = 3;

// Few requests wait for the record to be checked
tradeConstants.maxWaitingRequests = 2;

const method = require('./../../../trades/service_trade_offer');

// Get the public key of a secret of 32 bytes of a number
const asKey = n => {
  return Buffer.from(pointFromScalar(Buffer.alloc(32, n))).toString('hex');
};

// The offer path to self, with a path id of 32 bytes of 0x01
const path = blindedPathFromHops({hops: [identity], id: pathId});

// Make a trade offer of the issuer of secret 5, on a path to the node
const makeOffer = args => {
  const {offer} = createOffer({
    amount: args.amount,
    currency: args.currency,
    description: args.description || 'trade',
    expires_at: args.expires_at || '2100-01-01T00:00:00.000Z',
    issuer_id: issuer,
    mtokens: !args.amount ? args.mtokens || '1000' : undefined,
    networks: ['regtest'],
    paths: [{hops: path.path, introduction_node: identity, key: path.key}],
  });

  return addServiceLabel({
    offer,
    id: serviceId,
    type: args.type || '2975068355',
    version: 1,
  })
  .offer;
};

// Make an offer of a payer of a secret number, which a secret can be paid
// back to, for an amount that the payer picks
const makePayerOffer = args => createOffer({
  description: 'payer',
  expires_at: args.expires_at || '2100-01-01T00:00:00.000Z',
  issuer_id: asKey(args.payer || 2),
  mtokens: args.mtokens,
  networks: args.networks || ['regtest'],
})
.offer;

// The bLIP 42 contact secret record of an invoice request, when there is one
const contactRecords = secret => {
  // Exit early when there is no contact secret
  if (!secret) {
    return [];
  }

  return [{type: contactSecretType, value: secret}];
};

// The bLIP 42 payer offer record of an invoice request, when there is one
const payerOfferRecords = offer => {
  // Exit early when there is no payer offer
  if (!offer) {
    return [];
  }

  return [{type: payerOfferType, value: parseOffer({offer}).encoded}];
};

// Make a signed request from a payer of a secret number to pay an offer, for
// 1000 millitokens, or without an amount when `mtokens` is null, saying that
// the payer can open the secret, unless it is a regular BOLT 12 payer, and
// with a bLIP 42 payer offer when there is one
const makeRequest = args => {
  const unsigned = createUnsignedInvoiceRequest({
    metadata: '00',
    mtokens: args.mtokens === null ? undefined : args.mtokens || '1000',
    network: 'regtest',
    offer: args.to,
    payer_id: asKey(args.payer || 2),
    payer_note: args.payer_note,
  });

  const {records} = decodeTlvStream({encoded: unsigned.encoded});

  // A payer offer is given as the TLV stream of the offer, after the contact
  // secret of the payer when there is one
  const payerOffer = contactRecords(args.contact_secret).concat(
    payerOfferRecords(args.payer_offer)
  );

  // The record that says that the payer can open the secret goes last
  const mark = !!args.is_regular ? [] : [{type: tradeRecordType, value: ''}];

  const {encoded} = encodeTlvStream({
    records: records.concat(payerOffer).concat(mark),
  });

  return createSignedInvoiceRequest({
    encoded,
    secret: Buffer.alloc(32, args.payer || 2).toString('hex'),
  })
  .encoded;
};

// The secrets of a trade service record that this node made
const secretsOf = record => {
  return decodeRecord({record, key: recordKey}).secrets.map(n => n.secret);
};

// Make an onion message with a request on the offer path, replied to over
// a path through the peer
const makeReceived = value => {
  const [hop] = path.path;

  const reply = blindedPathFromHops({hops: [peer]});

  return makeOnionMessage({
    encrypted: hop.encrypted_data,
    key: path.key,
    message: {value, type: '64'},
    reply: {inbound: reply.path, introduction_node: peer, key: reply.key},
    via: peer,
  });
};

// A secret entry of a secret, or of a secret that expires at a time, or a
// time from now
const asEntry = n => {
  // Exit early when the secret does not expire
  if (typeof n === 'string') {
    return {secret: n};
  }

  // Exit early when the secret expires at a set time
  if (!!n.expires_at) {
    return {expires_at: n.expires_at, secret: n.secret};
  }

  return {expires_at: inMs(n.expires_in_ms), secret: n.secret};
};

// Make a trade service record, as this node would make it, with secrets to
// sell, or with the secret by default, and a limit on unpaid invoices
const makeRecord = (offer, secrets, maxUnpaid) => encodeRecord({
  offer,
  created_at: createdAt,
  key: recordKey,
  key_index: 0,
  max_unpaid_invoices_per_hour: maxUnpaid,
  path_ids: [pathId],
  record_key_index: 0,
  secrets: (secrets || [secret]).map(asEntry),
}).record;

// Make the LND invoice of a hold invoice in the fake LND
const rpcInvoice = invoice => {
  const isHeld = invoice.state === 'ACCEPTED';
  const isSettled = invoice.state === 'SETTLED';

  // A held invoice has a held payment, and a settled one a settled payment
  const paid = [{is_confirmed: isSettled}].filter(() => isHeld || isSettled);

  const base = makeInvoice({is_confirmed: isSettled, payments: paid});

  return {
    ...base,
    add_index: String(invoice.add_index),
    amt_paid_msat: isHeld || isSettled ? invoice.value_msat : '0',
    amt_paid_sat: '0',
    creation_date: String(invoice.creation_date),
    expiry: '3600',
    memo: invoice.memo,
    payment_addr: hexAsBuffer(invoice.payment),
    payment_request: invoice.request,
    r_hash: hexAsBuffer(invoice.id),
    r_preimage: hexAsBuffer(invoice.preimage || ''),
    settle_date: String(invoice.settle_date || 0),
    settled: isSettled,
    state: invoice.state,
    value: '0',
    value_msat: invoice.value_msat,
  };
};

// Add hold invoices to a fake LND, kept in `invoices`, with streams of the
// updates of each invoice
const withHoldInvoices = ({cancels, invoices, lnd, lookups}) => {
  const streams = [];

  // Tell the streams of an invoice that it changed
  const update = invoice => streams
    .filter(n => n.id === invoice.id && !n.stream.is_canceled)
    .forEach(n => n.stream.emit('data', rpcInvoice(invoice)));

  lnd.invoices.addHoldInvoice = (args, cbk) => {
    // An invoice made before past invoices were looked up is counted
    if (!lookups.is_answered) {
      lookups.early += 1;
    }

    const id = bufferAsHex(args.hash);
    const payment = bufferAsHex(sha256(Buffer.concat([args.hash, args.hash])));

    const createdAt = Math.floor(Date.now() / 1e3);

    const unsigned = createUnsignedRequest({
      id,
      payment,
      cltv_delta: Number(args.cltv_expiry),
      created_at: new Date(createdAt * 1e3).toISOString(),
      description: args.memo,
      destination: identity,
      expires_at: new Date((createdAt + 3600) * 1e3).toISOString(),
      features: [{bit: 9}, {bit: 14}],
      mtokens: String(args.value_msat),
      network: 'regtest',
    });

    const signature = sign(hexAsBuffer(unsigned.hash), Buffer.alloc(32, 1));

    const {request} = createSignedRequest({
      destination: identity,
      hrp: unsigned.hrp,
      signature: bufferAsHex(Buffer.from(signature)),
      tags: unsigned.tags,
    });

    const invoice = {
      id,
      payment,
      request,
      add_index: invoices.length + 1,
      creation_date: createdAt,
      memo: args.memo,
      state: 'OPEN',
      value_msat: String(args.value_msat),
    };

    invoices.push(invoice);

    return cbk(null, {
      add_index: String(invoice.add_index),
      payment_addr: hexAsBuffer(payment),
      payment_request: request,
    });
  };

  lnd.invoices.cancelInvoice = (args, cbk) => {
    const id = bufferAsHex(args.payment_hash);

    const invoice = invoices.find(n => n.id === id);

    // Canceling fails while LND cannot cancel
    if (!!cancels.failures) {
      cancels.failures -= 1;

      return cbk({details: 'unable to cancel invoice'});
    }

    // LND can take a while to cancel an invoice
    return setTimeout(() => {
      // A settled invoice cannot be canceled
      if (!invoice || invoice.state === 'SETTLED') {
        return cbk({details: 'unable to cancel invoice'});
      }

      invoice.state = 'CANCELED';

      update(invoice);

      return cbk(null, {});
    },
    cancels.delay_ms || Number());
  };

  lnd.invoices.settleInvoice = (args, cbk) => {
    // A payment settled before past invoices were looked up is counted
    if (!lookups.is_answered) {
      lookups.early += 1;
    }

    const id = bufferAsHex(sha256(args.preimage));

    const invoice = invoices.find(n => n.id === id);

    const isHeld = !!invoice && invoice.state === 'ACCEPTED';

    // Another service of the trade can settle a held payment first
    if (isHeld && !!(cancels || {}).is_settled_first) {
      invoice.settle_date = Math.floor(Date.now() / 1e3);
      invoice.state = 'SETTLED';
    }

    // Another service of the trade can cancel a held payment first, and it
    // can have sold the secret on an invoice of its own
    if (isHeld && !!cancels.canceled_first) {
      invoice.state = 'CANCELED';

      (cancels.canceled_first.sold || []).forEach(n => invoices.push(n));
    }

    // Only a held payment can be settled
    if (!invoice || invoice.state !== 'ACCEPTED') {
      return cbk({details: 'unable to settle invoice'});
    }

    invoice.preimage = bufferAsHex(args.preimage);
    invoice.settle_date = Math.floor(Date.now() / 1e3);
    invoice.state = 'SETTLED';

    update(invoice);

    return cbk(null, {});
  };

  lnd.invoices.subscribeSingleInvoice = args => {
    const stream = makeStream();

    streams.push({stream, id: bufferAsHex(args.r_hash)});

    return stream;
  };

  // Looking up an invoice fails while LND cannot be reached, or when LND
  // does not have the invoice
  lnd.default.lookupInvoice = (args, cbk) => {
    const id = bufferAsHex(args.r_hash);

    const invoice = invoices.find(n => n.id === id);

    if (!!lookups.failures) {
      lookups.failures -= 1;

      return cbk({code: 14, details: 'connection refused'});
    }

    if (!invoice || !!lookups.is_missing) {
      return cbk({code: 5, details: 'unable to locate invoice'});
    }

    return cbk(null, rpcInvoice(invoice));
  };

  lnd.default.listInvoices = (args, cbk) => {
    lookups.listed += 1;

    // List the invoices, newest first
    const list = () => {
      const sorted = invoices.slice().reverse().map(rpcInvoice);

      lookups.is_answered = true;

      return cbk(null, {
        first_index_offset: !sorted.length ? '0' : '1',
        invoices: !args.index_offset ? sorted : [],
        last_index_offset: String(sorted.length),
      });
    };

    // Exit early when LND lists invoices at once
    if (!lookups.delay_ms) {
      return list();
    }

    // Past invoices can take a while to look up, like on a node with many
    return setTimeout(list, lookups.delay_ms);
  };

  // Payments are held on open invoices at once, as when buyers pay them,
  // and then the streams of the invoices are told
  return {
    hold: indexes => {
      const held = indexes
        .map(index => invoices[index])
        .filter(n => n.state === 'OPEN');

      held.forEach(invoice => invoice.state = 'ACCEPTED');

      return held.forEach(invoice => update(invoice));
    },
    tell: indexes => indexes.forEach(index => update(invoices[index])),
    // The streams of invoices fail, as when LND restarts, and payments can
    // be held on them while they are down, without telling anyone
    drop: ({dropped, held}) => {
      dropped.forEach(index => streams
        .filter(n => n.id === invoices[index].id && !n.stream.is_canceled)
        .forEach(n => n.stream.emit('error', {code: 14, details: 'EOF'})));

      held.forEach(index => invoices[index].state = 'ACCEPTED');
    },
  };
};

// Make a stream of invoice updates
const makeStream = () => {
  const stream = new EventEmitter();

  stream.cancel = () => stream.is_canceled = true;

  return stream;
};

// Let the service finish what it started
const settle = async start => {
  await nextTurn();

  // Exit with an error when the service does not finish its work
  if (elapsedMs(start) > maxSettleMs) {
    throw new Error('ExpectedServiceToFinishItsWork');
  }

  // Keep going while timers or callbacks are waiting to run
  if (isLoopBusy()) {
    return await settle(start);
  }
};

// Make a fake LND of the node, which signs with the issuer key of the offer
const makeTestLnd = ({cancels, invoices, lookups}) => {
  const lnd = makeLnd({
    keys: [
      {
        family: derivedKeyFamily,
        index: 0,
        secret: Buffer.alloc(32, 5).toString('hex'),
      },
      {
        family: recordKeyFamily,
        index: 0,
        secret: Buffer.alloc(32, 1).toString('hex'),
      },
    ],
    network: 'regtest',
    peers: [{public_key: peer}],
    secret: Buffer.alloc(32, 1).toString('hex'),
  });

  const {drop, hold, tell} = withHoldInvoices({
    cancels,
    invoices,
    lnd,
    lookups,
  });

  return {drop, hold, lnd, tell};
};

// Open the secret of an invoice that was sent, with the preimage that the
// node derives for it
const openSent = ({invoice, invoices}) => {
  const {id} = parseInvoice({invoice});

  const made = invoices.find(n => n.id === id);

  const {nonce} = tradeMemo({memo: made.memo, service_id: serviceId});

  const {preimage} = tradeInvoicePreimage({
    nonce,
    key: recordKey,
    service_id: serviceId,
  });

  return openTradeSecret({invoice, preimage}).secret;
};

/** Serve a trade offer with a fake LND and summarize what it did

  Each step can hold payments on invoices, by the order they were made, tell
  the streams of invoices about them again, and gives messages on the stream
  of messages.

  {
    [cancel_delay_ms]: <Wait Before LND Cancels Milliseconds Number>
    [cancel_failures]: <Failed Invoice Cancels Before LND Cancels Number>
    [canceled_first]: {
      [sold]: [<Settled Hold Invoice of Another Service of the Trade Object>]
    }
    [convert_fiat]: <Convert Fiat Function>
    [deliver]: <Deliver Secret Function>
    [get_payment_paths]: <Get Payment Paths Function>
    [invoices]: [<Hold Invoice Made Before Object>]
    [is_counting]: <Give Counts of Events and Lookups Bool>
    [is_new]: <Trade Was Just Created Bool>
    [is_settled_first]: <Another Service Settles Held Payments First Bool>
    [is_stopping_when_sold]: <Stop the Service When Nothing Is Left Bool>
    [is_note_acceptable]: <Payer Note Is Acceptable Function>
    [is_missing]: <LND Does Not Find Invoices That Are Looked Up Bool>
    [lookup_delay_ms]: <Wait Before LND Lists Invoices Milliseconds Number>
    [lookup_failures]: <Failed Invoice Lookups Before LND Answers Number>
    [note_hint]: <Payer Note Needed Invoice Error Message String>
    offer: <Trade Offer String>
    [received_early]: [<Message Received Before Record Is Checked Object>]
    [record]: <Trade Service Record Hex String>
    [secrets]: [<Secret String or Secret With Expiry Object>]
    steps: [{
      [dropped]: [<Fail Stream of Invoice Index Number>]
      [held]: [<Hold Payment on Invoice Index Number>]
      [held_quietly]: [<Hold Payment Without Telling Invoice Index Number>]
      [made]: [<Hold Invoice Made By Another Service of the Trade Object>]
      [received]: [<Received Onion Message Object>]
      [told]: [<Tell Streams About Invoice Index Again Number>]
      [wait_ms]: <Wait Before the Step Milliseconds Number>
    }]
  }

  @returns
  {
    [counts]: [{
      held: <Secrets With a Held Payment Count Number>
      left: <Secrets Left to Sell Count Number>
      sold: <Secrets Sold Count Number>
    }]
    delivered: [[<Invoice Number Number>, <Payer Offer String>]]
    delivered_notes: [<Payer Note of Delivered Secret String>]
    errors: [[<Error Code Number>, <Error Message String>]]
    invoice_errors: [[<Erroneous Field String>, <Message String>]]
    invoices: [<Invoice State String>]
    is_ended: <Service Ended Bool>
    [lookups]: {
      early: <Invoices Made or Settled Before Invoices Were Listed Number>
      listed: <Times Invoices Were Listed Number>
    }
    secrets: [<Opened Secret of Sent Invoice String>]
    sent: [{
      id: <Invoice Number Number>
      is_repeat: <Invoice Was Sent Again Bool>
      mtokens: <Invoice Amount Millitokens String>
    }]
    settled: [[<Invoice Number Number>, <Payer Id Hex String>]]
    settled_notes: [<Payer Note of Sale String>]
    settled_offers: [<Payer Offer of Sale String>]
    sold_secrets: [<Secret of Each Sale String>]
    sold: <Nothing Left to Sell Count Number>
    sold_mtokens: [<Received Millitokens of Each Sale String>]
    idled: <Nothing to Sell For Now Count Number>
    started: <Started Count Number>
  }
*/
const serve = async args => {
  const invoices = args.invoices || [];

  // Lookups of invoices can fail a number of times, or find no invoice, and
  // listing invoices can be slow
  const lookups = {
    delay_ms: args.lookup_delay_ms,
    early: 0,
    failures: args.lookup_failures || 0,
    is_missing: args.is_missing,
    listed: 0,
  };

  // Cancels of invoices can fail a number of times
  const cancels = {
    canceled_first: args.canceled_first,
    delay_ms: args.cancel_delay_ms,
    failures: args.cancel_failures || 0,
    is_settled_first: args.is_settled_first,
  };

  const {drop, hold, lnd, tell} = makeTestLnd({cancels, invoices, lookups});

  const delivered = [];
  const deliveredNotes = [];
  const errors = [];
  const invoiceErrors = [];
  const isEnded = [];

  // Invoices are named by the order that the node made them in
  const nameOf = id => invoices.findIndex(n => n.id === id);
  const sent = [];
  const settled = [];
  const sold = [];
  const idled = [];
  const started = [];
  // What was sold and is left when the service started, or idled
  const counts = [];

  const record = args.record || makeRecord(args.offer, args.secrets);

  // The secret of a sale is the one that the memo of its invoice names
  const secretOf = id => {
    const {memo} = invoices.find(n => n.id === id);

    const sold = tradeMemo({memo, service_id: serviceId}).secret_id;

    return secretsOf(record).find(n => secretIdOf(n) === sold);
  };

  const service = method({
    lnd,
    record,
    convert_fiat: args.convert_fiat,
    deliver: args.deliver,
    get_payment_paths: args.get_payment_paths,
    is_new: args.is_new,
    is_note_acceptable: args.is_note_acceptable,
    note_hint: args.note_hint,
  });

  // The stream of messages that the service is subscribed to
  const messages = () => {
    const [call] = lnd.calls
      .filter(n => n.method === 'subscribeOnionMessages')
      .slice(-1);

    return call.subscription;
  };

  // Requests can arrive before the service has checked its record
  (args.received_early || []).forEach(n => messages().emit('data', n));

  service.delivered(n => {
    // The notes of buyers that secrets were delivered to are checked apart
    if (!!n.payer_note) {
      deliveredNotes.push(n.payer_note);
    }

    return delivered.push([nameOf(n.id), n.offer]);
  });
  service.end(() => isEnded.push(true));
  service.error(([code, message]) => errors.push([code, message]));
  service.invoice(n => sent.push(n));
  service.invoice_error(n => {
    return invoiceErrors.push([n.erroneous_field, n.message]);
  });
  service.settled(n => {
    return settled.push([
      n.id,
      n.payer_id,
      secretOf(n.id),
      n.payer_offer,
      n.mtokens,
      n.payer_note,
    ]);
  });
  service.sold(() => {
    sold.push(true);

    // A caller can stop the service once nothing is left to sell
    if (!!args.is_stopping_when_sold) {
      service.stop({});
    }
  });
  service.idle(n => {
    counts.push({held: n.held, left: n.left, sold: n.sold});

    return idled.push(n.offer);
  });
  service.start(n => {
    counts.push({held: n.held, left: n.left, sold: n.sold});

    return started.push(n.offer);
  });

  await settle(msNow());

  for (const step of args.steps || [{}]) {
    // Time can pass before a step, like for secrets to expire
    if (!!step.wait_ms) {
      await delay(step.wait_ms);
    }

    // Another service of the trade can make invoices of its own in LND
    // Such an invoice can depend on the ids of the invoices made so far
    (step.made || []).forEach(n => {
      return invoices.push(isFunction(n) ? n(invoices.map(i => i.id)) : n);
    });

    // Streams of invoices can be lost, with payments held while they are
    drop({dropped: step.dropped || [], held: step.held_quietly || []});

    hold(step.held || []);

    // The streams of invoices can be told about an invoice again
    tell(step.told || []);

    (step.received || []).forEach(n => messages().emit('data', n));

    await settle(msNow());
  }

  service.stop({});

  const served = {
    delivered,
    delivered_notes: deliveredNotes,
    errors,
    invoice_errors: invoiceErrors,
    invoices: invoices.map(n => n.state),
    is_ended: !!isEnded.length,
    secrets: sent.map(n => openSent({invoices, invoice: n.invoice})),
    sent: sent.map(n => ({
      id: nameOf(n.id),
      is_repeat: n.is_repeat,
      mtokens: n.mtokens,
    })),
    settled: settled.map(([id, payer]) => [nameOf(id), payer]),
    settled_notes: settled.map(n => n[5]).filter(n => !!n),
    settled_offers: settled.map(n => n[3]).filter(n => !!n),
    sold_mtokens: settled.map(n => n[4]),
    sold_secrets: settled.map(([id, payer, sold]) => sold),
    sold: sold.length,
    idled: idled.length,
    started: started.length,
  };

  // Exit early when the counts are not looked at
  if (!args.is_counting) {
    return served;
  }

  return {
    ...served,
    counts,
    lookups: {early: lookups.early, listed: lookups.listed},
  };
};

module.exports = {
  asKey,
  makeOffer,
  makePayerOffer,
  makeReceived,
  makeRecord,
  makeRequest,
  makeTestLnd,
  recordKey,
  secret,
  serve,
  serviceId,
};
