const {parseOffer} = require('invoices');

/** Get the amount of an offer in a currency, when it has one

  An offer that cannot be read has no currency amount.

  {
    offer: <BOLT 12 Offer String>
  }

  @returns
  {
    [amount]: <Amount in Currency Minor Units Number>
    [currency]: <ISO 4217 Currency Code String>
  }
*/
module.exports = ({offer}) => {
  try {
    const details = parseOffer({offer});

    // Exit early when the offer amount is not in a currency
    if (!details.currency) {
      return {};
    }

    return {amount: Number(details.amount), currency: details.currency};
  } catch (err) {
    return {};
  }
};
