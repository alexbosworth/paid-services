const {deepStrictEqual, equal} = require('node:assert').strict;
const test = require('node:test');

const asyncRetry = require('async/retry');
const {parseInvoice} = require('invoices');
const {spawnLightningCluster} = require('ln-docker-daemons');

const makeAsk = require('./../trades/fixtures/make_ask');
const {manageTrades} = require('./../../');

const capacity = 1e6;
const closedSecret = 'The key is under the mat';
const interval = 1000;
const request = ({}, cbk) => cbk([503, 'UnexpectedRequestForFiatRates']);
const secret = 'The cake is in the oven';
const separator = () => ({});
const size = 2;
const {stringify} = JSON;
const times = 60;

// Use the trades menu of a node with scripted answers, keeping what is shown
const trade = ({answers, logs, node}) => {
  const {ask} = makeAsk({answers});

  const logger = {error: n => logs.push(n), info: n => logs.push(n)};

  return manageTrades({ask, logger, request, separator, lnd: node.lnd});
};

// Wait for something to be shown that has a value, and get the value
const shown = async ({key, logs}) => {
  return await asyncRetry({interval, times}, async () => {
    const [found] = logs.filter(n => !!n && n[key] !== undefined);

    if (!found) {
      throw new Error(`ExpectedToBeShown ${key}: ${stringify(logs)}`);
    }

    return found[key];
  });
};

// A seller sells a secret to anyone in the trades menu, and a buyer buys it
// from the offer in the trades menu of another node, and opens it again
test(`Sell and buy an open trade in the trades menu`, async () => {
  // The buyer opens a confirmed public channel to the seller
  const {kill, nodes} = await spawnLightningCluster({capacity, size});

  const [buyer, seller] = nodes;

  try {
    const buying = [];
    const selling = [];

    // Sell Secret, to anyone: a description, one secret, a price in BTC of
    // 25, and no limit of days. The trade is served until its secret sells
    const sale = trade({
      answers: [
        'sell',
        'anyone',
        'Where the cake is',
        secret,
        '',
        'set-price-tokens',
        '25',
        '',
      ],
      logs: selling,
      node: seller,
    });

    const record = await shown({key: 'service_record', logs: selling});

    const offer = await shown({key: 'offer', logs: selling});

    // Buy Secret, with the offer, paying when asked: it is tried until the
    // buyer knows a route to the seller, as the channel is new
    await asyncRetry({interval, times}, async () => {
      await seller.generate({});

      await trade({answers: ['buy', offer, true], logs: buying, node: buyer});
    });

    const bought = await shown({key: 'secret_purchased', logs: buying});

    equal(bought, secret, 'The buyer bought the secret');

    // The seller stops serving once its only secret is sold
    await sale;

    const [sold] = selling.filter(n => n.sold !== undefined);

    deepStrictEqual(
      {received: sold.received, remaining: sold.remaining, sold: sold.sold},
      {received: '0.00000025', remaining: 0, sold: secret},
      'The seller is shown the sale'
    );

    equal(!!await shown({key: 'sold_out', logs: selling}), true, 'Sold out');

    // The buyer opens the secret again from the invoice that it was shown
    const invoice = await shown({key: 'invoice', logs: buying});
    const recovering = [];

    await trade({answers: ['buy', invoice], logs: recovering, node: buyer});

    equal(
      await shown({key: 'secret_purchased', logs: recovering}),
      secret,
      'The buyer opened the secret again'
    );

    // Manage Trade, with the service record, to view the secrets and sales
    const managing = [];

    await trade({
      answers: ['manage', record, 'view'],
      logs: managing,
      node: seller,
    });

    const [summary, viewed] = managing;

    deepStrictEqual(
      {
        for_sale: summary.for_sale,
        selling: summary.selling,
        sold: summary.sold,
      },
      {for_sale: 0, selling: 'Where the cake is', sold: 1},
      'The seller is shown the trade'
    );

    deepStrictEqual(
      viewed.sold.map(n => ({payment: n.payment, secret: n.secret})),
      [{secret, payment: sold.payment}],
      'The seller is shown the secret that sold and its payment'
    );
  } finally {
    await kill({});
  }
});

