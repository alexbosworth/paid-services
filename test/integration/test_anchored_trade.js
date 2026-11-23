const {deepStrictEqual, equal} = require('node:assert').strict;
const {once} = require('node:events');
const test = require('node:test');

const asyncRetry = require('async/retry');
const {getInvoices} = require('ln-service');
const {pay} = require('ln-service');
const {spawnLightningCluster} = require('ln-docker-daemons');

const {createAnchoredTrade} = require('./../../');
const decryptTradeSecret = require('./../../trades/decrypt_trade_secret');
const requestTradeById = require('./../../trades/request_trade_by_id');
const {serviceAnchoredTrades} = require('./../../');

const capacity = 1e6;
const description = 'Where the cake is';
const hexAsUtf8 = hex => Buffer.from(hex, 'hex').toString('utf8');
const inAnHour = () => new Date(Date.now() + 1000 * 60 * 60).toISOString();
const interval = 1000;
const secret = 'The cake is in the oven';
const size = 2;
const times = 60;
const tokens = 10;

// A buyer that asks for an anchored trade twice gets the same trade to pay,
// pays it, and opens the secret
test(`Sell an anchored trade`, async () => {
  // The buyer opens a confirmed channel to the seller
  const {kill, nodes} = await spawnLightningCluster({capacity, size});

  const [buyer, seller] = nodes;

  const services = [];

  try {
    const anchor = await createAnchoredTrade({
      description,
      secret,
      tokens,
      expires_at: inAnHour(),
      lnd: seller.lnd,
    });

    const service = serviceAnchoredTrades({
      lnd: seller.lnd,
      request: () => {},
    });

    services.push(service);

    const failures = [];
    const settled = [];

    service.on('failure', failure => failures.push(failure));
    service.on('settled', sale => settled.push(sale));

    const [started] = await once(service, 'start');

    equal(started.id, anchor.id, 'The trade is serviced');

    // The buyer asks for the trade, once the nodes are connected as peers
    const trade = await asyncRetry({interval, times}, async () => {
      return await requestTradeById({
        id: anchor.id,
        lnd: buyer.lnd,
        to: seller.id,
      });
    });

    // The buyer asks again and is sent the trade that it already has
    const again = await requestTradeById({
      id: anchor.id,
      lnd: buyer.lnd,
      to: seller.id,
    });

    equal(again.request, trade.request, 'The same invoice is to be paid');
    equal(again.payload, trade.payload, 'The same secret is to be opened');

    const {invoices} = await getInvoices({
      is_unconfirmed: true,
      lnd: seller.lnd,
    });

    const open = invoices.filter(n => !n.is_canceled);

    // The seller has the anchor invoice and one invoice for the buyer
    equal(open.length, [anchor, trade].length, 'One invoice for the buyer');

    const paid = await pay({lnd: buyer.lnd, request: trade.request});

    const opened = await decryptTradeSecret({
      auth: trade.auth,
      from: seller.id,
      lnd: buyer.lnd,
      payload: trade.payload,
      secret: paid.secret,
    });

    equal(hexAsUtf8(opened.plain), secret, 'The buyer has the secret');

    // The seller is told about the sale
    await asyncRetry({interval, times}, async () => {
      if (!settled.length) {
        throw new Error('ExpectedSettledTrade');
      }
    });

    const [sale] = settled;

    equal(sale.id, anchor.id, 'The trade is sold');
    equal(sale.to, buyer.id, 'The trade is sold to the buyer');
    deepStrictEqual(failures, [], 'There are no failures');
  } finally {
    services.forEach(service => service.removeAllListeners());

    await kill({});
  }
});
