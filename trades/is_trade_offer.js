const {parseOffer} = require('invoices');

const {readServiceLabel} = require('./../service_records');
const {tradeRecordVersion} = require('./constants');
const {tradeSecretServiceType} = require('./constants');

const {isArray} = Array;

/** Determine if an offer is a trade secret offer

  A trade offer is labeled with the trade secret service type and version and
  a service id, has an issuer id, paths, a description, and a price in
  millitokens or in a currency, and has no quantity.

  {
    offer: <BOLT 12 Offer String>
  }

  @returns
  {
    is_trade_offer: <Offer Is a Trade Secret Offer Bool>
    [service_id]: <Trade Offer Service Id Hex String>
  }
*/
module.exports = ({offer}) => {
  try {
    const details = parseOffer({offer});
    const label = readServiceLabel({offer});

    const isLabeled = label.type === tradeSecretServiceType && !!label.id;
    const isPriced = !!details.mtokens || !!details.currency;

    const isTrade = [
      isLabeled,
      isPriced,
      label.version === tradeRecordVersion,
      !!details.description,
      !!details.issuer_id,
      isArray(details.paths) && !!details.paths.length,
      details.max_quantity === undefined,
    ];

    // Exit early when the offer is missing what a trade offer has
    if (!isTrade.every(n => !!n)) {
      return {is_trade_offer: false};
    }

    return {is_trade_offer: true, service_id: label.id};
  } catch (err) {
    return {is_trade_offer: false};
  }
};