// A seller sells a secret to one node in the trades menu, and the node buys
// it with the encoded trade
test(`Sell and buy a closed trade in the trades menu`, async () => {
  const {kill, nodes} = await spawnLightningCluster({capacity, size});

  const [buyer, seller] = nodes;

  try {
    const buying = [];
    const selling = [];

    // Sell Secret, to one node: the key of the buyer, a description, the
    // secret, a price of 10, and 1 day to buy it in
    await trade({
      answers: [
        'sell',
        'node',
        buyer.id,
        'Where the key is',
        closedSecret,
        '10',
        '1',
      ],
      logs: selling,
      node: seller,
    });

    const encoded = await shown({key: 'encoded_trade_created', logs: selling});

    // Buy Secret, with the encoded trade, choosing to purchase, and paying
    // when asked: it is tried until the buyer knows a route to the seller
    await asyncRetry({interval, times}, async () => {
      await seller.generate({});

      await trade({
        answers: ['buy', encoded, 'buy', true],
        logs: buying,
        node: buyer,
      });
    });

    equal(
      await shown({key: 'secret_purchased', logs: buying}),
      closedSecret,
      'The buyer bought the secret of the closed trade'
    );
  } finally {
    await kill({});
  }
});

// A seller that only has a private channel sells a secret to anyone in the
// trades menu: buyers reach it through its peer, which passes on the
// request of a buyer, and then the payment, over the private channel
test(`Sell an open trade from a node with a private channel`, async () => {
  // The buyer has a public channel to the relay, and the relay has a
  // private channel to the seller, which is the only channel of the seller,
  // and has funds of the relay to pay the seller
  const {kill, nodes} = await spawnLightningCluster({
    channels: [{capacity}, {capacity, is_private: true}],
    size: 3,
  });

  const [buyer, relay, seller] = nodes;

  try {
    const buying = [];

    // Sell Secret, to anyone, as before, and then the relay as the peer
    // that buyers reach the seller through. It is tried until the channels
    // are confirmed and the seller knows the public channel of the relay,
    // as the seller is told that it cannot be reached before then
    const started = await asyncRetry({interval, times}, async () => {
      await relay.generate({});

      const outcome = {};
      const selling = [];

      const sale = trade({
        answers: [
          'sell',
          'anyone',
          'Where the cake is',
          secret,
          '',
          'set-price-tokens',
          '25',
          '',
          relay.id,
        ],
        logs: selling,
        node: seller,
      });

      // A sale that ends before its record is shown did not start
      sale.catch(err => outcome.err = err);

      const isShown = () => !!selling.find(n => !!n.service_record);

      // A sale that neither starts nor fails is not tried again
      await asyncRetry({interval, times}, async () => {
        if (!outcome.err && !isShown()) {
          throw new Error('ExpectedServiceRecordOrFailureToSell');
        }
      })
      .catch(() => {});

      if (!!outcome.err) {
        const {err} = outcome;

        throw new Error(`ExpectedToSell: ${stringify({err, selling})}`);
      }

      return {sale, selling, is_selling: isShown()};
    });

    const {sale, selling} = started;

    equal(started.is_selling, true, `Selling: ${stringify(selling)}`);

    const offer = await shown({key: 'offer', logs: selling});

    // Buy Secret, with the offer, paying when asked: it is tried until the
    // buyer knows a route to the relay
    await asyncRetry({interval, times}, async () => {
      await relay.generate({});

      await trade({answers: ['buy', offer, true], logs: buying, node: buyer});
    });

    const bought = await shown({key: 'secret_purchased', logs: buying});

    equal(bought, secret, 'The buyer bought the secret');

    // The invoice that the buyer paid is paid through the relay, as the
    // buyer cannot find the seller
    const invoice = await shown({key: 'invoice', logs: buying});

    deepStrictEqual(
      parseInvoice({invoice}).paths.map(n => n.introduction_node),
      [relay.id],
      'The payment path of the invoice starts at the relay'
    );

    // The seller stops serving once its only secret is sold
    await sale;

    const [sold] = selling.filter(n => n.sold !== undefined);

    equal(sold.sold, secret, 'The seller is shown the sale');
  } finally {
    await kill({});
  }
});
