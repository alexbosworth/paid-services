const asMtokens = tokens => BigInt(tokens) * BigInt(1e3);
const isAmount = n => typeof n === 'string' && /^[1-9]\d*$/.test(n);

/** Check that what an off to on swap asks to be paid is within limits

  The deposit is paid whether or not the swap completes. The swap fee is the
  deposit plus what the funding request asks for over the tokens to swap.

  {
    deposit_mtokens: <Deposit Payment Millitokens String>
    funding_mtokens: <Funding Request Millitokens String>
    max_deposit: <Maximum Deposit Tokens Number>
    [max_swap_fee]: <Maximum Deposit and Funding Over Swap Tokens Number>
    tokens: <Swap Tokens Number>
  }

  @throws
  <Error>

  @returns
  {
    swap_fee_mtokens: <Deposit and Funding Over Swap Millitokens String>
  }
*/
module.exports = args => {
  if (!isAmount(args.deposit_mtokens)) {
    throw new Error('ExpectedDepositAmountToCheckSwapCosts');
  }

  if (!isAmount(args.funding_mtokens)) {
    throw new Error('ExpectedFundingAmountToCheckSwapCosts');
  }

  if (BigInt(args.deposit_mtokens) > asMtokens(args.max_deposit)) {
    throw new Error('ExpectedLowerDepositAmountForSwap');
  }

  const paid = BigInt(args.deposit_mtokens) + BigInt(args.funding_mtokens);

  const fee = paid - asMtokens(args.tokens);

  // Exit early when there is no limit on the swap fee
  if (args.max_swap_fee === undefined) {
    return {swap_fee_mtokens: fee.toString()};
  }

  if (fee > asMtokens(args.max_swap_fee)) {
    throw new Error('ExpectedLowerSwapFeeForSwap');
  }

  return {swap_fee_mtokens: fee.toString()};
};
