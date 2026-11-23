const EventEmitter = require('events');

const {subscribeToInvoices} = require('ln-service');

const paidServiceEvent = require('./paid_service_event');
const requestLimits = require('./request_limits');
const {validateServerConfig} = require('./../config');

const perHour = env => Number(env.PAID_SERVICES_MAX_REQUESTS_PER_HOUR);

/** Service paid service requests

  {
    env: <Environment Variables Object>
    fetch: <Node Fetch Function>
    lnd: <Authenticated LND API Object>
    network: <Network Name String>
    payer: <Responding Payer Authenticated LND API Object>
  }

  @throws
  <Error>

  @returns
  <Service Responder EventEmitter Object>

  @event 'error'
  <Error Object>

  @event 'failure'
  {
    error: [
      <Error Code Number>
      <Error Type String>
    ]
    [service]: <Service Name String>
  }

  @event 'success'
  {
    mtokens: <Received Millitokens String>
    [node]: <Node Public Key Id Hex String>
    service: <Service Name String>
  }
*/
module.exports = ({env, fetch, lnd, network, payer}) => {
  const emitter = new EventEmitter();
  const sub = subscribeToInvoices({lnd});

  validateServerConfig({env});

  // Requests are limited over the life of the service
  const limits = requestLimits({max_per_hour: perHour(env) || undefined});

  sub.on('error', err => {
    sub.removeAllListeners();

    // Exit early when there are no error listeners
    if (!emitter.listenerCount('error')) {
      return;
    }

    return emitter.emit('error', [503, 'UnexpectedPaidInvoiceSubErr', {err}]);
  });

  // Listen for invoice updates
  sub.on('invoice_updated', updated => {
    // Exit early when there is no payment on the invoice
    if (!updated.is_confirmed) {
      return;
    }

    return paidServiceEvent({
      env,
      fetch,
      limits,
      lnd,
      network,
      payer,
      id: updated.id,
    },
    (error, res) => {
      if (!!error) {
        return emitter.emit('failure', ({error}));
      }

      const {service} = res;

      // Exit early when this invoice is not related to a service
      if (!service) {
        return;
      }

      const mtokens = updated.received_mtokens;

      // Exit early when there is a failure returned to the user
      if (!!res.error) {
        return emitter.emit('failure', ({service, error: res.error}));
      }

      return emitter.emit('success', ({
        service,
        node: res.node || undefined,
        received: mtokens,
      }));
    });
  });

  return emitter;
};
