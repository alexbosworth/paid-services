const {createHash} = require('node:crypto');
const {deepStrictEqual, equal} = require('node:assert').strict;
const {randomBytes} = require('node:crypto');
const test = require('node:test');

const asyncMap = require('async/map');
const asyncReflect = require('async/reflect');
const asyncRetry = require('async/retry');
const {getInvoice} = require('ln-service');
const {getPayment} = require('ln-service');
const {getRouteToDestination} = require('ln-service');
const {parseOffer} = require('invoices');
const {spawnLightningCluster} = require('ln-docker-daemons');

const {buyTradeSecret} = require('./../../');
const {createSupportOffer} = require('./../../');
const {createTradeOffer} = require('./../../');
const {getOfferInvoice} = require('./../../');
const {getTradeSecrets} = require('./../../');
const {openTradeSecret} = require('./../../');
const {payOfferInvoice} = require('./../../');
const {serviceTradeOffer} = require('./../../');
const {updateTradeSecrets} = require('./../../');

const capacity = 1e6;
const codes = ['https://t.me/+AAAAAAAAAAAA', 'https://t.me/+BBBBBBBBBBBB'];
const contactSecret = randomBytes(32).toString('hex');
const contactSecretType = '2000001729';
const expiresAt = () => new Date(Date.now() + 1000 * 60 * 60).toISOString();
const inHours = n => new Date(Date.now() + 1000 * 60 * 60 * n).toISOString();
const interval = 1000;
const maxFeeMtokens = '100000';
const mtokens = '250000';
const newCode = 'https://t.me/+CCCCCCCCCCCC';
const payerOfferType = '2000001731';
const secret = 'The cake is in the oven';
const sha256 = hex => createHash('sha256').update(Buffer.from(hex, 'hex'));
const size = 4;
const {stringify} = JSON;
const times = 60;
const tradeRecord = {type: '2000805809', value: ''};

