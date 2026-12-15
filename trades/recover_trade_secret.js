const asyncAuto = require('async/auto');
const {getPayment} = require('ln-service');
const {returnResult} = require('asyncjs-util');

const invoiceTradeSecret = require('./invoice_trade_secret');
const openTradeSecret = require('./open_trade_secret');
const shownText = require('./shown_text');

const {isArray} = Array;
const isUnknown = err => isArray(err) && err.slice().shift() === notFound;
const notFound = 404;

/** Open the secret of an open trade again, from its invoice that was paid

  {
    invoice: <Paid BOLT 12 Trade Invoice String>
    lnd: <Authenticated LND API Object>
    logger: <Winston Logger Object>
  }

  @returns via cbk or Promise
*/
module.exports = ({invoice, lnd, logger}, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!invoice) {
          return cbk([400, 'ExpectedPaidInvoiceToRecoverTradeSecret']);
        }

        if (!lnd) {
          return cbk([400, 'ExpectedAuthenticatedLndToRecoverTradeSecret']);
        }

        if (!logger) {
          return cbk([400, 'ExpectedWinstonLoggerToRecoverTradeSecret']);
        }

        return cbk();
      },

      // Read the invoice, which checks that it has a trade secret
      sealed: ['validate', ({}, cbk) => {
        try {
          const {encoded, id} = invoiceTradeSecret({invoice});

          if (!encoded) {
            return cbk([400, 'ExpectedTradeSecretInInvoiceToRecover']);
          }

          return cbk(null, {id});
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // Look up the payment of the invoice
      getPayment: ['sealed', ({sealed}, cbk) => {
        const {id} = sealed;

        return getPayment({id, lnd}, (err, res) => {
          // A payment that the node does not have was not made by it
          if (isUnknown(err)) {
            return cbk([404, 'PaymentOfTradeInvoiceDidNotComplete', {id}]);
          }

          if (!!err) {
            return cbk(err);
          }

          return cbk(null, res);
        });
      }],

      // Open the secret with the preimage of the payment
      open: ['getPayment', 'sealed', ({getPayment, sealed}, cbk) => {
        const {id} = sealed;

        // A payment that is in flight can still succeed
        if (!!getPayment.is_pending) {
          return cbk([503, 'PaymentOfTradeInvoiceIsStillPending', {id}]);
        }

        if (!getPayment.is_confirmed) {
          return cbk([404, 'PaymentOfTradeInvoiceDidNotComplete', {id}]);
        }

        try {
          const preimage = getPayment.payment.secret;

          return cbk(null, openTradeSecret({invoice, preimage}));
        } catch (err) {
          return cbk([400, err.message]);
        }
      }],

      // Show the secret that was bought, and the payment that bought it
      recovered: ['open', 'sealed', ({open, sealed}, cbk) => {
        // The secret is written by the seller
        const secret = shownText({text: open.secret}).text;

        logger.info({payment: sealed.id, secret_purchased: secret});

        return cbk();
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
