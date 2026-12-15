const {createHash} = require('node:crypto');
const {deepStrictEqual, equal} = require('node:assert').strict;
const test = require('node:test');

const asyncRetry = require('async/retry');
const {authenticatedLndGrpc} = require('ln-service');
const {getChannels} = require('ln-service');
const {getInvoices} = require('ln-service');
const {getNode} = require('ln-service');
const {getWalletInfo} = require('ln-service');
const {spawnEclairDocker} = require('ln-docker-daemons');
const {spawnLightningDocker} = require('ln-docker-daemons');

const {createSupportOffer} = require('./../../');
const {createTradeOffer} = require('./../../');
const {serviceSupportOffer} = require('./../../');
const {serviceTradeOffer} = require('./../../');

const {assign} = Object;
const blindedBits = [24, 25];
const bothPolicies = 2;
const capacity = 1e6;
const chainPort = 18444;
const confirmations = 8;
const count = 101;
const everyTries = 10;
const generateAddress = '2N8hwP1WmJrFF5QWABn38y63uYLhnJYJYTF';
const interval = 1000;
const {isArray} = Array;
const isOpened = response => /created channel/.test(stringify(response));
const mtokens = 100000;
const payTimes = 10;
const peers = 2;
const secret = 'The cake is in the oven';
const sha256 = hex => createHash('sha256').update(Buffer.from(hex, 'hex'));
const shownLength = 2000;
const {stringify} = JSON;
const times = 120;
const uniq = items => Array.from(new Set(items));
const unknownNode = {channels: [], features: []};

// Have Eclair open a channel to a node, when it has no channel with it yet
const openChannel = async ({eclair, id, socket}) => {
  const channels = await eclair.request({method: 'channels'});

  // Exit early when an earlier try opened the channel
  if (!!channels.filter(n => n.nodeId === id).length) {
    return;
  }

  await eclair.request({method: 'connect', params: {uri: `${id}@${socket}`}});

  // A low funding fee rate keeps the fee within Eclair's default budget
  const opened = await eclair.request({
    method: 'open',
    params: {fundingFeerateSatByte: 1, fundingSatoshis: capacity, nodeId: id},
  });

  // Eclair answers a refused channel as a result, not as an error
  if (!isOpened(opened)) {
    throw new Error(`ExpectedChannelOpenedByEclair: ${stringify(opened)}`);
  }
};

