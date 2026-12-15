const asBigUnit = tokens => (tokens / 1e8).toFixed(8);
const {ceil} = Math;
const isWhole = mtokens => BigInt(mtokens) % BigInt(1e3) === BigInt(0);
const tokensFor = mtokens => ceil(Number(mtokens) / 1e3);

/** Show an amount of millitokens in the big unit

  An amount that is not a whole number of tokens is rounded up, so that it
  is never shown as less than it is, and is followed by the exact amount.

  {
    mtokens: <Millitokens String>
  }

  @returns
  {
    text: <Amount Text String>
  }
*/
module.exports = ({mtokens}) => {
  const amount = asBigUnit(tokensFor(mtokens));

  // Exit early when the amount is exact in the big unit
  if (isWhole(mtokens)) {
    return {text: amount};
  }

  return {text: `${amount} (${mtokens} millisatoshis)`};
};
