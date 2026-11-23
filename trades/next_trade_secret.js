const byTurn = (a, b) => a.turn - b.turn;
const fewestOf = numbers => Math.min(...numbers);
const turnAfter = (index, after, count) => (index - after - 1 + count) % count;

/** Choose the secret for a new invoice of a trade, by round robin over the
  secrets that can be sold, so that secrets are shared by open invoices only
  when every secret that can be sold has an open invoice

  The round goes on from just after the secret that was chosen last.

  {
    after: <Position of the Secret Chosen Last, or -1, Number>
    secrets: [{
      id: <Trade Secret Id Hex String>
      is_available: <Secret Can Be Sold Bool>
      open: <Invoices Open For the Secret Count Number>
    }]
  }

  @returns
  {
    [id]: <Chosen Trade Secret Id Hex String>
    [position]: <Position of the Chosen Secret Number>
  }
*/
module.exports = ({after, secrets}) => {
  const count = secrets.length;

  const available = secrets
    .map((secret, index) => ({...secret, index}))
    .filter(n => n.is_available);

  // Exit early when there is no secret left to sell
  if (!available.length) {
    return {};
  }

  // Secrets with the fewest open invoices are chosen from first
  const fewest = fewestOf(available.map(n => n.open));

  // Among them, the next one in the round is chosen
  const [chosen] = available
    .filter(n => n.open === fewest)
    .map(n => ({...n, turn: turnAfter(n.index, after, count)}))
    .sort(byTurn);

  return {id: chosen.id, position: chosen.index};
};