// A trade secret is sold to one of two buyers that pay at once, and the
// payment of the other buyer fails back
test(`Sell a trade secret once`, async () => {
  // Each node opens a confirmed channel to the next, so both buyers pay the
  // seller through the relay: buyer -> other buyer -> relay -> seller
  const {kill, nodes} = await spawnLightningCluster({capacity, size});

  const [buyer, otherBuyer, relay, seller] = nodes;

  const services = [];

  try {
    const created = await createTradeOffer({
      mtokens,
      description: 'Where the cake is',
      expires_at: expiresAt(),
      introduction: relay.id,
      lnd: seller.lnd,
      secrets: [{secret}],
    });

    const service = serviceTradeOffer({
      lnd: seller.lnd,
      record: created.record,
    });

    services.push(service);

    const errors = [];
    const settled = [];

    service.error(err => errors.push(err));
    service.settled(sale => settled.push(sale));

    // Each buyer gets an invoice, once the channels are known for its paths,
    // saying in its request that it can open the secret
    const buyers = await asyncMap([buyer, otherBuyer], (node, cbk) => {
      return asyncRetry({interval, times}, cbk => {
        return seller.generate({})
          .then(() => getOfferInvoice({
            lnd: node.lnd,
            offer: created.offer,
            records: [tradeRecord],
          }))
          .then(res => cbk(null, {node, invoice: res}), err => cbk(err));
      },
      cbk);
    });

    const [first, second] = buyers;

    equal(first.invoice.id !== second.invoice.id, true, 'Two invoices');

    // A payer that does not say that it can open the secret, like a wallet
    // that does not know trade offers, is sent no invoice to pay
    const [code, message, details] = await getOfferInvoice({
      lnd: buyer.lnd,
      offer: created.offer,
    })
    .catch(err => err);

    deepStrictEqual(
      {code, message, refusal: details.message},
      {
        code: 503,
        message: 'OfferInvoiceRequestFailed',
        refusal: 'TradeSecretPayerRequired',
      },
      'A regular payer is sent an invoice error, not an invoice'
    );

    // Each buyer waits to know a route to the seller, as an invoice comes
    // back over onion messages before the channels are all in its graph
    await asyncMap(buyers, (n, cbk) => {
      return asyncRetry({interval, times}, cbk => {
        return seller.generate({})
          .then(() => getRouteToDestination({
            mtokens,
            destination: seller.id,
            lnd: n.node.lnd,
          }))
          .then(res => !!res.route, () => false)
          .then(isKnown => cbk(isKnown ? null : [503, 'ExpectedRoute']));
      },
      cbk);
    });

    // Both buyers pay at once, and each payment succeeds or fails
    const payments = await asyncMap(buyers, asyncReflect((n, cbk) => {
      return payOfferInvoice({
        invoice: n.invoice.invoice,
        lnd: n.node.lnd,
        max_fee_mtokens: maxFeeMtokens,
      },
      cbk);
    }));

    const failed = payments.filter(n => !!n.error);
    const paid = payments.filter(n => !!n.value);

    // The failures are shown when the payments did not go as expected
    const failures = stringify({errors, failed: failed.map(n => n.error)});

    equal(paid.length, 1, `One buyer paid: ${failures}`);
    equal(failed.length, 1, 'The payment of the other buyer failed back');

    const [sale] = paid;

    const [bought] = buyers.filter(n => n.invoice.id === sale.value.id);
    const [other] = buyers.filter(n => n.invoice.id !== sale.value.id);

    const preimage = sale.value.secret;

    equal(sha256(preimage).digest('hex'), bought.invoice.id, 'Got preimage');

    // The buyer opens the secret with the preimage of its payment
    deepStrictEqual(
      openTradeSecret({preimage, invoice: bought.invoice.invoice}),
      {secret},
      'The buyer got the secret'
    );

    // A buyer that was interrupted opens the secret again with the invoice
    // that it kept, and the preimage of its payment from LND
    const kept = await getPayment({
      id: bought.invoice.id,
      lnd: bought.node.lnd,
    });

    equal(kept.is_confirmed, true, 'The kept invoice was paid');

    deepStrictEqual(
      openTradeSecret({
        invoice: bought.invoice.invoice,
        preimage: kept.payment.secret,
      }),
      {secret},
      'The buyer opened the secret again'
    );

    // The seller settled the sale once
    await asyncRetry({interval: 100, times: 100}, async () => {
      if (!settled.length) {
        throw new Error('ExpectedSettledSale');
      }
    });

    deepStrictEqual(
      settled.map(n => n.id),
      [bought.invoice.id],
      'The seller sold to the buyer that paid'
    );

    // The invoice of the other buyer was canceled
    const canceled = await getInvoice({
      id: other.invoice.id,
      lnd: seller.lnd,
    });

    equal(canceled.is_canceled, true, 'The other invoice was canceled');

    // A late buyer is told that the trade is sold
    const late = await new Promise(resolve => {
      return buyTradeSecret({
        lnd: relay.lnd,
        max_fee_mtokens: maxFeeMtokens,
        offer: created.offer,
      },
      err => resolve(err));
    });

    deepStrictEqual(
      {message: late[1], refusal: late[2].message},
      {message: 'OfferInvoiceRequestFailed', refusal: 'TradeSold'},
      'A late buyer is told that the trade is sold'
    );

    // Invoices cannot be made until the channels are known, which is retried
    const isNotReady = err => err[1] === 'FailedToCreateTradeInvoice';

    deepStrictEqual(errors.filter(n => !isNotReady(n)), [], 'No other errors');
  } finally {
    services.forEach(service => service.stop({}));

    await kill({});
  }
});

