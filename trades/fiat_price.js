const digitsOf = n => formatOf(n).resolvedOptions().maximumFractionDigits;
const formatOf = currency => new NumberFormat('en', {currency, style});
const {NumberFormat} = Intl;
const style = 'currency';
const withDigits = (amount, digits) => (amount / 10 ** digits).toFixed(digits);

/** Get the fiat price expression of an amount of a currency in minor units

  {
    amount: <Amount in Currency Minor Units Number>
    currency: <ISO 4217 Currency Code String>
  }

  @throws
  <Error>

  @returns
  {
    price: <Fiat Price Expression String>
  }
*/
module.exports = ({amount, currency}) => {
  try {
    // The minor units of a currency are its fraction digits, like cents
    const digits = digitsOf(currency);

    return {price: `${withDigits(Number(amount), digits)}*${currency}`};
  } catch (err) {
    throw new Error('ExpectedKnownCurrencyForFiatPrice');
  }
};
