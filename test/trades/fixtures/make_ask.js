/** Make an ask function that gives scripted answers to questions

  An answer that a question does not accept is noted as refused, and the
  next answer is given, like for a person who is asked again.

  {
    answers: [<Answer Object>]
  }

  @returns
  {
    ask: <Ask Function>
    asked: [<Question Message String>]
    choices: [[<Choice Value String>]]
    labels: [[<Choice Label String>]]
    refused: [<Refusal Message String>]
  }
*/
module.exports = ({answers}) => {
  const asked = [];
  const choices = [];
  const labels = [];
  const refused = [];
  const remaining = answers.slice();

  const ask = (question, cbk) => {
    const answer = remaining.shift();

    // A question can check its answer, and say why it does not accept it
    const check = question.validate || (() => true);

    const checked = check(answer);

    // Exit early when the answer is not accepted, to ask again
    if (checked !== true) {
      refused.push(checked);

      return ask(question, cbk);
    }

    asked.push(question.message);
    // Separators between choices have no value
    const options = (question.choices || []).filter(n => !!n.value);

    choices.push(options.map(n => n.value));
    labels.push(options.map(n => n.name));

    return cbk({[question.name]: answer});
  };

  return {ask, asked, choices, labels, refused};
};