// A trade offer sells a pool of secrets, like invite codes, as one offer:
// buyers who pay at once each get another code, and the trade is sold out
// when the codes are all sold, until a new code is added to the same offer
test(`Sell a pool of trade secrets`, async () => {
  const {kill, nodes} = await spawnLightningCluster({capacity, size});

  const [buyer, otherBuyer, relay, seller] = nodes;

  const services = [];

  try {
    // The offer is made with the codes to sell in its record, which expire
    const created = await createTradeOffer({
      mtokens,
      description: 'One invite',
      expires_at: expiresAt(),
      introduction: relay.id,
      lnd: seller.lnd,
      secrets: codes.map(code => ({expires_at: inHours(2), secret: code})),
    });

    const service = serviceTradeOffer({
      lnd: seller.lnd,
      record: created.record,
    });

    services.push(service);

    const errors = [];
    const settled = [];
    const soldOut = [];

    service.error(err => errors.push(err));
    service.settled(sale => settled.push(sale));
    service.sold(() => soldOut.push(true));

    // Both buyers buy at once, once the channels are known for the paths
    const bought = await asyncMap([buyer, otherBuyer], (node, cbk) => {
      return asyncRetry({interval, times}, cbk => {
        return seller.generate({})
          .then(() => buyTradeSecret({
            lnd: node.lnd,
            max_fee_mtokens: maxFeeMtokens,
            offer: created.offer,
          }))
          .then(res => cbk(null, res), err => cbk(err));
      },
      cbk);
    });

    // Each buyer got a code of its own
    deepStrictEqual(
      bought.map(n => n.secret).sort(),
      codes.slice().sort(),
      'Each buyer got another code'
    );

    // The seller sold each code once, and the trade is sold out
    await asyncRetry({interval: 100, times: 100}, async () => {
      if (settled.length < codes.length || !soldOut.length) {
        throw new Error('ExpectedEachCodeSoldAndTradeSoldOut');
      }
    });

    deepStrictEqual(
      settled.map(n => n.id).sort(),
      bought.map(n => n.id).sort(),
      'The seller was told of each sale'
    );

    // The record lists its codes, each sold
    const listed = await getTradeSecrets({
      lnd: seller.lnd,
      record: created.record,
    });

    deepStrictEqual(
      listed.secrets.map(n => ({is_sold: n.is_sold, secret: n.secret})),
      codes.map(code => ({is_sold: true, secret: code})),
      'The record lists each code as sold'
    );

    // The codes that are left to sell are kept, and a new code is added
    const unsold = listed.secrets.filter(n => !n.is_sold && !n.is_expired);

    const {record} = await updateTradeSecrets({
      lnd: seller.lnd,
      record: created.record,
      secrets: unsold.concat({expires_at: inHours(2), secret: newCode}),
    });

    // The old service is stopped before the new record is serviced
    service.stop({});

    const restarted = serviceTradeOffer({record, lnd: seller.lnd});

    services.push(restarted);

    const resold = [];
    const restartSoldOut = [];

    restarted.error(err => errors.push(err));
    restarted.settled(sale => resold.push(sale));
    restarted.sold(() => restartSoldOut.push(true));

    // A buyer of the same offer gets the new code
    const refill = await asyncRetry({interval, times}, cbk => {
      return buyTradeSecret({
        lnd: buyer.lnd,
        max_fee_mtokens: maxFeeMtokens,
        offer: created.offer,
      },
      cbk);
    });

    equal(refill.secret, newCode, 'A buyer of the same offer got the new code');

    // The seller sold the new code, and the trade is sold out again
    await asyncRetry({interval: 100, times: 100}, async () => {
      if (!resold.length || !restartSoldOut.length) {
        throw new Error('ExpectedNewCodeSoldAndTradeSoldOut');
      }
    });

    deepStrictEqual(
      resold.map(n => n.id),
      [refill.id],
      'The seller sold only the new code'
    );

    const relisted = await getTradeSecrets({record, lnd: seller.lnd});

    // The codes sold in the last day are kept in the new record
    deepStrictEqual(
      relisted.secrets.map(n => n.secret),
      [newCode].concat(codes),
      'The new record has the new code and the codes sold lately'
    );

    deepStrictEqual(
      relisted.secrets.filter(n => !n.is_sold),
      [],
      'Every code of the new record is sold'
    );

    // Invoices cannot be made until the channels are known, which is retried
    const isNotReady = err => err[1] === 'FailedToCreateTradeInvoice';

    deepStrictEqual(errors.filter(n => !isNotReady(n)), [], 'No other errors');
  } finally {
    services.forEach(service => service.stop({}));

    await kill({});
  }
});

