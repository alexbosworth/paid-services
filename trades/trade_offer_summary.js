const {parseOffer} = require('invoices');

const fiatPrice = require('./fiat_price');
const mtokensAsText = require('./mtokens_as_text');
const shownText = require('./shown_text');

const priceAsText = price => price.replace('*', ' ');

/** Get what a trade offer sells, its price as text to show, in the big unit
  or in the currency of the offer, where its path starts, and its expiry

  {
    offer: <BOLT 12 Trade Offer String>
  }

  @throws
  <Error>

  @returns
  {
    description: <Trade Description String>
    [expires_at]: <Offer Expires At ISO 8601 Date String>
    [introduction_node]: <Offer Path Starts At Node Public Key Hex String>
    is_expired: <Offer Expired Bool>
    price: <Price Text String>
  }
*/
module.exports = ({offer}) => {
  const details = parseOffer({offer});

  const [path] = details.paths || [];

  const summary = {
    // The description is written by the seller, and is shown to buyers
    description: shownText({text: details.description}).text,
    expires_at: details.expires_at,
    introduction_node: (path || {}).introduction_node,
    is_expired: !!details.is_expired,
  };

  // Exit early when the price is not in a currency
  if (!details.currency) {
    const {text} = mtokensAsText({mtokens: details.mtokens});

    return {...summary, price: text};
  }

  const {amount, currency} = details;

  const {price} = fiatPrice({amount, currency});

  return {...summary, price: priceAsText(price)};
};
