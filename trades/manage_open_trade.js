const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const askForSecrets = require('./ask_for_secrets');
const cancelTradeInvoices = require('./cancel_trade_invoices');
const findTradeInvoices = require('./find_trade_invoices');
const getTradeRecord = require('./get_trade_record');
const getTradeSale = require('./get_trade_sale');
const getTradeSecrets = require('./get_trade_secrets');
const mtokensAsText = require('./mtokens_as_text');
const serveOpenTrade = require('./serve_open_trade');
const shownText = require('./shown_text');
const tradeOfferSummary = require('./trade_offer_summary');
const updateTradeSecrets = require('./update_trade_secrets');

const addAction = 'add';
const bothProofs = () => `Preimage and invoice. ${invoiceIsPrivate}`;
const checkAction = 'check';
const entryOf = n => ({expires_at: n.expires_at, secret: n.secret});
const expired = 'This trade expired. It can no longer be sold or added to';
const heldNote = n => `${n} ${paymentsFor(n)} held. Start selling to settle`;
const ifNone = "(Leave blank if they don't have it)";
const invoiceIsPrivate = 'The invoice was sent only to the buyer';
const isExpired = n => !n.is_sold && !!n.is_expired;
const isHexPreimage = n => !!n && /^[0-9A-F]{64}$/i.test(n);
const isHexRecord = n => !!n && /^([0-9A-F]{2})+$/i.test(n);
const isHolding = n => n.is_held && !n.is_canceled && !n.is_confirmed;
const isInvoice = n => /^lni1/i.test(n);
const isUnsold = n => !n.is_sold && !n.is_expired;
const listOf = secrets => !secrets.length ? undefined : secrets;
const noteOf = (n, note) => !n ? undefined : note(n);
const onlyPreimage = () => `Preimage only. ${routersKnow}`;
const openAgain = 'Enter the record again to retry';
const openStill = n => `${n} ${stillOpen(n)} still be paid. ${openAgain}`;
const paid = 'Yes, this payment bought a secret of this trade';
const paymentsFor = n => n === 1 ? 'payment is' : 'payments are';
const proofOf = isShown => !!isShown ? bothProofs() : onlyPreimage();
const replaces = 'Save this service record. It replaces the one you entered';
const returnedNote = n => `${n} held ${wentBack(n)} back to ${whoPaid(n)}`;
const routersKnow = 'Routing nodes know it too, so check who is asking';
const secretOf = n => n.secret;
const serveAction = 'serve';
const stillOpen = n => n === 1 ? 'invoice can' : 'invoices can';
const stopOld = 'If this trade is selling in another window, stop it there';
const viewAction = 'view';
const wentBack = n => n === 1 ? 'payment went' : 'payments went';
const whoPaid = n => n === 1 ? 'its buyer' : 'their buyers';