// A regular BOLT 12 buyer that gives a bLIP 42 payer offer in its request can
// buy a secret, which the seller is given to deliver, as it never pays anyone
// on its own
test(`Deliver a trade secret to a regular buyer`, async () => {
  // The buyer opens a confirmed channel to the seller to pay it
  const {kill, nodes} = await spawnLightningCluster({capacity, size: 2});

  const [buyer, seller] = nodes;

  const services = [];

  try {
    // The buyer has an offer of its own, which it gives as a way to reach it
    const contactOffer = await createSupportOffer({
      description: 'contact me',
      lnd: buyer.lnd,
    });

    const created = await createTradeOffer({
      mtokens,
      description: 'Where the cake is',
      expires_at: expiresAt(),
      lnd: seller.lnd,
      secrets: [{secret}],
    });

    const delivered = [];
    const errors = [];
    const sales = [];
    const settled = [];

    // The operator is given each sale to deliver, like by logging it
    const service = serviceTradeOffer({
      deliver: (sale, cbk) => {
        sales.push(sale);

        return cbk();
      },
      lnd: seller.lnd,
      record: created.record,
    });

    services.push(service);

    service.delivered(sale => delivered.push(sale));
    service.error(err => errors.push(err));
    service.settled(sale => settled.push(sale));

    // The buyer gives its bLIP 42 contact secret and offer, as a wallet that
    // follows bLIP 42 does, and does not say that it can open the secret
    const contact = [
      {type: contactSecretType, value: contactSecret},
      {
        type: payerOfferType,
        value: parseOffer({offer: contactOffer.offer}).encoded,
      },
    ];

    const invoice = await asyncRetry({interval, times}, cbk => {
      return buyer.generate({})
        .then(() => getOfferInvoice({
          lnd: buyer.lnd,
          offer: created.offer,
          records: contact,
        }))
        .then(res => cbk(null, res), err => cbk(err));
    });

    const paid = await payOfferInvoice({
      invoice: invoice.invoice,
      lnd: buyer.lnd,
      max_fee_mtokens: maxFeeMtokens,
    });

    equal(sha256(paid.secret).digest('hex'), invoice.id, 'The buyer paid');

    // The sale is given to the operator once the payment is settled
    await asyncRetry({interval: 100, times: 100}, async () => {
      if (!delivered.length) {
        throw new Error('ExpectedSaleGivenToDeliver');
      }
    });

    deepStrictEqual(
      sales.map(n => ({
        contact_secret: n.contact_secret,
        id: n.id,
        offer: n.offer,
        secret: n.secret,
      })),
      [{
        secret,
        contact_secret: contactSecret,
        id: invoice.id,
        offer: contactOffer.offer,
      }],
      'The operator is given the sale, with the way to reach the buyer'
    );

    deepStrictEqual(
      settled.map(n => ({id: n.id, payer_offer: n.payer_offer})),
      [{id: invoice.id, payer_offer: contactOffer.offer}],
      'The seller sold the secret to the buyer'
    );

    // Invoices cannot be made until the channels are known, which is retried
    const isNotReady = err => err[1] === 'FailedToCreateTradeInvoice';

    deepStrictEqual(errors.filter(n => !isNotReady(n)), [], 'No other errors');
  } finally {
    services.forEach(service => service.stop({}));

    await kill({});
  }
});