// Start two Eclair nodes and an LND node on one chain, with a channel from
// the paying Eclair to the relaying Eclair, and from that one to LND: LND
// only starts a blinded path at a peer that has another channel
const spawnNodes = async () => {
  const dockers = [];

  // Stop all the nodes
  const kill = async () => {
    for (const docker of dockers) {
      await docker.kill({});
    }
  };

  try {
    const seller = await spawnLightningDocker({
      generate_address: generateAddress,
    });

    dockers.push(seller);

    const configuration = [
      // Eclair tells peers about channels soon after they can be announced
      'eclair.router.broadcast-interval = 2 seconds',
      // Eclair adds 150 to 350 blocks to the time limit of a payment by
      // default, at random: the most that it adds is always added here
      'eclair.send.recipient-final-expiry.max-delta = 350',
      'eclair.send.recipient-final-expiry.min-delta = 349',
    ];

    const relay = await spawnEclairDocker({configuration});

    dockers.push(relay);

    const payer = await spawnEclairDocker({configuration});

    dockers.push(payer);

    const {lnd} = authenticatedLndGrpc({
      cert: seller.cert,
      macaroon: seller.macaroon,
      socket: seller.socket,
    });

    const chainSocket = `${seller.chain_socket}:${chainPort}`;

    // Put all the nodes on the same chain, and make funds for Eclair
    await relay.add_chain_peer({socket: chainSocket});
    await payer.add_chain_peer({socket: chainSocket});

    const address = await relay.request({method: 'getnewaddress'});
    const funding = await payer.request({method: 'getnewaddress'});

    await relay.generate({address: funding});
    await relay.generate({address, count});

    // Eclair opens a channel to LND, once LND has caught up with the chain
    await asyncRetry({interval, times}, async () => {
      const wallet = await getWalletInfo({lnd});

      // LND refuses a channel while it is behind on the chain
      if (!wallet.is_synced_to_chain || wallet.current_block_height < count) {
        const height = wallet.current_block_height;

        throw new Error(`ExpectedLndOnChainOfEclair, at height ${height}`);
      }

      return await openChannel({
        eclair: relay,
        id: seller.public_key,
        socket: seller.ln_socket,
      });
    });

    // The paying Eclair opens a channel to the relaying Eclair, once its
    // funds have matured on its copy of the chain
    await asyncRetry({interval, times}, async () => {
      return await openChannel({
        eclair: payer,
        id: relay.public_key,
        socket: relay.ln_socket,
      });
    });

    const tries = [];

    // Blocks are made until the nodes can use the channels
    await asyncRetry({interval, times}, async () => {
      // Eclair waits for blocks to stop arriving before it looks at them,
      // so blocks are made in a batch, and then there is a pause
      if (!(tries.length % everyTries)) {
        await relay.generate({address, count: confirmations});
      }

      tries.push(address);

      const states = (await relay.request({method: 'channels'}))
        .map(n => n.state);

      const {channels} = await getChannels({lnd, is_active: true});

      const ready = states.filter(n => n === 'NORMAL');

      if (ready.length !== peers || !channels.length) {
        const total = (await getChannels({lnd})).channels.length;

        throw new Error(
          `ExpectedChannelsOfEclair: ${stringify({states, lnd: total})}`
        );
      }
    });

    // LND makes a blinded path through Eclair once its graph has both of
    // the channels of Eclair, with their forwarding policies, and the
    // features of Eclair
    await asyncRetry({interval, times}, async () => {
      const node = await getNode({lnd, public_key: relay.public_key})
        .catch(() => unknownNode);

      const bits = node.features.map(n => n.bit);

      const policies = node.channels.map(channel => {
        return channel.policies.filter(n => n.cltv_delta !== undefined).length;
      });

      const isRelaying = !!bits.filter(n => blindedBits.includes(n)).length;
      const known = policies.filter(n => n === bothPolicies);

      if (!isRelaying || known.length !== peers) {
        throw new Error(
          `ExpectedEclairInGraphOfLnd: ${stringify({bits, policies})}`
        );
      }
    });

    return {kill, lnd, eclair: payer, id: seller.public_key};
  } catch (err) {
    await kill();

    throw err;
  }
};

// The scenarios use the same nodes, as starting the nodes and opening their
// channels takes most of the time of a scenario
const nodes = {};

test.before(async () => assign(nodes, await spawnNodes()));

test.after(async () => {
  // Exit early when the nodes did not start
  if (!nodes.kill) {
    return;
  }

  return await nodes.kill();
});

// Have Eclair pay an offer, and get what Eclair answers: the payment, or
// the failure, as Eclair can answer a failure as a result or as an error
const payOffer = async ({eclair, offer}) => {
  return await eclair.request({
    method: 'payoffer',
    params: {offer, amountMsat: mtokens, blocking: true},
  })
  .catch(err => ({error: err}));
};

// The reasons that Eclair gives for a payment that failed: the details of
// the routes that it tried are left out, other than the nodes paid through
const failureReasons = payment => {
  // Exit early when the answer is not a failed payment
  if (!isArray(payment.failures)) {
    return payment;
  }

  return payment.failures.map(failure => {
    const hops = !isArray(failure.route) ? [] : failure.route;

    return {...failure, route: hops.map(n => n.nextNodeId)};
  });
};

