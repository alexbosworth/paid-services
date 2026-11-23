const {componentsOfTransaction} = require('@alexbosworth/blockchain');

const isAnnex = element => element.startsWith('50');
const withoutLast = elements => elements.slice(0, -1);
const witnessLengthRefund = 3;

/** Find out if a spend of a swap output took the refund path of the swap

  A refund witness is a signature, the refund script, and a control block. A
  cooperative spend has one element and a claim has four.

  {
    transaction: <Spending Transaction Hex String>
    transaction_id: <Swap Output Transaction Id Hex String>
    transaction_vout: <Swap Output Transaction Output Index Number>
  }

  @returns
  {
    is_refund: <Swap Output Was Spent By Refund Path Bool>
  }
*/
module.exports = args => {
  const {inputs} = componentsOfTransaction({transaction: args.transaction});

  const spend = inputs.find(input => {
    return input.id === args.transaction_id &&
      input.vout === args.transaction_vout;
  });

  // Exit early when the transaction does not spend the swap output
  if (!spend || !spend.witness || !spend.witness.length) {
    return {is_refund: false};
  }

  const [lastElement, nextToLast] = spend.witness.slice().reverse();

  const hasAnnex = isAnnex(lastElement) && !!nextToLast;

  // Only consider the witness stack without the annex element
  const stack = hasAnnex ? withoutLast(spend.witness) : spend.witness;

  return {is_refund: stack.length === witnessLengthRefund};
};