/** Manage an open trade as its seller, from its service record: serve it,
  view its secrets, add secrets to sell, or check the payment of a buyer

  {
    ask: <Ask Function>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
    request: <Request Function>
    separator: <Create Separator Function>
  }

  @returns via cbk or Promise
*/
module.exports = ({ask, lnd, logger, request, separator}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!ask) {
          return cbk([400, 'ExpectedAskFunctionToManageOpenTrade']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToManageOpenTrade']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedWinstonLoggerToManageOpenTrade']);
        }

        if (!request) {
          return cbk([400, 'ExpectedRequestFunctionToManageOpenTrade']);
        }

        if (!separator) {
          return cbk([400, 'ExpectedSeparatorFunctionToManageOpenTrade']);
        }

        return cbk();
      },

      // Ask for the service record that the trade was created with
      askForRecord: ['validate', ({}, cbk) => {
        return ask({
          message: 'Service record of the trade?',
          name: 'record',
          type: 'input',
          validate: input => {
            if (!isHexRecord(input.trim())) {
              return 'Expected the service record of a trade to sell secrets';
            }

            return true;
          },
        },
        res => cbk(null, res.record.trim()));
      }],

      // Read the trade of the record, which this node made
      getTrade: ['askForRecord', ({askForRecord}, cbk) => {
        return getTradeRecord({lnd, record: askForRecord}, cbk);
      }],

      // Get the secrets of the trade, and which were sold
      getSecrets: ['askForRecord', 'getTrade', ({askForRecord}, cbk) => {
        return getTradeSecrets({lnd, record: askForRecord}, cbk);
      }],

      // What the offer sells, its price, and when it expires
      summary: ['getTrade', ({getTrade}, cbk) => {
        try {
          return cbk(null, tradeOfferSummary({offer: getTrade.offer}));
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // Find the payments that are held, like when selling was stopped
      // before a payment was settled. A trade that expired sells nothing, so
      // its held payments go back to their buyers, and its invoices are
      // canceled so that no payment is held on them later
      getHeld: ['getTrade', 'summary', ({getTrade, summary}, cbk) => {
        const trade = {
          lnd,
          created_at: getTrade.created_at,
          key: getTrade.key,
          service_id: getTrade.service_id,
        };

        // Exit early when the trade expired
        if (!!summary.is_expired) {
          return cancelTradeInvoices(trade, cbk);
        }

        return findTradeInvoices(trade, (err, res) => {
          if (!!err) {
            return cbk(err);
          }

          return cbk(null, {held: res.invoices.filter(isHolding).length});
        });
      }],

      // Show the trade and what is left to sell
      show: [
        'getHeld',
        'getSecrets',
        'getTrade',
        'summary',
        ({getHeld, getSecrets, getTrade, summary}, cbk) =>
      {
        const {secrets} = getSecrets;

        logger.info({
          selling: summary.description,
          price: summary.price,
          for_sale: secrets.filter(isUnsold).length,
          sold: secrets.filter(n => n.is_sold).length,
          waiting: noteOf(getHeld.held, heldNote),
          returned: noteOf(getHeld.returned, returnedNote),
          not_canceled: noteOf(getHeld.failed, openStill),
          expires: summary.expires_at,
          expired: !summary.is_expired ? undefined : expired,
          offer: getTrade.offer,
        });

        return cbk(null, {is_expired: summary.is_expired});
      }],

      // Select what to do with the trade
      select: ['show', ({show}, cbk) => {
        const add = {name: 'Add secrets', value: addAction};
        const check = {name: "Check a buyer's payment", value: checkAction};
        const serve = {name: 'Start selling', value: serveAction};
        const view = {name: 'View secrets and sales', value: viewAction};

        const all = [serve, view, separator(), add, check];

        return ask({
          // A trade that expired is not answered, so it can only be looked at
          choices: !!show.is_expired ? [view, check] : all,
          loop: false,
          message: 'What do you want to do?',
          name: 'action',
          type: 'select',
        },
        res => cbk(null, res));
      }],

      // Serve the trade until its secrets are sold
      serve: ['askForRecord', 'select', ({askForRecord, select}, cbk) => {
        // Exit early when not serving the trade
        if (select.action !== serveAction) {
          return cbk();
        }

        return serveOpenTrade({
          lnd,
          logger,
          request,
          record: askForRecord,
        },
        cbk);
      }],

      // Show the secrets for sale, and the sales of those that were sold
      view: ['getSecrets', 'select', ({getSecrets, select}, cbk) => {
        // Exit early when not viewing the secrets
        if (select.action !== viewAction) {
          return cbk();
        }

        const {secrets} = getSecrets;

        const sold = secrets.filter(n => n.is_sold).map(n => ({
          secret: n.secret,
          sold_at: n.sold_at,
          payment: n.sale_id,
          // The note is written by the buyer
          payer_note: shownText({text: n.payer_note}).text,
          payer_offer: n.payer_offer,
        }));

        logger.info({
          for_sale: listOf(secrets.filter(isUnsold).map(secretOf)),
          sold: listOf(sold),
          expired: listOf(secrets.filter(isExpired).map(secretOf)),
        });

        return cbk();
      }],

      // Ask for the secrets to add to the trade
      askForSecrets: ['getSecrets', 'select', ({getSecrets, select}, cbk) => {
        // Exit early when not adding secrets
        if (select.action !== addAction) {
          return cbk();
        }

        const taken = getSecrets.secrets.map(secretOf);

        return askForSecrets({ask, taken}, cbk);
      }],

      // Add the secrets to those that are still for sale
      restock: [
        'askForRecord',
        'askForSecrets',
        'getSecrets',
        ({askForRecord, askForSecrets, getSecrets}, cbk) =>
      {
        // Exit early when not adding secrets
        if (!askForSecrets) {
          return cbk();
        }

        const adding = askForSecrets.secrets.map(secret => ({secret}));
        const keeping = getSecrets.secrets.filter(isUnsold).map(entryOf);

        return updateTradeSecrets({
          lnd,
          record: askForRecord,
          secrets: keeping.concat(adding),
        },
        cbk);
      }],

      // Show the record that sells the added secrets, and serve it right
      // away, until the secrets are sold
      serveRestocked: ['restock', ({restock}, cbk) => {
        // Exit early when not adding secrets
        if (!restock) {
          return cbk();
        }

        return serveOpenTrade({
          lnd,
          logger,
          request,
          keep_private: replaces,
          record: restock.record,
          stop_old: stopOld,
        },
        cbk);
      }],

      // Ask for the preimage that a buyer has from paying
      askForPreimage: ['select', ({select}, cbk) => {
        // Exit early when not checking a payment
        if (select.action !== checkAction) {
          return cbk();
        }

        return ask({
          message: 'Payment preimage from the buyer?',
          name: 'preimage',
          type: 'input',
          validate: input => {
            if (!isHexPreimage(input.trim())) {
              return 'Enter the secret preimage in hex encoded format';
            }

            return true;
          },
        },
        res => cbk(null, res.preimage.trim()));
      }],

      // Ask for the invoice that the buyer paid, which shows more
      askForInvoice: ['askForPreimage', ({askForPreimage}, cbk) => {
        // Exit early when not checking a payment
        if (!askForPreimage) {
          return cbk();
        }

        return ask({
          message: `Invoice the buyer paid? ${ifNone}`,
          name: 'invoice',
          type: 'input',
          validate: input => {
            if (!!input.trim() && !isInvoice(input.trim())) {
              return 'Expected the BOLT 12 invoice that the buyer paid';
            }

            return true;
          },
        },
        res => cbk(null, res.invoice.trim()));
      }],

      // Look up the sale that the buyer paid for
      getSale: [
        'askForInvoice',
        'askForPreimage',
        'askForRecord',
        ({askForInvoice, askForPreimage, askForRecord}, cbk) =>
      {
        // Exit early when not checking a payment
        if (!askForPreimage) {
          return cbk();
        }

        return getTradeSale({
          lnd,
          invoice: askForInvoice || undefined,
          preimage: askForPreimage,
          record: askForRecord,
        },
        cbk);
      }],

      // Show the sale, and its secret to send to the buyer
      sale: ['getSale', ({getSale}, cbk) => {
        // Exit early when not checking a payment
        if (!getSale) {
          return cbk();
        }

        logger.info({
          paid,
          proof: proofOf(getSale.is_invoice_shown),
          secret: getSale.secret,
          received: mtokensAsText({mtokens: getSale.mtokens}).text,
          sold_at: getSale.sold_at,
          payment: getSale.id,
          // The note is written by the buyer
          payer_note: shownText({text: getSale.payer_note}).text,
          payer_offer: getSale.payer_offer,
        });

        return cbk();
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