// Eclair pays a support offer that LND serves with this library: Eclair
// asks for an invoice over an onion message, is sent an invoice with a
// blinded payment path, and pays it
// The reply path of Eclair leaves too little room for the invoice in a
// reply of the regular size, so the invoice is sent in a large onion message
test(`Eclair pays a support offer`, async () => {
  const {eclair, id, lnd} = nodes;

  const services = [];

  try {
    const created = await createSupportOffer({lnd, description: 'Support'});

    const service = serviceSupportOffer({lnd, record: created.record});

    services.push(service);

    const errors = [];
    const sent = [];
    const supporters = [];

    service.error(err => errors.push(err));
    service.invoice(invoice => sent.push(invoice));
    service.supporter(payment => supporters.push(payment));

    const answers = [];

    // The payment is tried a few times, as each try makes a new invoice.
    // It is not tried again once LND was paid, whatever Eclair answers
    const paid = await asyncRetry({interval, times: payTimes}, async () => {
      const payment = await payOffer({eclair, offer: created.offer});

      if (!payment.paymentPreimage && !supporters.length) {
        const reasons = failureReasons(payment);

        answers.push(stringify(reasons).slice(Number(), shownLength));

        // Each different answer of Eclair, and the failures of the seller,
        // say why the payment was not made
        throw new Error(
          `ExpectedEclairToPay: ${stringify({
            answers: uniq(answers),
            failures: uniq(errors.map(n => stringify(n))),
            seller: id,
            sent: sent.length,
          })}`
        );
      }

      return payment;
    });

    equal(!!paid.paymentPreimage, true, `Eclair paid: ${stringify(paid)}`);

    // LND is paid for an invoice that it sent, with the preimage of it
    await asyncRetry({interval, times}, async () => {
      if (!supporters.length) {
        throw new Error(`ExpectedSupporter: ${stringify(errors)}`);
      }
    });

    const [supporter] = supporters;

    // LND adds a hop to itself to its payment path, and receives the fee
    // of that hop on top of the amount of the invoice
    equal(BigInt(supporter.mtokens) >= BigInt(mtokens), true, 'LND is paid');

    equal(
      sha256(paid.paymentPreimage).digest('hex'),
      supporter.id,
      'Eclair has the preimage of the invoice that LND was paid for'
    );

    equal(sent.map(n => n.id).includes(supporter.id), true, 'Invoice sent');
  } finally {
    services.forEach(service => service.stop({}));
  }
});

// Eclair cannot buy from a trade offer, as it does not say that it can open
// the secret, and gives no payer offer or note to send the secret to: it is
// sent an invoice error, and pays nothing
test(`Eclair is turned away by a trade offer`, async () => {
  const {eclair, lnd} = nodes;

  // The invoices that the seller made before, like the ones for support
  const made = (await getInvoices({lnd})).invoices.map(n => n.id);

  const services = [];

  try {
    const created = await createTradeOffer({
      lnd,
      description: 'Where the cake is',
      mtokens: String(mtokens),
      secrets: [{secret}],
    });

    const service = serviceTradeOffer({lnd, record: created.record});

    services.push(service);

    const errors = [];
    const refusals = [];
    const sent = [];
    const settled = [];

    service.error(err => errors.push(err));
    service.invoice(invoice => sent.push(invoice));
    service.invoice_error(refusal => refusals.push(refusal.message));
    service.settled(sale => settled.push(sale));

    // The request is tried until it reaches the seller and is refused
    const answer = await asyncRetry({interval, times}, async () => {
      const payment = await payOffer({eclair, offer: created.offer});

      if (!refusals.length) {
        throw new Error(`ExpectedRefusal: ${stringify({errors, payment})}`);
      }

      return payment;
    });

    equal(!!answer.paymentPreimage, false, 'Eclair did not pay');

    deepStrictEqual(
      uniq(refusals),
      ['TradeSecretPayerRequired'],
      'The seller says that the payer cannot be sent the secret'
    );

    deepStrictEqual(sent, [], 'No invoice was sent');
    deepStrictEqual(settled, [], 'Nothing was sold');

    // No invoice was made for the request, so no payment can be held
    const {invoices} = await getInvoices({lnd});

    const ids = invoices.map(n => n.id);

    deepStrictEqual(ids, made, 'The seller made no invoice');
  } finally {
    services.forEach(service => service.stop({}));
  }
});
